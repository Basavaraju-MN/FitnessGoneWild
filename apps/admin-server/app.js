const express = require('express');
const cookieParser = require('cookie-parser');

const routes = require('./routes/routes');
const reviewManager = require('./components/review/reviewManager');
const refundManager = require('./components/refund/refundManager');
const { ensureSchema: prepareTrekLeads } = require('./components/trekLead/trekLeadSchema');
const { HttpError } = require('./utils/http');

/**
 * The whole admin API as one router, so it can run on its own
 * (server.js, local development) or inside the website server
 * (production: thefitnessgonewild.in/api/admin).
 */
function createAdminRouter() {
  const router = express.Router();

  // Photos and brochure PDFs are sent as base64 inside JSON
  router.use(express.json({ limit: '30mb' }));
  router.use(cookieParser());

  router.use(routes);

  // Keeps Google reviews in sync in the background (when connected)
  reviewManager.startAutoSync();
  // Checks pending PhonePe refunds until they complete or fail
  refundManager.startRefundChecks();
  // Trek Lead role and the trip ↔ lead table (once per start; retried on first use)
  prepareTrekLeads().catch((error) => console.error('Trek lead tables:', error?.message || error));
  // B2B vendor tables and the 'transferred' booking status
  require('./components/b2b/b2bManager').ensureSchema().catch((error) => console.error('B2B tables:', error?.message || error));
  // New trip columns: "Also show in its category", "Other names people search"
  require('./components/package/tripSchema').ensureSchema().catch((error) => console.error('Trip columns:', error?.message || error));
  // Settings row for the website's festive effects (Settings → Festive effects)
  require('../server/src/components/festive').ensureSetting().catch((error) => console.error('Festive setting:', error?.message || error));
  // Our GST number (GSTIN) on invoices: Settings → GST number
  require('../server/src/components/invoice/invoice').ensureGstNumber().catch((error) => console.error('GST number setting:', error?.message || error));
  // Guide commissions: referral columns and guide_payouts
  require('./components/commission/commissionManager').ensureSchema().catch((error) => console.error('Guide commissions tables:', error?.message || error));
  // Co-travellers of a booking (booking_travellers)
  require('./components/booking/travellers').ensureTable().catch((error) => console.error('Booking travellers table:', error?.message || error));

  router.use((req, res) => {
    res.status(404).json({ success: false, message: 'Admin API endpoint not found' });
  });

  // Errors thrown in handlers (HttpError carries its own status)
  router.use((error, req, res, next) => {
    const status = error.status || 500;

    if (status >= 500) {
      console.error('Admin API error:', error);
    }

    if (res.headersSent) return next(error);

    // Our own errors (HttpError, e.g. "PhonePe: …") say what went wrong;
    // anything unexpected (database, bugs) gets a general message
    res.status(status).json({
      success: false,
      message: error instanceof HttpError ? error.message : 'Something went wrong on the server',
    });
  });

  return router;
}

module.exports = { createAdminRouter };
