
const crypto = require('crypto');

const { generatePaymentReceiptHtml, } = require('../utils/paymentReceipt');
const paymentDbOps = require('../db/paymentDbops');
const phonepeComponent = require('../components/payment/phonepeComponent');
const component = require('../components/trekDetails');
const brochureComponent = require('../components/broucher/broucher')
const couponComponent = require('../components/coupon/coupon');
const { cleanTrafficSource } = require('../utils/trafficSource');

// "Customise dates" on the booking pop-up: off for now. Set to true to allow
// customised trips again (and SHOW_CUSTOM_DATES in BookingModal.jsx).
const CUSTOM_DATES_ENABLED = false;

// Site the customer is paying from. Falls back to the Referer
// when a browser or proxy does not send the Origin header.
function getRequestOrigin(req) {
  const origin = req.get('origin');

  if (origin && origin !== 'null') {
    return origin;
  }

  try {
    return new URL(req.get('referer')).origin;
  } catch {
    return '';
  }
}

// Regions and departure cities for the website filters
exports.getSiteFilters = async (req, res) => {
  const result = await component.getSiteFilters();
  if (!result.success) {
    return res.status(500).json({ success: false, message: 'Error fetching filters' });
  }
  return res.status(200).json({ success: true, data: result.data });
};

exports.getTrekCategories = async (req, res) => {
  try {
    const result = await component.getTrekCategories();
    if (!result.success) throw new Error(result.message);
    return res.status(200).json({
      success: true,
      message: 'Trek categories fetched successfully',
      data: result.data,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Error fetching trek categories',
    });
  }
};

exports.getTrekDetails = async (req, res) => {
  const categoryId = req.query.category_id;
  try {
    const result = await component.getTrekDetails(categoryId);
    if (!result.success) throw new Error(result.message);
    return res.status(200).json({
      success: true,
      message: 'Trek details fetched successfully',
      data: result.data,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Error fetching trek details',
    });
  }
};

// GET /api/trek?slug=netravati — one trek for its shareable page
exports.getTrekBySlug = async (req, res) => {
  const result = await component.getTrekBySlug(String(req.query.slug || ''));
  if (!result.success) {
    return res.status(500).json({ success: false, message: 'Error fetching trek' });
  }
  if (!result.data) {
    return res.status(404).json({ success: false, message: 'Trek not found' });
  }
  return res.status(200).json({ success: true, data: result.data });
};

exports.getFeaturedTrips = async (req, res) => {
  try {
    const result = await component.getFeaturedTrips();
    if (!result.success) throw new Error(result.message);
    return res.status(200).json({
      success: true,
      message: 'Featured trips fetched successfully',
      data: result.data || [],
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Error fetching featured trips',
    });
  }
};

exports.getAbout = async (req, res) => {
  try {
    const data = await require('../components/about/aboutPage').getAbout();
    return res.status(200).json({ success: true, message: 'About page fetched successfully', data });
  } catch (error) {
    console.error('Error fetching about page:', error?.message || error);
    return res.status(500).json({ success: false, message: 'Error fetching about page' });
  }
};

exports.getHero = async (req, res) => {
  try {
    const result = await component.getHero();
    if (!result.success) throw new Error(result.message);
    return res.status(200).json({ success: true, message: 'Hero fetched successfully', data: result.data });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Error fetching hero' });
  }
};

exports.getReviews = async (req, res) => {
  try {
    const result = await component.getReviews();
    if (!result.success) throw new Error(result.message);
    return res.status(200).json({
      success: true,
      message: 'Reviews fetched successfully',
      data: result.data || [],
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Error fetching reviews',
    });
  }
};

exports.getWhyUs = async (req, res) => {
  try {
    const result = await component.getWhyUs();
    if (!result.success) throw new Error(result.message);
    return res.status(200).json({
      success: true,
      message: 'Why us items fetched successfully',
      data: result.data || [],
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Error fetching why us items',
    });
  }
};

// Festive effects switch for the website:
// { mode: 'auto' | 'christmas' | 'newyear' | 'off', music: 'on' | 'off' }
exports.getFestive = async (req, res) => {
  const data = await require('../components/festive').getFestive().catch(() => ({ mode: 'auto', music: 'on' }));
  return res.status(200).json({ success: true, data });
};

exports.getFaq = async (req, res) => {
  try {
    const result = await component.getFaq();
    if (!result.success) throw new Error(result.message);
    return res.status(200).json({
      success: true,
      message: 'FAQ items fetched successfully',
      data: result.data || [],
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Error fetching FAQ items',
    });
  }
};

// Terms & policies of one trek (Terms & Policies tab on the trek page)
exports.getTripTerms = async (req, res) => {
  const tripId = Number(req.query.trip_id);
  if (!tripId) {
    return res.status(400).json({ success: false, message: 'trip_id is required' });
  }
  const result = await component.getTripTerms(tripId);
  if (!result.success) {
    return res.status(500).json({ success: false, message: 'Error fetching trek terms' });
  }
  return res.status(200).json({ success: true, data: result.data });
};

// Offers (public coupons) for a trek's booking pop-up
exports.getCoupons = async (req, res) => {
  const tripId = Number(req.query.trip_id);
  if (!tripId) return res.status(400).json({ success: false, message: 'trip_id is required' });
  try {
    const data = await couponComponent.couponsForTrip(tripId);
    return res.status(200).json({ success: true, message: 'Coupons fetched successfully', data });
  } catch (error) {
    console.error('Coupons error:', error?.message || error);
    return res.status(500).json({ success: false, message: 'Error fetching coupons' });
  }
};

// "Apply" on the booking pop-up: { code, trip_id, with_transport, without_transport },
// or for a trek with price options { code, trip_id, options: [{ id, people }] }
exports.checkCoupon = async (req, res) => {
  const { code, trip_id: tripId, with_transport: withTransport, without_transport: withoutTransport, options } = req.body || {};
  if (!String(code || '').trim()) return res.status(400).json({ success: false, message: 'Enter a coupon code' });
  try {
    const data = await couponComponent.checkCoupon({ code, tripId: Number(tripId), tickets: { withTransport, withoutTransport, options } });
    return res.status(200).json({ success: true, message: 'Coupon applied', data });
  } catch (error) {
    if (error.status === 400) return res.status(400).json({ success: false, message: error.message });
    console.error('Coupon check error:', error?.message || error);
    return res.status(500).json({ success: false, message: 'The coupon could not be checked. Please try again.' });
  }
};

// Booking dates of a trek (Trip Coordination), each open or sold out
exports.getTrekDates = async (req, res) => {
  const tripId = Number(req.query.trip_id);

  if (!tripId) {
    return res.status(400).json({
      success: false,
      message: 'trip_id is required',
    });
  }

  const result = await component.getTrekDates(tripId);
  if (!result.success) {
    return res.status(500).json({
      success: false,
      message: result.message,
    });
  }
  return res.status(200).json({
    success: true,
    message: result.message,
    data: result.data,
  });
};

exports.getPickupPoints = async (req, res) => {
  const tripId = Number(req.query.trip_id);

  if (!tripId) {
    return res.status(400).json({
      success: false,
      message: 'trip_id is required',
    });
  }

  try {
    const result = await component.getPickupPoints(tripId);
    if (!result.success) throw new Error(result.message);
    return res.status(200).json({
      success: true,
      message: 'Pickup points fetched successfully',
      data: result.data || [],
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Error fetching pickup points',
    });
  }
};

exports.createTripInterest = async (req, res) => {
  const { trip_id, type = 'interested', source = 'website' } = req.body || {};

  try {
    const result = await component.createTripInterest({ trip_id, type, source });

    if (!result.success) {
      return res.status(500).json({
        success: false,
        message: result.message || 'Error saving trip interest',
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Trip interest saved successfully',
      data: result.data,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Error saving trip interest',
    });
  }
};

exports.downloadBroucher = async (req, res) => {
  const { trip_id, name, phone, email, city, traffic_source, traffic_campaign } = req.body;
  try {
    const result = await brochureComponent.getBrochure({
      trip_id,
      name,
      phone,
      email,
      city,
      traffic_source,
      traffic_campaign,
    });

    if (!result.success) {
      return res.status(result.statusCode).json({
        success: false,
        message: result.message,
      });
    }

    const brochure = result.data;

    let fileName = String(brochure.fileName || 'brochure').trim();
    if (!/\.pdf$/i.test(fileName)) {
      fileName += '.pdf';
    }

    // filename* keeps spaces and non-ASCII characters intact;
    // filename is the ASCII-only fallback for older browsers.
    const asciiFileName = fileName.replace(/[^\x20-\x7E]|["\\]/g, '_');

    const headers = {
      'Content-Type': brochure.mimeType || 'application/pdf',
      'Content-Disposition':
        `attachment; filename="${asciiFileName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    };

    // PDF from Hostinger over FTP: streamed to the visitor (the only place brochures are kept)
    const { file } = brochure;
    res.set(headers);
    if (file.size) res.setHeader('Content-Length', file.size);
    file.stream.on('error', (error) => {
      console.error('Brochure FTP download failed:', error?.message || error);
      if (!res.headersSent) res.status(502).json({ success: false, message: 'The brochure could not be loaded. Please try again.' });
      else res.destroy();
    });
    return file.stream.pipe(res);

  } catch (error) {
    console.error('getBrochure error:', error);

    return res.status(500).json({
      success: false,
      message: 'Error fetching brochure',
    });
  }
};

exports.createPhonePePayment = async (req, res) => {
  try {
    const {
      amount,
      customerName,
      customerEmail,
      customerMobile,
      customerPhone,
      trekName,
      trekDate,
      pickupLocation,
      transportation,
      transportationAmount,
      withoutTransportTickets,
      withoutTransportPrice,
      withoutTransportAmount,
      withTransportTickets,
      withTransportPrice,
      withTransportAmount,
      // subtotal / gst / totals from the browser are not used: worked out below
      paymentType,
      trekId,
      tripStartDate,
      tripEndDate,
      tripDays,
      isCustomTrip,
      user_id,
      preferred_payment_method,
      couponCode,
      // Trek with price options: [{ id, people }]
      ticketOptions,
      // Where the visitor came from (Instagram ad, Google, ...)
      traffic_source,
      traffic_campaign,
    } = req.body;

    // Validate payment amount
    if (!amount || Number(amount) <= 0) {
      return res.status(400).json({
        success: false,
        message: 'A valid payment amount is required',
      });
    }

    // The price, worked out here from the trek's prices and the coupon.
    // The amount from the browser must match it (within ₹1 for rounding).
    let quote;
    try {
      quote = await couponComponent.quoteBooking({
        tripId: Number(trekId),
        tickets: { withTransport: withTransportTickets, withoutTransport: withoutTransportTickets, options: ticketOptions },
        couponCode,
        paymentType,
      });
    } catch (error) {
      if (error.status === 400) return res.status(409).json({ success: false, message: error.message });
      throw error;
    }
    if (Math.abs(quote.payableNow - Number(amount)) > 1) {
      return res.status(409).json({
        success: false,
        message: 'The price of this booking has changed. Please close the booking window and book again.',
      });
    }

    // Customised dates are switched off for now (hidden on the booking pop-up)
    if (isCustomTrip && !CUSTOM_DATES_ENABLED) {
      return res.status(409).json({
        success: false,
        message: 'Customised dates are not available right now. Please choose one of the listed dates.',
      });
    }

    // A public date must still be open with enough seats (the page may be old).
    // Customised trips choose their own dates, so they are not checked.
    if (!isCustomTrip) {
      const problem = await component.trekDateProblem(Number(trekId), String(tripStartDate || ''), Math.max(1, quote.people));
      if (problem) {
        return res.status(409).json({
          success: false,
          message: problem,
        });
      }
    }

    // Create PhonePe payment (the amount worked out here)
    const result = await phonepeComponent.createPayment({
      amount: quote.payableNow,

      // Lets PhonePe return the customer to localhost or the live site
      frontendOrigin: getRequestOrigin(req),

      bookingDetails: {
        customerName,
        customerEmail,

        // Save customer mobile number
        customerPhone: customerPhone || customerMobile || '',

        trekName,
        trekDate,
        pickupLocation,

        transportation,
        transportationAmount,

        // Ticket counts as worked out here (price options counted as with /
        // without transport: an option with a city includes transport)
        withoutTransportTickets: quote.withoutTransport,
        withoutTransportPrice,
        withoutTransportAmount,

        withTransportTickets: quote.withTransport,
        withTransportPrice,
        withTransportAmount,

        // Price options booked: [{ id, label, price, people, with_transport }]
        ticketOptions: quote.lines,

        // Amounts as worked out here (coupon included)
        subtotal: quote.subtotal,
        gst: quote.gst,
        totalAmount: quote.payableNow,

        paymentType: quote.isAdvance ? 'advance' : 'full',
        tripTotal: quote.total,
        balanceDue: quote.balanceDue,

        // Coupon: saved on the booking when the payment succeeds
        couponId: quote.coupon?.id || null,
        couponCode: quote.coupon?.code || null,
        discount: quote.discount,

        trekId,
        tripStartDate,
        tripEndDate,
        tripDays,
        isCustomTrip,

        user_id,
        preferred_payment_method,

        // Saved on the booking: "Came from" in the admin
        trafficSource: cleanTrafficSource(traffic_source).source,
        trafficCampaign: cleanTrafficSource(null, traffic_campaign).campaign,
      },
    });

    // Return successful payment response
    return res.status(200).json({
      success: true,
      message: 'PhonePe payment created successfully',
      data: result,
    });

  } catch (error) {
    // Log complete PhonePe error in backend
    console.error(
      '========== PHONEPE CREATE PAYMENT ERROR =========='
    );

    console.error('Message:', error?.message);
    console.error('Code:', error?.code);
    console.error('Status:', error?.status);
    console.error('HTTP Status:', error?.httpStatusCode);
    console.error('Tracking ID:', error?.trackingId);
    console.error('Response:', error?.response?.data);
    console.error('Full Error:', error);
    console.error('Stack:', error?.stack);

    console.error(
      '=================================================='
    );

    // PhonePe client not found
    if (
      error?.code === 'OIM007' ||
      error?.httpStatusCode === 404
    ) {
      return res.status(502).json({
        success: false,
        message:
          'PhonePe could not find the configured client. Verify the PhonePe Client ID and environment.',
      });
    }

    // PhonePe authentication failure
    if (
      error?.httpStatusCode === 401 ||
      error?.code === '401'
    ) {
      return res.status(502).json({
        success: false,
        message:
          'PhonePe rejected the configured credentials. Verify the Client ID, Client Secret, Client Version, and environment.',
      });
    }

    // Other payment errors. Our own checks (amount, date full...)
    // are safe to show; database / network errors are not.
    const internal = Boolean(error?.sqlMessage || /^(ER_|E[A-Z]{3,})/.test(String(error?.code || '')));
    return res.status(500).json({
      success: false,
      message:
        (!internal && error?.message) ||
        'Unable to create PhonePe payment. Please try again.',
    });
  }
};

exports.checkPhonePePaymentStatus = async (req, res) => {
  try {
    const { merchantOrderId } = req.params;
    const result = await phonepeComponent.checkPaymentStatus(merchantOrderId);
    // Only the status: this URL is public, so never return the
    // customer's details or PhonePe's raw response here.
    return res.status(200).json({
      success: true,
      data: { merchantOrderId: result.merchantOrderId, status: result.status },
    });
  } catch (error) {
    console.error('PhonePe Status Error:', error);
    return res.status(500).json({ success: false, message: 'Unable to check PhonePe payment' });
  }
};

exports.phonePeWebhook = async (req, res) => {
  try {
    const authorization = req.headers.authorization || '';
    const rawBody = req.rawBody || '';
    const result = await phonepeComponent.processWebhook({ authorization, rawBody });
    return res.status(200).json({ success: true, message: 'Webhook processed successfully', data: result });
  } catch (error) {
    console.error('PhonePe Webhook Error:', error);
    return res.status(401).json({ success: false, message: 'Invalid PhonePe webhook' });
  }
};

exports.paymentSuccess = async (req, res) => {
  try {
    const { merchantOrderId } = req.body;

    if (!merchantOrderId) {
      return res.status(400).json({
        success: false,
        message: 'merchantOrderId is required',
      });
    }

    // 1. Get the transaction from MySQL
    const transaction =
      await paymentDbOps.getTransactionByOrderId(
        merchantOrderId
      );

    if (!transaction) {
      return res.status(404).json({
        success: false,
        message: 'Payment transaction not found',
      });
    }

    // 2. Get saved booking details
    let bookingDetails =
      transaction.booking_details ||
      transaction.bookingDetails ||
      {};

    if (typeof bookingDetails === 'string') {
      try {
        bookingDetails = JSON.parse(bookingDetails);
      } catch (error) {
        console.error(
          'Error parsing booking details:',
          error
        );

        bookingDetails = {};
      }
    }

    bookingDetails = bookingDetails || {};

    // 3. Verify payment directly with PhonePe
    const paymentResponse =
      await phonepeComponent.checkPaymentStatus(
        merchantOrderId
      );

    if (paymentResponse.status !== 'SUCCESS') {
      return res.status(400).json({
        success: false,
        message: 'Payment is not successful',
        paymentStatus: paymentResponse.status,
      });
    }

    const phonepeData =
      paymentResponse.phonepeResponse || {};

    // 4. Get customer details
    const customerName =
      bookingDetails.customerName ||
      bookingDetails.name ||
      '';

    const customerEmail =
      bookingDetails.customerEmail ||
      bookingDetails.email ||
      '';

const customerPhone =
  bookingDetails.customerMobile ||
  bookingDetails.customerPhone ||
  bookingDetails.mobileNumber ||
  bookingDetails.mobile ||
  bookingDetails.phoneNumber ||
  bookingDetails.phone ||
  '';

    // 5. Get selected trek details
    const trekName =
      bookingDetails.trekName ||
      bookingDetails.tripName ||
      '';

    const trekDate =
      bookingDetails.trekDate ||
      bookingDetails.selectedTrekDate ||
      bookingDetails.selectedDate ||
      bookingDetails.bookingDate ||
      '';

    const pickupLocation =
      bookingDetails.pickupLocation ||
      bookingDetails.selectedPickupLocation ||
      bookingDetails.boardingPoint ||
      '';

    // 6. Get ticket quantities
    const withoutTransportTickets = Number(
      bookingDetails.withoutTransportTickets || 0
    );

    const withTransportTickets = Number(
      bookingDetails.withTransportTickets || 0
    );

    const tickets =
      withoutTransportTickets + withTransportTickets;

    // 7. Get stored prices and amounts
    const subtotal = Number(
      bookingDetails.subtotal || 0
    );

    const gst = Number(
      bookingDetails.gst || 0
    );

    const transportationAmount = Number(
      bookingDetails.transportationAmount || 0
    );

    let withoutTransportPrice = Number(
      bookingDetails.withoutTransportPrice || 0
    );

    let withTransportPrice = Number(
      bookingDetails.withTransportPrice || 0
    );

    let withoutTransportAmount = Number(
      bookingDetails.withoutTransportAmount || 0
    );

    let withTransportAmount = Number(
      bookingDetails.withTransportAmount || 0
    );

    // 8. Calculate missing ticket amounts
    //
    // The subtotal is assumed to include ticket charges
    // and transportation charges.
    //
    // Remove transportation from subtotal to get the
    // base ticket subtotal.
    const ticketSubtotal = Math.max(
      0,
      subtotal - transportationAmount
    );

    const totalTicketQuantity =
      withoutTransportTickets + withTransportTickets;

    // If both row amounts are missing, distribute the
    // base ticket subtotal based on ticket quantities.
    if (
      withoutTransportAmount <= 0 &&
      withTransportAmount <= 0
    ) {
      if (totalTicketQuantity > 0) {
        if (
          withoutTransportTickets > 0 &&
          withTransportTickets > 0
        ) {
          withoutTransportAmount =
            (ticketSubtotal *
              withoutTransportTickets) /
            totalTicketQuantity;

          withTransportAmount =
            (ticketSubtotal *
              withTransportTickets) /
            totalTicketQuantity;

          // Add transportation to the with-transport row.
          withTransportAmount += transportationAmount;
        } else if (withoutTransportTickets > 0) {
          withoutTransportAmount = ticketSubtotal;
        } else if (withTransportTickets > 0) {
          withTransportAmount =
            ticketSubtotal + transportationAmount;
        }
      }
    } else {
      // If one row amount is already stored, preserve it
      // and calculate the missing row from the remainder.
      if (
        withoutTransportTickets > 0 &&
        withoutTransportAmount <= 0
      ) {
        withoutTransportAmount = Math.max(
          0,
          subtotal -
            transportationAmount -
            Math.max(
              0,
              withTransportAmount - transportationAmount
            )
        );
      }

      if (
        withTransportTickets > 0 &&
        withTransportAmount <= 0
      ) {
        withTransportAmount = Math.max(
          0,
          subtotal - withoutTransportAmount
        );
      }
    }

    // 9. Calculate per-ticket prices if missing
    if (
      withoutTransportTickets > 0 &&
      withoutTransportPrice <= 0
    ) {
      withoutTransportPrice =
        withoutTransportAmount /
        withoutTransportTickets;
    }

    if (
      withTransportTickets > 0 &&
      withTransportPrice <= 0
    ) {
      withTransportPrice =
        withTransportAmount /
        withTransportTickets;
    }

    // 10. Determine transportation selection
    const transportation =
      bookingDetails.transportation ||
      (withTransportTickets > 0
        ? 'With Transportation'
        : 'Without Transportation');

    // 11. Get actual payment amount from transaction.
    // MySQL transaction amount is stored in paise.
    const paidAmount =
      Number(transaction.amount || 0) / 100;

    // 12. Generate receipt number
    const receiptNumber =
      `FGW-${Date.now()}-${crypto
        .randomBytes(3)
        .toString('hex')
        .toUpperCase()}`;

    // 13. Build final receipt data
    const receiptData = {
      receiptNumber,
      merchantOrderId,

      companyName: 'The Fitness Gone Wild',
      companyAddress: 'Rajajinagar, Bengaluru',
      companyEmail: 'gonewildfitness@gmail.com',
      companyPhone: '+91 87623 50551',

      customerName,
      customerEmail,
      customerPhone,

      trekName,
      trekDate,
      pickupLocation,

      tickets,
      transportation,

      transportationAmount:
        subtotal.toFixed(2),

      withoutTransportTickets,
      withoutTransportPrice:
        withoutTransportPrice.toFixed(2),
      withoutTransportAmount:
        withoutTransportAmount.toFixed(2),

      withTransportTickets,
      withTransportPrice:
        withTransportPrice.toFixed(2),
      withTransportAmount:
        withTransportAmount.toFixed(2),

      // One receipt row per price option booked, or the default two rows
      ticketLines: Array.isArray(bookingDetails.ticketOptions) && bookingDetails.ticketOptions.length
        ? bookingDetails.ticketOptions.map((line) => ({
          label: line.label,
          quantity: line.people,
          price: Number(line.price).toFixed(2),
          amount: (Number(line.price) * Number(line.people)).toFixed(2),
        }))
        : [
          { label: 'Without Transportation', quantity: withoutTransportTickets, price: withoutTransportPrice.toFixed(2), amount: withoutTransportAmount.toFixed(2) },
          { label: 'With Transportation', quantity: withTransportTickets, price: withTransportPrice.toFixed(2), amount: withTransportAmount.toFixed(2) },
        ],

      subtotal: subtotal.toFixed(2),
      // Coupon applied on the booking pop-up (taken off after GST)
      couponCode: bookingDetails.couponCode || '',
      discount: Number(bookingDetails.discount) || 0,
      gst: gst.toFixed(2),
      totalAmount: paidAmount.toFixed(2),

      paymentTypeLabel:
        bookingDetails.paymentType === 'advance'
          ? 'Advance (slot reserved)'
          : 'Full payment',
      tripTotal: (
        Number(bookingDetails.tripTotal) || subtotal + gst
      ).toFixed(2),
      balanceDue: Math.max(
        0,
        (Number(bookingDetails.tripTotal) || subtotal + gst) - paidAmount
      ).toFixed(2),

      paymentStatus: 'SUCCESS',

      paymentMethod:
        phonepeData.paymentInstrument?.type ||
        'PhonePe',

      paymentDate: new Date().toLocaleString(
        'en-IN',
        {
          timeZone: 'Asia/Kolkata',
        }
      ),
    };

    // 14. Render receipt HTML
    const receiptHtml =
      await generatePaymentReceiptHtml(receiptData);

    // 15. Return receipt to frontend so it can be shown in the browser
    return res.status(200).json({
      success: true,
      message: 'Payment successful',
      receiptNumber,
      merchantOrderId,
      receiptHtml,
    });
  } catch (error) {
    console.error(
      'Payment success error:',
      error
    );

    return res.status(500).json({
      success: false,
      message: 'Unable to process payment receipt',
    });
  }
};
