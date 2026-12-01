// New columns of trips, added by the server itself once per start
// (same as sql/trip_columns.sql, which can also be run by hand):
//   featured_in_category  a featured trip is also listed in its category on
//                         the website (1), or only in Featured trips (0)
//   search_names          other names people search for the trip, e.g.
//                         "Netravathi, Nethravathi" (shown on its page, for Google)
//   advance_per_ticket    "Reserve your slot" amount per ticket (+GST);
//                         empty = the usual ₹1,500, 0 = no reserving
const { executeQuery } = require('../../db/connection');

const COLUMNS = [
  ['featured_in_category', 'ALTER TABLE trips ADD COLUMN featured_in_category TINYINT(1) NOT NULL DEFAULT 0 AFTER is_featured'],
  ['search_names', 'ALTER TABLE trips ADD COLUMN search_names VARCHAR(200) NULL AFTER name'],
  ['advance_per_ticket', 'ALTER TABLE trips ADD COLUMN advance_per_ticket DECIMAL(10,2) NULL AFTER price_note'],
];

const hasColumn = `
  SELECT 1 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'trips' AND COLUMN_NAME = ?`;

let ready = null;
function ensureSchema() {
  if (!ready) {
    ready = (async () => {
      for (const [column, add] of COLUMNS) {
        if (!(await executeQuery(hasColumn, [column])).length) await executeQuery(add);
      }
    })().catch((error) => {
      ready = null; // try again next time
      throw error;
    });
  }
  return ready;
}

module.exports = { ensureSchema };
