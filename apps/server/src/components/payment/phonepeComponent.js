const { randomUUID } = require('crypto');
const { StandardCheckoutPayRequest } = require('@phonepe-pg/pg-sdk-node');

const paymentDbOps = require('../../db/paymentDbops');
const bookingDbOps = require('../../db/bookingDbops');
const { phonePeClient } = require('../../config/config');

/**
 * Parse booking details returned from MySQL.
 * MySQL JSON columns may return an object or a JSON string.
 */
const parseBookingDetails = (transaction) => {
  let bookingDetails =
    transaction?.booking_details ||
    transaction?.bookingDetails ||
    {};

  if (typeof bookingDetails === 'string') {
    try {
      bookingDetails = JSON.parse(bookingDetails);
    } catch (error) {
      console.error('Failed to parse booking details:', error);
      bookingDetails = {};
    }
  }

  return bookingDetails &&
    typeof bookingDetails === 'object' &&
    !Array.isArray(bookingDetails)
    ? bookingDetails
    : {};
};

/**
 * Create the booking (bookings table) for a successful payment and
 * count its people on the departure. Never fails the payment flow:
 * a problem here is logged and retried on the next status check.
 */
const recordBooking = async (merchantOrderId, status) => {
  if (status !== 'SUCCESS') return;

  try {
    const transaction =
      await paymentDbOps.getTransactionByOrderId(merchantOrderId);
    await bookingDbOps.recordBooking(transaction);
  } catch (error) {
    console.error(
      `Failed to create booking for ${merchantOrderId}:`,
      error?.message || error
    );
  }
};

/**
 * Convert PhonePe state to internal payment status.
 */
const getPaymentStatus = (state) => {
  switch (String(state || '').toUpperCase()) {
    case 'COMPLETED':
      return 'SUCCESS';

    case 'FAILED':
      return 'FAILED';

    default:
      return 'PROCESSING';
  }
};

/**
 * CREATE PAYMENT
 *
 * Saves the booking details in the transaction table
 * before redirecting the customer to PhonePe.
 */
const DEFAULT_FRONTEND_URL = 'https://thefitnessgonewild.in';

const LOCALHOST_ORIGIN_PATTERN =
  /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

function normalizeOrigin(value) {
  return String(value || '').trim().replace(/\/+$/, '');
}

// Only redirect to known sites so the payment return URL
// cannot be pointed at an arbitrary domain.
function resolveFrontendUrl(requestOrigin) {
  const configuredUrls = [
    process.env.FRONTEND_URL,
    process.env.CLIENT_URL,
  ]
    .filter(Boolean)
    .flatMap((value) => value.split(','))
    .map(normalizeOrigin)
    .filter(Boolean);

  const trustedOrigins = new Set([
    ...configuredUrls,
    'https://thefitnessgonewild.in',
    'https://www.thefitnessgonewild.in',
    'https://fitnessgonewild.onrender.com',
  ]);

  const origin = normalizeOrigin(requestOrigin);

  if (
    origin &&
    (trustedOrigins.has(origin) ||
      LOCALHOST_ORIGIN_PATTERN.test(origin))
  ) {
    return origin;
  }

  return configuredUrls[0] || DEFAULT_FRONTEND_URL;
}

exports.createPayment = async ({
  amount,
  bookingDetails,
  frontendOrigin,
}) => {
  if (
    amount === undefined ||
    amount === null ||
    amount === ''
  ) {
    throw new Error('Amount is required');
  }

  const numericAmount = Number(amount);

  if (
    !Number.isFinite(numericAmount) ||
    numericAmount <= 0
  ) {
    throw new Error('Invalid payment amount');
  }

  if (
    !bookingDetails ||
    typeof bookingDetails !== 'object' ||
    Array.isArray(bookingDetails)
  ) {
    throw new Error('Valid booking details are required');
  }

  const amountInPaise = Math.round(numericAmount * 100);

  const merchantOrderId = `FGW_${Date.now()}_${randomUUID()
    .replace(/-/g, '')
    .substring(0, 12)}`;

  // Send the customer back to the site they paid from
  // (localhost in development, the live domain in production).
  const frontendUrl = resolveFrontendUrl(frontendOrigin);

  const redirectUrl =
    `${frontendUrl}/payment-result?merchantOrderId=${
      encodeURIComponent(merchantOrderId)
    }`;

  // Save transaction and booking details in MySQL.
  await paymentDbOps.createTransaction(
    merchantOrderId,
    amountInPaise,
    'INR',
    redirectUrl,
    bookingDetails
  );

  // Create PhonePe checkout request.
  const request = StandardCheckoutPayRequest.builder()
    .merchantOrderId(merchantOrderId)
    .amount(amountInPaise)
    .redirectUrl(redirectUrl)
    .build();

  const response = await phonePeClient.pay(request);

  if (!response?.redirectUrl) {
    throw new Error(
      'PhonePe checkout URL was not generated'
    );
  }

  return {
    success: true,
    merchantOrderId,
    amount: amountInPaise,
    redirectUrl: response.redirectUrl,
    status: 'PROCESSING',
  };
};

/**
 * CHECK PAYMENT STATUS
 *
 * Gets the transaction and saved booking details from MySQL,
 * verifies payment status with PhonePe, and returns both.
 */
exports.checkPaymentStatus = async (merchantOrderId) => {
  if (!merchantOrderId) {
    throw new Error('merchantOrderId is required');
  }

  // 1. Get transaction from MySQL.
  const transaction =
    await paymentDbOps.getTransactionByOrderId(
      merchantOrderId
    );

  if (!transaction) {
    throw new Error('Payment transaction not found');
  }

  // 2. Read the booking details saved during createPayment.
  const bookingDetails =
    parseBookingDetails(transaction);

  // 3. Verify payment status directly with PhonePe.
  // PhonePe can fail briefly right after the customer is
  // redirected back, so fall back to the saved status
  // (which the webhook may already have updated) and let
  // the frontend poll again instead of returning an error.
  let response;

  try {
    response =
      await phonePeClient.getOrderStatus(
        merchantOrderId
      );
  } catch (error) {
    console.error(
      `PhonePe order status check failed for ${merchantOrderId}:`,
      error?.message || error?.code || error,
      error?.httpStatusCode || '',
      error?.data || ''
    );

    const savedStatus = String(
      transaction.status || 'PROCESSING'
    ).toUpperCase();

    return {
      merchantOrderId,
      status: savedStatus,
      phonepeState: null,
      phonepeResponse: null,
      bookingDetails,
    };
  }

  const state = response.state;
  let status = getPaymentStatus(state);
  let responseMessage = response.responseMessage;
  const alreadySuccess =
    String(transaction.status || '').toUpperCase() === 'SUCCESS';

  // 4. A payment only counts if PhonePe collected the exact
  // amount we asked for (both are in paise). Anything else is
  // refused and left for the team to check by hand.
  if (
    status === 'SUCCESS' &&
    !alreadySuccess &&
    Number(response.amount) !== Number(transaction.amount)
  ) {
    console.error(
      `PhonePe amount mismatch for ${merchantOrderId}: expected ${transaction.amount}, PhonePe reported ${response.amount}`
    );
    status = 'FAILED';
    responseMessage = `AMOUNT_MISMATCH: expected ${transaction.amount}, paid ${response.amount}`;
  }

  // 5. Do not downgrade an already successful transaction.
  if (alreadySuccess && status !== 'SUCCESS') {
    status = 'SUCCESS';
  }

  // 5. Update transaction status and PhonePe response details.
  await paymentDbOps.updateTransactionStatus({
    merchantOrderId,
    status,
    phonepeState: state,
    responseCode: response.responseCode,
    responseMessage,
    phonepeOrderId: response.orderId,
    transactionId: response.transactionId,
    providerReferenceId: response.providerReferenceId,
    paymentMethod: response.paymentInstrument?.type,
    paymentTimestamp: response.paymentTimestamp,
  });

  await recordBooking(merchantOrderId, status);

  // 6. Return saved booking details along with payment status.
  return {
    merchantOrderId,
    status,
    phonepeState: state,
    phonepeResponse: response,

    // These are the original booking details saved in MySQL.
    bookingDetails,
  };
};

/**
 * PROCESS PHONEPE WEBHOOK
 *
 * Validates PhonePe callback and updates the transaction.
 */
exports.processWebhook = async ({
  authorization,
  rawBody,
}) => {
  const username = process.env.PHONEPE_WEBHOOK_USERNAME;
  const password = process.env.PHONEPE_WEBHOOK_PASSWORD;

  // Without these the check below would compare against a hash
  // anyone can work out, so refuse every webhook instead.
  if (!username || !password) {
    console.error(
      'PhonePe webhook refused: PHONEPE_WEBHOOK_USERNAME / PHONEPE_WEBHOOK_PASSWORD are not set'
    );
    throw new Error('Invalid PhonePe webhook');
  }

  if (!authorization) {
    throw new Error(
      'PhonePe Authorization header missing'
    );
  }

  if (!rawBody) {
    throw new Error(
      'PhonePe webhook body missing'
    );
  }

  let callback;

  try {
    callback = phonePeClient.validateCallback(
      username,
      password,
      authorization,
      rawBody
    );
  } catch (error) {
    console.error(
      'PhonePe callback validation failed:',
      error?.message || error
    );

    throw new Error('Invalid PhonePe webhook');
  }

  const payload = callback.payload || {};

  // payload.orderId is PhonePe's own id; ours is merchantOrderId.
  const merchantOrderId =
    payload.merchantOrderId ||
    payload.originalMerchantOrderId ||
    payload.orderId;
  const state = payload.state;

  let requestBody = null;
  try {
    requestBody = JSON.parse(rawBody);
  } catch {
    // Keep the log row even if the body is not JSON.
  }

  const webhookId =
    await paymentDbOps.insertWebhookLog({
      merchantOrderId,
      eventType: callback.type || callback.event,
      // Never store the Authorization header: it is a fixed
      // credential that would let anyone call this webhook.
      authorization: null,
      requestBody,
      paymentStatus: state,
      signatureValid: true,
      processingStatus: 'RECEIVED',
    });

  try {
    // The webhook only tells us to look. The payment state and
    // amount always come from PhonePe's own order status API.
    const result =
      await exports.checkPaymentStatus(merchantOrderId);

    await paymentDbOps.updateWebhookLog(
      webhookId,
      'PROCESSED',
      null
    );

    return {
      success: true,
      merchantOrderId,
      status: result.status,
      state: result.phonepeState,
    };
  } catch (error) {
    await paymentDbOps.updateWebhookLog(
      webhookId,
      'FAILED',
      error.message
    );

    throw error;
  }
};