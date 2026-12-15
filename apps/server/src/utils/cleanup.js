// Daily clean-up of stored request data that is only needed for a few days.
//
//   phonepe_webhook_logs  every PhonePe payment notice in full (with its
//                         Authorization header): kept KEEP_DAYS days, enough
//                         to look into a payment problem, then deleted.
//
// Kept on purpose: phonepe_transactions (payments, booking details, the
// admin's Online tab) and activity_log (who changed what in the admin).
// Render's own logs are deleted by Render (about 7 days).
const { executeQuery } = require('../db/connection');

const KEEP_DAYS = Math.max(1, Number(process.env.WEBHOOK_LOG_KEEP_DAYS || 5));
const DAY = 24 * 60 * 60 * 1000;

const queries = {
  // the table's time column (databases differ: created_at / received_at / processed_at)
  columns: `SELECT column_name AS c FROM information_schema.columns
            WHERE table_schema = DATABASE() AND table_name = 'phonepe_webhook_logs'`,
};

async function cleanWebhookLogs() {
  const cols = (await executeQuery(queries.columns)).map((r) => String(r.c || r.COLUMN_NAME || '').toLowerCase());
  if (!cols.length) return; // no such table here
  const column = ['created_at', 'received_at', 'processed_at'].find((c) => cols.includes(c));
  if (!column) {
    console.warn('Clean-up: phonepe_webhook_logs has no time column, nothing deleted');
    return;
  }
  const result = await executeQuery(
    `DELETE FROM phonepe_webhook_logs WHERE ${column} < NOW() - INTERVAL ? DAY`,
    [KEEP_DAYS]
  );
  if (result?.affectedRows) {
    console.log(`Clean-up: ${result.affectedRows} PhonePe notices older than ${KEEP_DAYS} days deleted`);
  }
}

async function runCleanup() {
  await cleanWebhookLogs().catch((error) => console.error('Clean-up (PhonePe notices) failed:', error?.message || error));
}

// A minute after start (the server is busy starting), then once a day
function startCleanup() {
  setTimeout(runCleanup, 60 * 1000).unref();
  setInterval(runCleanup, DAY).unref();
}

module.exports = { startCleanup, runCleanup, KEEP_DAYS };
