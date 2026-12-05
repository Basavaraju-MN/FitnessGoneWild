// New columns of trips, added by the server itself once per start
// (same as sql/trip_columns.sql, which can also be run by hand):
//   featured_in_category  a featured trip is also listed in its category on
//                         the website (1), or only in Featured trips (0)
//   search_names          other names people search for the trip, e.g.
//                         "Netravathi, Nethravathi" (shown on its page, for Google)
//   advance_per_ticket    "Reserve your slot" amount per ticket (+GST);
//                         empty = the usual ₹1,500, 0 = no reserving
//   bookings.party_lead_id  combined bookings travelling together (party.js)
// People columns of bookings were TINYINT (127 at most); custom packages can
// have more, so they are widened to SMALLINT (up to 32,767)
const { executeQuery } = require('../../db/connection');

const COLUMNS = [ // [table, column, how to add it]
  ['trips', 'featured_in_category', 'ALTER TABLE trips ADD COLUMN featured_in_category TINYINT(1) NOT NULL DEFAULT 0 AFTER is_featured'],
  ['trips', 'search_names', 'ALTER TABLE trips ADD COLUMN search_names VARCHAR(200) NULL AFTER name'],
  ['trips', 'advance_per_ticket', 'ALTER TABLE trips ADD COLUMN advance_per_ticket DECIMAL(10,2) NULL AFTER price_note'],
  // Combined bookings: the party's lead booking (booking/party.js)
  ['bookings', 'party_lead_id', 'ALTER TABLE bookings ADD COLUMN party_lead_id INT NULL, ADD KEY idx_bookings_party (party_lead_id)'],
];

const WIDEN = [ // [table, column, how to widen it]
  ['bookings', 'people', 'ALTER TABLE bookings MODIFY COLUMN people SMALLINT NOT NULL DEFAULT 1'],
  ['bookings', 'with_transport_people', 'ALTER TABLE bookings MODIFY COLUMN with_transport_people SMALLINT NOT NULL DEFAULT 0'],
  ['bookings', 'without_transport_people', 'ALTER TABLE bookings MODIFY COLUMN without_transport_people SMALLINT NOT NULL DEFAULT 0'],
  ['booking_ticket_options', 'people', 'ALTER TABLE booking_ticket_options MODIFY COLUMN people SMALLINT NOT NULL DEFAULT 0'],
];

const columnType = `
  SELECT DATA_TYPE AS type FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`;

const hasColumn = `
  SELECT 1 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`;

let ready = null;
function ensureSchema() {
  if (!ready) {
    ready = (async () => {
      for (const [table, column, add] of COLUMNS) {
        if (!(await executeQuery(hasColumn, [table, column])).length) await executeQuery(add);
      }
      for (const [table, column, widen] of WIDEN) {
        const [col] = await executeQuery(columnType, [table, column]);
        if (col && String(col.type).toLowerCase() === 'tinyint') await executeQuery(widen);
      }
    })().catch((error) => {
      ready = null; // try again next time
      throw error;
    });
  }
  return ready;
}

module.exports = { ensureSchema };
