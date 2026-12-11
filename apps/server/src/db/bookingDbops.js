const { executeQuery } = require('./connection');
const crypto = require('crypto');
const { sendBookingAlert, sendBookingConfirmation } = require('../utils/mail');

const queries = {
  // Scheduled departures match on trip + start date; custom trips also on end date
  findDeparture: `SELECT id FROM departures WHERE trip_id = ? AND start_date = ? AND departure_type = ? AND (departure_type = 'scheduled' OR end_date = ?) ORDER BY id LIMIT 1`,
  createDeparture: `INSERT INTO departures (trip_id, start_date, end_date, departure_type, seats_booked, status) VALUES (?, ?, ?, ?, 0, 'open')`,
  // Only once per booking (coupon_id still empty), so a retry does not count the coupon twice
  setBookingCoupon: 'UPDATE bookings SET coupon_id = ?, coupon_code = ?, discount_amount = ? WHERE id = ? AND coupon_id IS NULL',
  addCouponUse: 'UPDATE coupons SET used_count = used_count + 1 WHERE id = ?',
  addTicketOptions: 'INSERT INTO booking_ticket_options (booking_id, option_id, label, price, people, with_transport) VALUES ?',
  countTicketOptions: 'SELECT COUNT(*) AS n FROM booking_ticket_options WHERE booking_id = ?',
  findBookingByOrder: 'SELECT id, booking_ref FROM bookings WHERE merchant_order_id = ?',
  addSeatsBooked: `UPDATE departures SET seats_booked = seats_booked + ?, status = IF(status = 'open' AND seats_booked >= seats_total, 'full', status) WHERE id = ?`,

  findCustomerByPhone: `SELECT id FROM customers WHERE phone = ? ORDER BY id DESC LIMIT 1`,
  createCustomer: `INSERT INTO customers (name, phone, email, trip_id, created_at) VALUES (?, ?, ?, ?, NOW())`,
  linkLeadsToCustomer: `UPDATE enquiries SET customer_id = ? WHERE phone = ? AND customer_id IS NULL`,

  findPickupPoint: `SELECT id FROM pickup_points WHERE trip_id = ? AND name = ? ORDER BY id LIMIT 1`,

  // merchant_order_id is UNIQUE, so the same payment is booked only once
  createBooking: `INSERT INTO bookings (booking_ref, departure_id, customer_id, trip_id, pickup_point_id, people, with_transport_people, without_transport_people, travel_mode, trek_start_date, trek_end_date, trip_days, is_custom_trip, amount, amount_paid, advance_amount, balance_amount, payment_type, status, payment_status, merchant_order_id, payment_transaction_id, phonepe_order_id, payment_method, paid_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', ?, ?, ?, ?, ?, NOW())`,
  getBookingRef: `SELECT booking_ref FROM bookings WHERE id = ?`,
  // Private invoice link (thefitnessgonewild.in/invoice/<token>): made once
  setInvoiceToken: 'UPDATE bookings SET invoice_token = ? WHERE id = ? AND invoice_token IS NULL',
  getInvoiceToken: 'SELECT booking_ref, invoice_token FROM bookings WHERE id = ?',
  // Where the customer came from (Instagram ad, Google, ...): traffic_source.sql
  setBookingTrafficSource: `UPDATE bookings SET traffic_source = ?, traffic_campaign = ? WHERE id = ?`,
  // Readable reference from the row id, e.g. TFGW-2026-0042. Given once (the
  // TMP- ref is still there): it marks the booking as finished.
  setBookingRef: `UPDATE bookings SET booking_ref = CONCAT('TFGW-', YEAR(booked_at), '-', LPAD(id, 4, '0')) WHERE id = ? AND booking_ref LIKE 'TMP-%'`,
};

const toDateOrNull = (value) => {
  const date = String(value || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null;
};

const toCount = (value) => Math.max(0, Math.floor(Number(value) || 0));

const toMoney = (value) => Math.round((Number(value) || 0) * 100) / 100;

const parseBookingDetails = (value) => {
  if (value && typeof value === 'object') return value;

  try {
    return JSON.parse(value || '{}') || {};
  } catch {
    return {};
  }
};

async function findOrCreateDeparture(tripId, startDate, endDate, departureType) {
  const params = [tripId, startDate, departureType, endDate];
  const rows = await executeQuery(queries.findDeparture, params);
  if (rows[0]) return rows[0].id;

  try {
    const result = await executeQuery(queries.createDeparture, [
      tripId, startDate, endDate, departureType,
    ]);
    return result.insertId;
  } catch (error) {
    // Another request created it at the same moment
    if (error?.code === 'ER_DUP_ENTRY') {
      const again = await executeQuery(queries.findDeparture, params);
      if (again[0]) return again[0].id;
    }
    throw error;
  }
}

// Customers are added here, when they book (not on brochure downloads)
async function findOrCreateCustomer({ name, phone, email, tripId }) {
  const rows = await executeQuery(queries.findCustomerByPhone, [phone]);
  let customerId = rows[0]?.id;

  if (!customerId) {
    const result = await executeQuery(queries.createCustomer, [
      name || 'Customer', phone, email || null, tripId,
    ]);
    customerId = result.insertId;
  }

  // Their earlier enquiries / brochure downloads now belong to them
  await executeQuery(queries.linkLeadsToCustomer, [customerId, phone]).catch(() => {});
  return customerId;
}

async function findPickupPointId(tripId, pickupName) {
  if (!pickupName) return null;
  const rows = await executeQuery(queries.findPickupPoint, [tripId, pickupName]);
  return rows[0]?.id || null;
}

/**
 * Creates the booking for a successful payment and adds its people
 * to the departure. Safe to call many times for the same payment
 * (webhook, status check, receipt page): it is booked once.
 */
async function recordBooking(transaction) {
  if (
    !transaction ||
    String(transaction.status || '').toUpperCase() !== 'SUCCESS'
  ) {
    return null;
  }

  // A guide collecting a balance (FGWBAL_…): add it to that booking instead
  const balancePayment = require('../components/payment/balancePayment');
  if (balancePayment.isBalanceOrder(transaction.merchant_order_id)) {
    return balancePayment.apply(transaction);
  }

  const details = parseBookingDetails(transaction.booking_details);

  const tripId = Number(details.trekId) || null;
  const startDate = toDateOrNull(details.tripStartDate);
  const endDate = toDateOrNull(details.tripEndDate) || startDate;
  const phone = details.customerPhone || details.mobile || '';

  if (!tripId || !startDate || !phone) {
    console.warn(
      `Booking not created for ${transaction.merchant_order_id}: missing trek, date or phone`
    );
    return null;
  }

  const withTransport = toCount(details.withTransportTickets);
  const withoutTransport = toCount(details.withoutTransportTickets);
  const people = Math.max(1, withTransport + withoutTransport);

  let travelMode = 'without_transport';
  if (withTransport > 0 && withoutTransport > 0) travelMode = 'mixed';
  else if (withTransport > 0) travelMode = 'with_transport';

  const amountPaid = toMoney(Number(transaction.amount || 0) / 100);
  const isAdvance = details.paymentType === 'advance';
  const tripTotal = toMoney(details.tripTotal) || amountPaid;
  const balance = isAdvance ? Math.max(0, toMoney(tripTotal - amountPaid)) : 0;

  const departureType = details.isCustomTrip ? 'custom' : 'scheduled';
  const departureId = await findOrCreateDeparture(
    tripId, startDate, endDate, departureType
  );

  const customerId = await findOrCreateCustomer({
    name: details.customerName,
    phone,
    email: details.customerEmail,
    tripId,
  });

  const pickupPointId = await findPickupPointId(tripId, details.pickupLocation);

  let bookingId;
  try {
    const result = await executeQuery(queries.createBooking, [
      // Temporary unique ref, replaced with TFGW-YYYY-NNNN below
      `TMP-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      departureId,
      customerId,
      tripId,
      pickupPointId,
      people,
      withTransport,
      withoutTransport,
      travelMode,
      startDate,
      endDate,
      toCount(details.tripDays) || null,
      details.isCustomTrip ? 1 : 0,
      tripTotal,
      amountPaid,
      isAdvance ? amountPaid : 0,
      balance,
      isAdvance ? 'advance' : 'full',
      balance > 0 ? 'partial' : 'paid',
      transaction.merchant_order_id,
      transaction.transaction_id || null,
      transaction.phonepe_order_id || null,
      transaction.payment_method || null,
    ]);
    bookingId = result.insertId;
  } catch (error) {
    if (error?.code !== 'ER_DUP_ENTRY') throw error;
    // Already saved by an earlier success notification. Finished (it has its
    // TFGW ref): nothing to do. Still TMP-: an earlier try stopped half way
    // (e.g. a database error), so finish it now.
    const saved = (await executeQuery(queries.findBookingByOrder, [transaction.merchant_order_id]))[0];
    if (!saved || !String(saved.booking_ref).startsWith('TMP-')) return null;
    bookingId = saved.id;
    console.warn(`Finishing booking ${bookingId} for ${transaction.merchant_order_id} (left unfinished earlier)`);
  }

  // Extras: a problem here is logged and never stops the booking
  // Coupon used: saved on the booking, and counted once on the coupon
  if (details.couponId) {
    try {
      const saved = await executeQuery(queries.setBookingCoupon, [details.couponId, details.couponCode || null, toMoney(details.discount), bookingId]);
      if (saved.affectedRows) await executeQuery(queries.addCouponUse, [details.couponId]);
    } catch (error) {
      console.error(`Saving coupon ${details.couponCode} on booking ${bookingId} failed${error?.code === 'ER_BAD_FIELD_ERROR' ? ' (run coupons.sql on the database)' : ''}:`, error?.message || error);
    }
  }

  // Where the customer came from: "Came from" in the admin
  if (details.trafficSource || details.trafficCampaign) {
    try {
      await executeQuery(queries.setBookingTrafficSource, [details.trafficSource || null, details.trafficCampaign || null, bookingId]);
    } catch (error) {
      console.error(`Saving booking source on booking ${bookingId} failed${error?.code === 'ER_BAD_FIELD_ERROR' ? ' (run admin-server/sql/traffic_source.sql on the database)' : ''}:`, error?.message || error);
    }
  }

  // Price options booked ("2 × Chennai to Chennai"), as priced at payment
  const ticketOptions = Array.isArray(details.ticketOptions) ? details.ticketOptions : [];
  if (ticketOptions.length) {
    try {
      const [{ n } = {}] = await executeQuery(queries.countTicketOptions, [bookingId]);
      if (!Number(n)) {
        await executeQuery(queries.addTicketOptions, [ticketOptions.map((line) => [
          bookingId,
          Number(line.id) || null,
          String(line.label || 'Ticket').slice(0, 120),
          toMoney(line.price),
          toCount(line.people),
          line.with_transport ? 1 : 0,
        ])]);
      }
    } catch (error) {
      console.error('Saving ticket options failed:', error?.message || error);
    }
  }

  // The TFGW ref finishes the booking. Only the request that gives it goes
  // on to count the seats, save the invoice and email the admin (once).
  const finished = await executeQuery(queries.setBookingRef, [bookingId]);
  if (!finished.affectedRows) return null;

  await executeQuery(queries.addSeatsBooked, [people, departureId]);
  // Seats changed: the website's dates (seats left / sold out) are read again
  require('../utils/apiCache').clearApiCache();

  // First booking on this trip: it gets its trip code (Settings pattern)
  await require('../components/trip/tripCode').ensureTripCode(departureId)
    .catch((error) => console.error('Trip code failed:', error?.message || error));

  // Save the invoice PDF and email the customer their confirmation with it
  // (CC the business inbox), in the background: never holds up the booking
  emailCustomerConfirmation(bookingId, {
    to: String(details.customerEmail || '').trim(),
    name: details.customerName,
    tripName: details.trekName,
    startDate,
    endDate,
    people,
    pickupLocation: details.pickupLocation,
    tripTotal,
    amountPaid,
    balance,
    isAdvance,
  }).catch((error) => console.error('Invoice / confirmation email failed:', error?.message || error));

  // Email the admin in the background (the admin bell picks it up too)
  executeQuery(queries.getBookingRef, [bookingId])
    .then((rows) =>
      sendBookingAlert({
        bookingRef: rows[0]?.booking_ref,
        name: details.customerName,
        phone,
        email: details.customerEmail,
        tripName: details.trekName,
        startDate,
        endDate,
        isCustomTrip: Boolean(details.isCustomTrip),
        people,
        withTransport,
        withoutTransport,
        ticketOptions,
        couponCode: details.couponId ? details.couponCode : null,
        discount: details.couponId ? toMoney(details.discount) : 0,
        pickupLocation: details.pickupLocation,
        tripTotal,
        amountPaid,
        balance,
        isAdvance,
      })
    )
    .catch((error) => console.error('Booking alert failed:', error?.message || error));

  return bookingId;
}

// The invoice (saved PDF) and the customer's confirmation email with it.
// The invoice link uses the booking's private token (made here if needed).
async function emailCustomerConfirmation(bookingId, info) {
  const invoiceStore = require('../components/invoice/invoiceStore');
  const saved = await invoiceStore.getInvoicePdf(bookingId);
  if (!info.to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(info.to)) return; // no (valid) email given

  await executeQuery(queries.setInvoiceToken, [crypto.randomBytes(18).toString('base64url'), bookingId]);
  const [row] = await executeQuery(queries.getInvoiceToken, [bookingId]);
  const site = String(process.env.PUBLIC_SITE_URL || 'https://thefitnessgonewild.in').replace(/\/+$/, '');

  const sent = await sendBookingConfirmation({
    ...info,
    bookingRef: row?.booking_ref,
    invoiceUrl: row?.invoice_token ? `${site}/invoice/${row.invoice_token}` : null,
    pdf: saved?.pdf || null,
    pdfName: saved?.fileName,
  });
  if (sent && saved?.row?.id) await invoiceStore.markSent(saved.row.id).catch(() => {});
}

module.exports = {
  recordBooking,
  emailCustomerConfirmation,
};
