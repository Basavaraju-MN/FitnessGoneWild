// Small in-memory rate limiter (one Node process serves the site and admin).
// Counts requests per client IP in a fixed time window; over the limit the
// request gets 429 and a Retry-After header. Needs app.set('trust proxy', 1)
// so req.ip is the visitor's address and not the load balancer's.

function rateLimit({ windowMs, max, name, message }) {
  const hits = new Map(); // ip -> { count, resetAt }

  // Drop expired entries so the map does not grow forever.
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits) {
      if (entry.resetAt <= now) hits.delete(key);
    }
  }, Math.max(windowMs, 60 * 1000));
  sweep.unref();

  return (req, res, next) => {
    const now = Date.now();
    const key = req.ip || req.socket?.remoteAddress || 'unknown';
    let entry = hits.get(key);

    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }

    entry.count += 1;

    if (entry.count > max) {
      const retryAfter = Math.ceil((entry.resetAt - now) / 1000);
      res.set('Retry-After', String(retryAfter));
      if (entry.count === max + 1) {
        console.warn(`Rate limit hit: ${name} from ${key}`);
      }
      return res.status(429).json({
        success: false,
        message: message || 'Too many requests. Please wait a moment and try again.',
      });
    }

    return next();
  };
}

const MINUTE = 60 * 1000;

module.exports = {
  rateLimit,
  // Coupon codes: stop guessing codes one after another.
  couponLimiter: rateLimit({ name: 'coupon-check', windowMs: 10 * MINUTE, max: 15 }),
  // Lead forms that write a row and email the team.
  leadFormLimiter: rateLimit({ name: 'lead-form', windowMs: 10 * MINUTE, max: 10 }),
  // Starting a PhonePe payment.
  createPaymentLimiter: rateLimit({ name: 'create-payment', windowMs: 10 * MINUTE, max: 10 }),
  // The payment result page polls this while PhonePe confirms.
  paymentStatusLimiter: rateLimit({ name: 'payment-status', windowMs: MINUTE, max: 60 }),
  receiptLimiter: rateLimit({ name: 'payment-success', windowMs: 10 * MINUTE, max: 20 }),
  // Admin sign-in: brute-force protection.
  adminLoginLimiter: rateLimit({
    name: 'admin-login',
    windowMs: 15 * MINUTE,
    max: 10,
    message: 'Too many sign-in attempts. Please wait 15 minutes and try again.',
  }),
};
