// Bookings screen: list, details, offline bookings, balance payments.
// Called by controller/controller.js; reads and writes through db/dbops.js.
const crypto = require('crypto');
const dbops = require('../../db/dbops');
const { executeQuery } = require('../../db/connection');
const tripCode = require('../../../server/src/components/trip/tripCode');
const { publicSiteUrl } = require('../../config');
const refundManager = require('../refund/refundManager');
const { includesTransport, couponDiscount } = require('../../../server/src/components/coupon/couponRules');
const {
  badRequest,
  notFound,
  pick,
  requireFields,
  toMoney,
  isDate,
  logActivity,
} = require('../../utils/http');
const {
  PAYMENT_METHODS,
  BOOKING_STATUSES,
  isActiveBooking,
  paymentStatusFor,
} = require('../common/rules');

// Each booking with its "Referred by guide" and commission
const getBookings = async ({ departureId, customerId }) =>
  require('../commission/commissionManager').withReferrals(await dbops.getBookings({ departureId, customerId }));

async function getBooking(id) {
  const booking = await dbops.getBookingById(id);
  if (!booking) throw notFound('Booking not found');

  const [payments, refunds, tickets, travellers] = await Promise.all([
    dbops.getBookingPayments(booking.id),
    refundManager.getRefundsForBooking(booking),
    dbops.getBookingTicketOptions([booking.id]),
    require('./travellers').listTravellers(booking.id).catch(() => []),
  ]);
  const party = await require('./party').partyOf(booking.id);
  const referral = (await require('../commission/commissionManager').referralsOf([booking.id]).catch(() => new Map())).get(Number(booking.id)) || { referred_by: null };
  // tickets: the price options booked ("2 × Chennai to Chennai"), if any
  // travellers: the other people on the booking (co-travellers)
  return { ...booking, payments, ...refunds, tickets: tickets.get(booking.id) || [], travellers, party, ...referral };
}

// Customers are added when they book; earlier leads with the same phone are linked
async function findOrCreateCustomer({ name, phone, email, tripId }) {
  const customerId = (await dbops.getCustomerIdByPhone(phone)) ||
    (await dbops.createCustomer({ name, phone, email, tripId }));
  await dbops.linkLeadsToCustomer(customerId, phone).catch(() => {});
  return customerId;
}

// Sales representative who sold the booking (an admin user), or null.
// Admin only: never shown to the customer.
async function soldByFrom(value) {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const id = Number(value);
  if (!Number.isInteger(id) || !(await dbops.isActiveAdminUser(id))) {
    throw badRequest('Choose a sales representative from the list');
  }
  return id;
}

// [{ id, people }] from the New booking form -> lines with the option's name
// and price, or null when the form sent with / without transport people
async function ticketLines(tripId, list) {
  if (!Array.isArray(list) || !list.length) return null;
  const options = (await dbops.getTripPriceOptions(tripId)).filter((o) => Number(o.is_active));
  const lines = [];
  for (const ticket of list) {
    const people = Math.max(0, Math.floor(Number(ticket?.people) || 0));
    if (!people) continue;
    const option = options.find((o) => o.id === Number(ticket.id));
    if (!option) throw badRequest('A price option of this booking is not on this trek any more. Please reload.');
    lines.push({ option_id: option.id, label: option.label, price: Number(option.price), people, with_transport: includesTransport(option.label) });
  }
  return lines.length ? lines : null;
}

// Coupon chosen on the New booking form: { coupon, discount } (taken off the
// total with GST), with the same rules as the website (dates, uses, trek, people, amount)
async function bookingCoupon(code, { tripId, people, tripAmount, gstPercent }) {
  const clean = String(code || '').trim().toUpperCase();
  if (!clean) return null;
  if (!(tripAmount > 0)) throw badRequest('Enter the trip amount (without GST) to apply a coupon');
  const row = await dbops.getCouponByCode(clean);
  const coupon = row && { ...row, trip_ids: row.trip_ids ? String(row.trip_ids).split(',').map(Number) : [] };
  const result = couponDiscount(coupon, { tripId, people, subtotal: tripAmount, gstRate: gstPercent / 100 });
  if (result.problem) throw badRequest(`Coupon ${clean}: ${result.problem}`);
  return { coupon, discount: result.discount };
}

// Booking taken by phone / WhatsApp / walk-in
// People in one booking: custom packages can be big groups (100+).
// The columns are SMALLINT (tripSchema.js widens them), so this is only a
// guard against an amount typed in the People box.
const MAX_PEOPLE = 9999;
// The same booking (trip, customer, people, amount) saved in the last 3 minutes
const RECENT_SAME_BOOKING = `
  SELECT booking_ref FROM bookings
  WHERE departure_id = ? AND customer_id = ? AND people = ? AND ABS(amount - ?) < 0.01
    AND status <> 'cancelled' AND booked_at > NOW() - INTERVAL 3 MINUTE
  ORDER BY id DESC LIMIT 1`;

async function createBooking(admin, body) {
  requireFields(body, ['departure_id', 'name', 'phone']);
  if ((body.trip_amount === undefined || body.trip_amount === '') && (body.amount === undefined || body.amount === '')) {
    throw badRequest('Enter the trip amount');
  }

  const departure = await dbops.getDepartureForBooking(body.departure_id);
  if (!departure) throw badRequest('Trip coordination not found');

  // A trek with price options: people per option ("Without transport" ones are without)
  const tickets = await ticketLines(departure.trip_id, body.ticket_options);
  const peopleIn = (lines) => lines.reduce((sum, l) => sum + l.people, 0);
  const withTransport = tickets
    ? peopleIn(tickets.filter((l) => l.with_transport))
    : Math.max(0, Number(body.with_transport_people) || 0);
  const withoutTransport = tickets
    ? peopleIn(tickets.filter((l) => !l.with_transport))
    : Math.max(0, Number(body.without_transport_people) || 0);
  const people = withTransport + withoutTransport;
  if (people < 1) throw badRequest('Add at least one person');
  // A number this big is almost always the amount typed in the wrong box
  if (people > MAX_PEOPLE) {
    throw badRequest(`People: ${MAX_PEOPLE} at most in one booking (you entered ${people}). Did you type the amount in the People box?`);
  }

  // The trip amount is entered without GST; GST (Settings, 5%) is added on
  // top, then a coupon comes off that total.
  // "Paid now" is what the customer actually sent (e.g. an advance).
  const gst = await dbops.getGstPercent();
  const hasTripAmount = body.trip_amount !== undefined && body.trip_amount !== '';
  const applied = await bookingCoupon(body.coupon_code, {
    tripId: departure.trip_id,
    people,
    tripAmount: hasTripAmount ? toMoney(body.trip_amount) : 0,
    gstPercent: gst,
  });
  const discount = applied?.discount || 0;
  const amount = hasTripAmount
    ? toMoney(Number(body.trip_amount) * (1 + gst / 100) - discount)
    : toMoney(body.amount);
  const paid = toMoney(body.paid_amount);
  if (amount <= 0) throw badRequest('Trip amount must be more than 0');
  if (paid > amount) throw badRequest('Paid amount cannot be more than the total');

  const method = body.payment_method || 'upi';
  if (paid > 0 && !PAYMENT_METHODS.includes(method)) throw badRequest('Unknown payment method');

  const status = BOOKING_STATUSES.includes(body.status) ? body.status : 'confirmed';
  // Not chosen: the person entering the booking sold it
  const soldBy = (await soldByFrom(body.sold_by)) ?? admin.id ?? null;

  // Saved twice? (the first save worked but its answer was lost: a dropped
  // connection, the server restarting…, and the form was sent again)
  const existingCustomer = await dbops.getCustomerIdByPhone(String(body.phone).trim());
  if (existingCustomer) {
    const [same] = await executeQuery(RECENT_SAME_BOOKING, [departure.id, existingCustomer, people, amount]);
    if (same) {
      throw badRequest(`This booking was already saved a moment ago (${same.booking_ref}). Close this and refresh the list; no need to add it again.`);
    }
  }

  const customerId = await findOrCreateCustomer({
    name: String(body.name).trim(),
    phone: String(body.phone).trim(),
    email: body.email,
    tripId: departure.trip_id,
  });

  let travelMode = 'without_transport';
  if (withTransport && withoutTransport) travelMode = 'mixed';
  else if (withTransport) travelMode = 'with_transport';

  const isAdvance = paid > 0 && paid < amount;

  const bookingId = await dbops.createBooking({
    // Temporary unique ref, replaced with TFGW-YYYY-NNNN below
    booking_ref: `TMP-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    departure_id: departure.id,
    customer_id: customerId,
    trip_id: departure.trip_id,
    pickup_point_id: body.pickup_point_id || null,
    people,
    with_transport_people: withTransport,
    without_transport_people: withoutTransport,
    travel_mode: travelMode,
    trek_start_date: departure.start_date,
    trek_end_date: departure.end_date,
    trip_days: departure.days,
    is_custom_trip: departure.departure_type === 'custom' ? 1 : 0,
    amount,
    amount_paid: paid,
    advance_amount: isAdvance ? paid : 0,
    balance_amount: toMoney(amount - paid),
    payment_type: isAdvance ? 'advance' : 'full',
    status,
    payment_status: paymentStatusFor(amount, paid),
    notes: body.notes || null,
    sold_by: soldBy,
    paid_at: paid > 0 ? new Date() : null,
    // Coupon columns only when one is used (they come with coupons.sql)
    ...(applied ? { coupon_id: applied.coupon.id, coupon_code: applied.coupon.code, discount_amount: discount } : {}),
  });

  await dbops.setBookingRef(bookingId);
  if (tickets) await dbops.addBookingTicketOptions(bookingId, tickets);
  if (applied) await dbops.addCouponUse(applied.coupon.id);

  if (paid > 0) {
    await dbops.createBookingPayment({
      bookingId,
      amount: paid,
      method,
      reference: body.payment_reference,
      note: 'Paid at booking',
      receivedBy: admin.id,
    });
  }

  if (isActiveBooking(status)) await dbops.changeDepartureSeats(departure.id, people);

  await logActivity(admin, 'create', 'booking', bookingId,
    `${body.name} · ${people} people · ₹${amount}${applied ? ` · coupon ${applied.coupon.code} −₹${discount}` : ''}`);

  // First booking on this trip: it gets its trip code (Settings pattern)
  await tripCode.ensureTripCode(departure.id).catch((error) =>
    console.error('Trip code failed:', error?.message || error));

  // Save the invoice PDF straight away (ready to send from the ⋮ menu)
  await invoiceStore.ensureInvoice(bookingId, admin.id).catch((error) =>
    console.error('Invoice save failed:', error?.message || error));

  // A guide who brought this customer: their commission (Guide Commissions)
  if (body.referred_by || body.referred_guide_id) {
    await require('../commission/commissionManager').setBookingReferral(admin, bookingId, {
      referred_by: body.referred_by || undefined,
      referred_guide_id: body.referred_by ? undefined : body.referred_guide_id,
      guide_commission: body.guide_commission ?? '',
    });
  }
  return { id: bookingId };
}

async function updateBooking(admin, id, body) {
  const booking = await dbops.getBookingRow(id);
  if (!booking) throw notFound('Booking not found');

  const data = pick(body, ['status', 'pickup_point_id', 'notes', 'amount', 'trip_group_id']);
  // Trip group (Trip Coordination): a group of this booking's trip date; empty = none
  if (data.trip_group_id !== undefined) {
    data.trip_group_id = await require('../coordination/tripGroups').groupForBooking(data.trip_group_id, booking.departure_id);
  }
  // A booking given to a B2B vendor stays as it is (its seats and money are
  // in the B2B record); a booking cannot be marked transferred here either
  if (booking.status === 'transferred' && (data.status !== undefined && data.status !== 'transferred' || data.amount !== undefined || body.trip_amount !== undefined && body.trip_amount !== '')) {
    throw badRequest('This booking was transferred to a B2B vendor. Its status and amount cannot be changed.');
  }
  // Transport changed later (e.g. with → without): the same number of people,
  // moved between with and without transport (the office sets the new price)
  let transportChanged = false;
  if (body.with_transport_people !== undefined || body.without_transport_people !== undefined) {
    const withT = Number(body.with_transport_people ?? booking.with_transport_people);
    const withoutT = Number(body.without_transport_people ?? booking.without_transport_people);
    if (!Number.isInteger(withT) || !Number.isInteger(withoutT) || withT < 0 || withoutT < 0) {
      throw badRequest('People with / without transport: whole numbers');
    }
    if (withT !== Number(booking.with_transport_people) || withoutT !== Number(booking.without_transport_people)) {
      if (booking.status === 'transferred') throw badRequest('This booking was transferred to a B2B vendor. Its transport cannot be changed.');
      if ((await dbops.getBookingTicketOptions([booking.id])).get(booking.id)?.length) {
        throw badRequest('This booking has price options (tickets): its transport cannot be changed here');
      }
      if (withT + withoutT !== Number(booking.people)) {
        throw badRequest(`With + without transport must add up to ${booking.people} people`);
      }
      data.with_transport_people = withT;
      data.without_transport_people = withoutT;
      data.travel_mode = withT && withoutT ? 'mixed' : withT ? 'with_transport' : 'without_transport';
      // Nobody with transport: no pickup; someone with transport: a pickup is needed
      if (!withT) data.pickup_point_id = null;
      else if (!(data.pickup_point_id || booking.pickup_point_id)) throw badRequest('Choose a pickup point for the people with transport');
      transportChanged = true;
    }
  }
  if (data.pickup_point_id === '') data.pickup_point_id = null;

  if (data.status === 'transferred' && booking.status !== 'transferred') {
    throw badRequest('Use “Transfer to vendor” in Trip Coordination to transfer a booking');
  }
  // Sold by: change it, or empty to clear it. Checked only when it changes,
  // so a booking keeps a rep who has since been deactivated.
  if (body.sold_by !== undefined && String(body.sold_by ?? '') !== String(booking.sold_by ?? '')) {
    data.sold_by = await soldByFrom(body.sold_by);
  }
  // Edited as the trip amount without GST: total = amount + GST − coupon
  if (body.trip_amount !== undefined && body.trip_amount !== '') {
    data.amount = Number(body.trip_amount) * (1 + (await dbops.getGstPercent()) / 100) - (Number(booking.discount_amount) || 0);
  }

  if (data.status !== undefined && !BOOKING_STATUSES.includes(data.status)) {
    throw badRequest('Unknown booking status');
  }

  if (data.amount !== undefined) {
    data.amount = toMoney(data.amount);
    if (data.amount < Number(booking.amount_paid)) {
      // e.g. paid in full with transport, then changed to without transport
      throw badRequest(`The new total ₹${data.amount} is less than the ₹${Number(booking.amount_paid)} already paid. `
        + 'Keep the total at least the amount paid, and give the difference back with Refund on this booking.');
    }
    data.balance_amount = toMoney(data.amount - Number(booking.amount_paid));
    data.payment_status = paymentStatusFor(data.amount, Number(booking.amount_paid));
  }

  // "Referred by guide" / commission: saved after the booking (a percent
  // commission is worked out from the new amount)
  const referralSent = body.referred_by !== undefined || body.referred_guide_id !== undefined || body.guide_commission !== undefined;
  if (!Object.keys(data).length && !referralSent) throw badRequest('Nothing to update');
  if (!Object.keys(data).length) {
    await require('../commission/commissionManager').setBookingReferral(admin, booking.id, body);
    return { id: booking.id };
  }

  await dbops.updateBooking(booking.id, data);

  // Keep the departure seat count in step with cancellations
  if (data.status && isActiveBooking(booking.status) !== isActiveBooking(data.status)) {
    await dbops.changeDepartureSeats(
      booking.departure_id,
      isActiveBooking(data.status) ? booking.people : -booking.people
    );
  }

  await logActivity(admin, 'update', 'booking', booking.id, transportChanged
    ? `transport: ${booking.with_transport_people} with / ${booking.without_transport_people} without → ${data.with_transport_people} with / ${data.without_transport_people} without; ${Object.keys(data).join(', ')}`
    : Object.keys(data).join(', '));

  if (referralSent) await require('../commission/commissionManager').setBookingReferral(admin, booking.id, body);

  // The invoice shows the transport and the pickup: a new version when either
  // changed (amount changes get one anyway when the invoice is next opened)
  const pickupChanged = data.pickup_point_id !== undefined
    && String(data.pickup_point_id ?? '') !== String(booking.pickup_point_id ?? '');
  if (transportChanged || pickupChanged) {
    await invoiceStore.ensureInvoice(booking.id, admin.id, { force: true }).catch((error) =>
      console.error('Invoice save failed:', error?.message || error));
  }
  return { id: booking.id };
}

/**
 * Some of the people on a booking cancel (e.g. booked 2, one drops out).
 * The booking keeps going with fewer people: its seats go back to the trip
 * date, and the office says what the customer pays in the end and how much
 * goes back to them now.
 *   body.cancel_with / cancel_without   people cancelling, with / without transport
 *   body.final_amount   what the customer pays in the end (incl. GST): the
 *                       people still going + any cancellation charge kept
 *   body.refund         { mode: 'none' | 'manual' | 'phonepe', amount, method,
 *                         reference, refunded_at, reason }
 * Refunds are taken off a booking's total in the money reports (income =
 * total − refunds), so the new total = final amount + every refund on it
 * (earlier ones and this one); the balance stays total − paid.
 */
async function cancelPeople(admin, id, body = {}) {
  const booking = await dbops.getBookingRow(id);
  if (!booking) throw notFound('Booking not found');
  if (booking.status === 'cancelled') throw badRequest('This booking is already cancelled');
  if (booking.status === 'transferred') throw badRequest('This booking was transferred to a B2B vendor. Its people cannot be changed.');
  const bookedWith = Number(booking.with_transport_people) || 0;
  const bookedWithout = Number(booking.without_transport_people) || 0;
  const whole = (n) => Number.isInteger(n) && n >= 0;

  // A booking with price options ("2 × Bangalore to Bangalore"): people
  // cancel from each option (body.cancel_tickets: [{ id, people }])
  const tickets = (await dbops.getBookingTicketOptions([booking.id])).get(booking.id) || [];
  const ticketChanges = [];
  let cancelWith = 0;
  let cancelWithout = 0;
  if (tickets.length) {
    const asked = new Map((Array.isArray(body.cancel_tickets) ? body.cancel_tickets : [])
      .map((t) => [Number(t?.id), Number(t?.people || 0)]));
    for (const ticket of tickets) {
      const n = asked.get(Number(ticket.id)) || 0;
      if (!whole(n)) throw badRequest('People cancelling: whole numbers');
      if (n > Number(ticket.people)) throw badRequest(`Only ${ticket.people} people are booked on ${ticket.label}`);
      if (!n) continue;
      ticketChanges.push({ id: ticket.id, label: ticket.label, n, left: Number(ticket.people) - n });
      if (Number(ticket.with_transport)) cancelWith += n;
      else cancelWithout += n;
    }
  } else {
    cancelWith = Number(body.cancel_with || 0);
    cancelWithout = Number(body.cancel_without || 0);
    if (![cancelWith, cancelWithout].every(whole)) throw badRequest('People cancelling: whole numbers');
  }
  if (cancelWith > bookedWith) throw badRequest(`Only ${bookedWith} people are booked with transport`);
  if (cancelWithout > bookedWithout) throw badRequest(`Only ${bookedWithout} people are booked without transport`);
  const cancelled = cancelWith + cancelWithout;
  const people = Number(booking.people);
  if (cancelled < 1) throw badRequest('Choose how many people are cancelling');
  if (cancelled >= people) throw badRequest('Everyone is cancelling: set the booking status to Cancelled instead');

  const finalAmount = toMoney(body.final_amount);
  if (!(finalAmount >= 0) || String(body.final_amount ?? '').trim() === '') throw badRequest('Enter what the customer pays in the end');

  const { refundInfo: info } = await refundManager.getRefundsForBooking(booking);
  const refund = body.refund || {};
  const refundMode = ['manual', 'phonepe'].includes(refund.mode) ? refund.mode : 'none';
  const refundNow = refundMode === 'none' ? 0 : toMoney(refund.amount);
  if (refundMode !== 'none' && !(refundNow > 0)) throw badRequest('Enter the refund amount, or choose No refund');
  // A refund needs the Payments screen too (as the Refund button)
  if (refundNow && !require('../permission/permissionManager').rolesFor('payments').includes(admin?.role)) {
    throw badRequest('Your role cannot give refunds: choose No refund and ask someone with the Payments screen');
  }
  if (refundNow > info.refundable + 0.009) throw badRequest(`Only ₹${info.refundable} can be refunded on this booking`);
  if (refundMode === 'phonepe' && refundNow > info.phonepeRefundable + 0.009) {
    throw badRequest(`Only ₹${info.phonepeRefundable} can go back through PhonePe`);
  }

  // Paid so far, minus refunds already given or in process
  const paid = Number(booking.amount_paid);
  const netPaid = info.refundable;
  const extra = toMoney(netPaid - finalAmount - refundNow);
  if (extra > 0.009) {
    throw badRequest(`The customer has paid ₹${netPaid}. With a final amount of ₹${finalAmount} they get ₹${toMoney(netPaid - finalAmount)} back: `
      + 'refund that, or make the final amount bigger (e.g. a cancellation charge).');
  }
  const earlierRefunds = toMoney(paid - netPaid);
  const amount = toMoney(finalAmount + earlierRefunds + refundNow);

  const withT = bookedWith - cancelWith;
  const withoutT = bookedWithout - cancelWithout;
  const data = {
    people: people - cancelled,
    with_transport_people: withT,
    without_transport_people: withoutT,
    travel_mode: withT && withoutT ? 'mixed' : withT ? 'with_transport' : 'without_transport',
    amount,
    balance_amount: toMoney(amount - paid),
    payment_status: paymentStatusFor(amount, paid),
  };
  if (!withT) data.pickup_point_id = null; // nobody left with transport: no pickup
  await dbops.updateBooking(booking.id, data);
  // The price options keep the people still going (an option with nobody left goes)
  for (const change of ticketChanges) {
    if (change.left > 0) await executeQuery('UPDATE booking_ticket_options SET people = ? WHERE id = ?', [change.left, change.id]);
    else await executeQuery('DELETE FROM booking_ticket_options WHERE id = ?', [change.id]);
  }

  // Their seats go back to the trip date
  if (isActiveBooking(booking.status)) await dbops.changeDepartureSeats(booking.departure_id, -cancelled);

  const reason = String(refund.reason || body.reason || '').trim().slice(0, 300);
  await logActivity(admin, 'update', 'booking', booking.id,
    `${cancelled} of ${people} people cancelled (${ticketChanges.length
      ? ticketChanges.map((c) => `${c.n} × ${c.label}`).join(', ')
      : `${cancelWith} with / ${cancelWithout} without transport`}); `
    + `pays ₹${finalAmount} in the end; total ₹${booking.amount} → ₹${amount}${refundNow ? `; refund ₹${refundNow} (${refundMode})` : ''}${reason ? ` · ${reason}` : ''}`);

  await invoiceStore.ensureInvoice(booking.id, admin.id, { force: true }).catch((error) =>
    console.error('Invoice save failed:', error?.message || error));

  // The refund last: the booking is already changed if it fails (it can be
  // given again with Refund on the booking)
  if (!refundNow) return { id: booking.id, refund: null };
  try {
    const result = await refundManager.createRefund(admin, booking.id, {
      mode: refundMode,
      amount: refundNow,
      method: refund.method,
      reference: refund.reference,
      refunded_at: refund.refunded_at || undefined,
      reason: reason || `${cancelled} of ${people} people cancelled`,
    });
    return { id: booking.id, refund: result };
  } catch (error) {
    throw badRequest(`The ${cancelled} people were removed from the booking, but the refund failed: ${error.message}. `
      + 'Give it again with Refund on this booking.');
  }
}

/**
 * Deletes a booking everywhere (e.g. the customer cancelled): its payments,
 * refunds, tickets, invoices, WhatsApp messages and website payment record.
 * Its seats go back to the trip date and the coupon use is given back. The
 * customer stays (with their enquiries and other bookings). The admin types
 * the booking number to confirm. Kept in the Activity Log.
 */
async function deleteBooking(admin, id, { confirm } = {}) {
  const booking = await dbops.getBookingRow(id);
  if (!booking) throw notFound('Booking not found');
  if (String(confirm || '').trim().toUpperCase() !== String(booking.booking_ref).toUpperCase()) {
    throw badRequest(`Type the booking number ${booking.booking_ref} to delete it`);
  }
  if (await dbops.countPendingPhonePeRefunds(booking.id)) {
    throw badRequest('A PhonePe refund of this booking is still in process. Wait until it completes, then delete the booking.');
  }

  const details = await dbops.getBookingById(booking.id);
  // Out of its party first (when it was the lead, the next one leads)
  await require('./party').leave(admin, booking.id, { log: false }).catch(() => {});
  // Seats first: a cancelled booking already gave them back
  if (isActiveBooking(booking.status) && booking.departure_id) {
    await dbops.changeDepartureSeats(booking.departure_id, -Number(booking.people || 0));
  }
  const removed = await dbops.deleteBookingEverywhere(booking);

  await logActivity(admin, 'delete', 'booking', booking.id, [
    `${booking.booking_ref} deleted`,
    details?.customer_name && `${details.customer_name} (${details.customer_phone})`,
    details?.trip_name,
    `${booking.people} people`,
    `total ₹${booking.amount}, paid ₹${booking.amount_paid}${Number(booking.refund_amount) > 0 ? `, refunded ₹${booking.refund_amount}` : ''}`,
    booking.merchant_order_id && `PhonePe order ${booking.merchant_order_id}`,
    booking.coupon_code && `coupon ${booking.coupon_code}`,
  ].filter(Boolean).join(' · '));

  return { id: booking.id, booking_ref: booking.booking_ref, removed };
}

// Balance collected after booking (cash, UPI, bank transfer…)
async function addBookingPayment(admin, id, body) {
  requireFields(body, ['amount']);

  const booking = await dbops.getBookingRow(id);
  if (!booking) throw notFound('Booking not found');

  const amount = toMoney(body.amount);
  const balance = Number(booking.balance_amount);
  if (amount <= 0) throw badRequest('Amount must be more than 0');
  if (amount > balance + 0.009) throw badRequest(`Amount is more than the balance (₹${balance})`);

  const method = body.method || 'upi';
  if (!PAYMENT_METHODS.includes(method)) throw badRequest('Unknown payment method');

  await dbops.createBookingPayment({
    bookingId: booking.id,
    amount,
    method,
    reference: body.reference,
    note: body.note,
    receivedBy: admin.id,
    paidAt: body.paid_at,
  });

  const amountPaid = toMoney(Number(booking.amount_paid) + amount);
  const newBalance = toMoney(Number(booking.amount) - amountPaid);
  const paymentStatus = paymentStatusFor(Number(booking.amount), amountPaid);

  // Balance cleared: optionally close the booking as completed
  const completeNow = Boolean(body.mark_completed) && newBalance <= 0 && booking.status !== 'cancelled';
  const status = completeNow ? 'completed' : booking.status;

  await dbops.updateBookingPayment(booking.id, { amountPaid, balance: newBalance, paymentStatus, status });

  await logActivity(
    admin, 'payment', 'booking', booking.id,
    `₹${amount} via ${method}${completeNow ? ' · marked completed' : ''}`
  );
  return { id: booking.id, balance: newBalance, paymentStatus, status };
}

/* ---------------- Change date ---------------- */

// YYYY-MM-DD plus some days
const addDays = (date, days) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const showDate = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const daysBetween = (start, end) => Math.round((new Date(`${end}T00:00:00Z`) - new Date(`${start}T00:00:00Z`)) / 86400000) + 1;

/**
 * Moves a booking to another date of the same trip (the customer changed
 * their date). body: { departure_id } = an existing trip date (Trip
 * Coordination), or { start_date } = a date that is made when it does not
 * exist yet (same number of days as now). The booking's people move with it:
 * seats are given back on the old date and taken on the new one, so both
 * Trip Coordination lists, the guides' portal and the website's seats left
 * are right. Money, payments and tickets stay as they are; a new invoice
 * version shows the new date. allow_full: move even when the new date has
 * too few seats left. reason: kept in the Activity Log.
 */
async function moveBooking(admin, id, body = {}) {
  const booking = await dbops.getBookingRow(id);
  if (!booking) throw notFound('Booking not found');
  if (booking.status === 'transferred') {
    throw badRequest('This booking was transferred to a B2B vendor, so its date cannot be changed here.');
  }

  const from = booking.departure_id ? await dbops.getDepartureForBooking(booking.departure_id) : null;
  const days = Math.max(1, Number(booking.trip_days) || Number(from?.days) || 1);

  // The new trip date: chosen from Trip Coordination, or a date (found or made)
  let toId = Number(body.departure_id) || null;
  let created = false;
  if (!toId) {
    if (!isDate(body.start_date)) throw badRequest('Choose the new date');
    const wanted = {
      trip_id: booking.trip_id,
      start_date: body.start_date,
      end_date: isDate(body.end_date) ? body.end_date : addDays(body.start_date, days - 1),
      departure_type: from?.departure_type || (Number(booking.is_custom_trip) ? 'custom' : 'scheduled'),
    };
    if (wanted.end_date < wanted.start_date) throw badRequest('Return date cannot be before the travel date');
    const existing = await dbops.findDeparture(wanted);
    if (existing) toId = existing.id;
    else {
      toId = await dbops.createDeparture({ ...wanted, status: 'open' });
      created = true;
      await logActivity(admin, 'create', 'departure', toId, `${wanted.start_date} → ${wanted.end_date} (date change of ${booking.booking_ref})`);
    }
  }

  const to = await dbops.getDepartureById(toId);
  if (!to) throw badRequest('Trip coordination not found');
  if (Number(to.trip_id) !== Number(booking.trip_id)) throw badRequest('The new date must be of the same trip');
  if (Number(to.id) === Number(booking.departure_id)) throw badRequest('The booking is already on this date');
  if (['cancelled', 'completed'].includes(to.status)) {
    throw badRequest(`The trip on ${showDate(to.start_date)} is ${to.status}. Choose another date.`);
  }

  const people = Number(booking.people) || 0;
  const active = isActiveBooking(booking.status);
  const seatsLeft = Number(to.seats_total) - Number(to.seats_booked);
  if (active && people > seatsLeft && !body.allow_full) {
    throw badRequest(`Only ${Math.max(0, seatsLeft)} seat${seatsLeft === 1 ? '' : 's'} left on ${showDate(to.start_date)} (this booking has ${people}). Tick "Move even if full" to move it anyway.`);
  }

  // Its trip group and party belong to the old date: the booking leaves them
  await require('../trekLead/trekLeadSchema').ensureSchema();
  await require('./party').leave(admin, booking.id, { log: false }).catch(() => {});
  await dbops.updateBooking(booking.id, {
    trip_group_id: null,
    departure_id: to.id,
    trek_start_date: to.start_date,
    trek_end_date: to.end_date,
    trip_days: daysBetween(to.start_date, to.end_date),
  });

  // Seats: back on the old date, taken on the new one (cancelled bookings hold none)
  if (active && people) {
    if (booking.departure_id) await dbops.changeDepartureSeats(booking.departure_id, -people);
    await dbops.changeDepartureSeats(to.id, people);
  }

  const reason = String(body.reason || '').trim().slice(0, 200);
  await logActivity(admin, 'update', 'booking', booking.id,
    `${booking.booking_ref} date changed: ${from ? showDate(from.start_date) : 'no date'} → ${showDate(to.start_date)}${reason ? ` · ${reason}` : ''}`);

  // The new trip date gets its trip code (Settings pattern) if it has none
  await tripCode.ensureTripCode(to.id).catch((error) =>
    console.error('Trip code failed:', error?.message || error));
  // New invoice version with the new date
  await invoiceStore.ensureInvoice(booking.id, admin.id, { force: true }).catch((error) =>
    console.error('Invoice save failed:', error?.message || error));

  return { id: booking.id, departure_id: to.id, start_date: to.start_date, end_date: to.end_date, created };
}

/* ---------------- Invoice on WhatsApp ---------------- */
const invoiceStore = require('../../../server/src/components/invoice/invoiceStore');
const whatsappCloud = require('../../../server/src/components/whatsapp/whatsappCloud');

// The saved invoice PDF of a booking (a new version is made if amounts changed)
async function getInvoicePdf(admin, id) {
  const saved = await invoiceStore.getInvoicePdf(id, admin?.id || null);
  if (!saved?.pdf) throw notFound('Booking not found');
  return { fileName: saved.fileName, pdf: saved.pdf, invoiceNo: saved.row.invoice_no };
}

// Saved invoices of a booking (newest first)
const getInvoices = (id) => invoiceStore.listInvoices(id);

const inr = (v) => `₹${Number(v || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const shortDate = (v) => (v ? new Date(`${String(v).slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '');

// Private invoice link for the booking (created once) and a ready WhatsApp message
async function getInvoiceLink(admin, id, { send = false } = {}) {
  let booking = await dbops.getBookingRow(id);
  if (!booking) throw notFound('Booking not found');

  const saved = await invoiceStore.ensureInvoice(booking.id, admin?.id || null);
  if (send && saved) await invoiceStore.markSent(saved.id);

  if (!booking.invoice_token) {
    await dbops.setInvoiceToken(booking.id, crypto.randomBytes(18).toString('base64url'));
    booking = await dbops.getBookingRow(id);
  }
  const details = await dbops.getBookingById(booking.id);
  const url = `${publicSiteUrl}/invoice/${booking.invoice_token}`;

  const balance = Number(details.balance_amount);
  const dates = details.trek_end_date && details.trek_end_date !== details.trek_start_date
    ? `${shortDate(details.trek_start_date)} – ${shortDate(details.trek_end_date)}`
    : shortDate(details.trek_start_date);

  const lines = [
    `Hi ${details.customer_name}, thank you for booking with The Fitness Gone Wild! 🏔️`,
    '',
    `*${details.trip_name || 'Your trip'}*`,
    `📅 ${dates}`,
    `👥 ${details.people} ${Number(details.people) === 1 ? 'person' : 'people'}${details.pickup_name ? ` · Pickup: ${details.pickup_name}` : ''}`,
    `🧾 Booking ID: ${details.booking_ref}${saved ? ` · Invoice ${saved.invoice_no}` : ''}`,
    '',
    `Total: ${inr(details.amount)} (incl. GST)`,
    `Paid: ${inr(details.amount_paid)}`,
    details.status === 'cancelled' ? 'Status: Cancelled' : (balance > 0.009 ? `*Balance due: ${inr(balance)}*` : '✅ Fully paid'),
    '',
    `Your invoice: ${url}`,
    `Download PDF: ${url}/pdf`,
  ];

  if (send) await logActivity(admin, 'invoice', 'booking', booking.id, `${saved?.invoice_no || 'invoice'} sent on WhatsApp`);
  return { url, phone: details.customer_phone, message: lines.join('\n'), invoiceNo: saved?.invoice_no || null };
}

// Template values, in this order (see README: "booking_invoice" template)
// {{1}} name · {{2}} trip · {{3}} dates · {{4}} booking ID · {{5}} total · {{6}} paid · {{7}} balance
async function sendInvoiceWhatsApp(admin, id) {
  const saved = await invoiceStore.getInvoicePdf(id, admin?.id || null);
  if (!saved?.pdf) throw notFound('Booking not found');
  const b = await dbops.getBookingById(id);

  const dates = b.trek_end_date && b.trek_end_date !== b.trek_start_date
    ? `${shortDate(b.trek_start_date)} – ${shortDate(b.trek_end_date)}`
    : shortDate(b.trek_start_date);
  const balance = Number(b.balance_amount);

  const result = await whatsappCloud.sendInvoiceDocument({
    bookingId: b.id,
    invoiceId: saved.row.id,
    phone: b.customer_phone,
    pdf: saved.pdf,
    fileName: saved.fileName,
    sentBy: admin?.id,
    params: [
      b.customer_name,
      b.trip_name || 'your trip',
      dates || '-',
      b.booking_ref,
      inr(b.amount),
      inr(b.amount_paid),
      b.status === 'cancelled' ? 'Cancelled' : balance > 0.009 ? inr(balance) : 'Nil (fully paid)',
    ],
  });

  await invoiceStore.markSent(saved.row.id);
  await logActivity(admin, 'invoice', 'booking', b.id, `${saved.row.invoice_no} sent by WhatsApp API to ${result.to}`);
  return { to: result.to, invoiceNo: saved.row.invoice_no, messageId: result.id };
}

const getWhatsappMessages = (id) => whatsappCloud.messagesForBooking(id);

const getWhatsappStatus = () => ({
  configured: whatsappCloud.isConfigured(),
  template: whatsappCloud.templateName(),
});

const checkDates = (from, to) => {
  for (const value of [from, to]) {
    if (value && !isDate(value)) throw badRequest('Dates must be YYYY-MM-DD');
  }
};

// Sales performance: bookings, people and amounts per sales representative.
// from / to: YYYY-MM-DD (booking date), either may be left out
async function getSalesByRep({ from, to } = {}) {
  checkDates(from, to);
  const rows = await dbops.getSalesByRep(from || null, to || null);
  return rows.map((r) => ({
    ...r,
    // Website bookings nobody has been credited with yet
    sold_by_name: r.sold_by ? r.sold_by_name || `User #${r.sold_by}` : 'Not assigned',
    bookings: Number(r.bookings),
    people: Number(r.people),
    booking_value: toMoney(r.booking_value),
    collected: toMoney(r.collected),
    online_bookings: Number(r.online_bookings),
  }));
}

// One representative's bookings in the period (soldBy = user id, or 'none'
// for bookings nobody has been credited with); cancelled ones left out
async function getSalesBookings({ soldBy, from, to } = {}) {
  checkDates(from, to);
  if (soldBy !== 'none' && !Number.isInteger(Number(soldBy))) throw badRequest('Choose a sales representative');
  return dbops.getSalesBookings(soldBy === 'none' ? null : Number(soldBy), from || null, to || null);
}

module.exports = {
  getSalesByRep,
  getSalesBookings,
  sendInvoiceWhatsApp,
  getWhatsappMessages,
  getWhatsappStatus,
  getInvoiceLink,
  getInvoicePdf,
  getInvoices,
  getBookings,
  getBooking,
  createBooking,
  updateBooking,
  cancelPeople,
  moveBooking,
  deleteBooking,
  addBookingPayment,
};
