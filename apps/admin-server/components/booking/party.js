// Combined bookings ("party"): two or more bookings on the same trip date
// that travel together, e.g. customer A booked 3 people and customer B 2 →
// one party of 5. Each booking keeps its own payments, invoice and balance;
// they are only shown together (Trip Coordination, Excel, guide portal).
//
// bookings.party_lead_id = the party's lead booking (the first one); the lead
// itself has none. A party is always one level: lead + members.
const { executeQuery } = require('../../db/connection');
const { HttpError, logActivity } = require('../../utils/http');
const tripSchema = require('../package/tripSchema');

const badRequest = (message) => new HttpError(400, message);
const notFound = (message) => new HttpError(404, message);

const SQL = {
  booking: `
    SELECT b.id, b.booking_ref, b.departure_id, b.status, b.people, b.party_lead_id, c.name AS customer_name
    FROM bookings b JOIN customers c ON c.id = b.customer_id WHERE b.id = ?`,
  // Every booking of the parties these bookings are in
  parties: `
    SELECT b.id, b.booking_ref, b.status, b.people, b.balance_amount, b.party_lead_id, c.name AS customer_name, c.phone AS customer_phone
    FROM bookings b JOIN customers c ON c.id = b.customer_id
    WHERE b.party_lead_id IN (?) OR b.id IN (?)
       OR b.id IN (SELECT x.party_lead_id FROM bookings x WHERE x.id IN (?) AND x.party_lead_id IS NOT NULL)
       OR b.party_lead_id IN (SELECT x.party_lead_id FROM bookings x WHERE x.id IN (?) AND x.party_lead_id IS NOT NULL)
    ORDER BY b.id`,
  // Bookings of the same trip date that can join (not in this party already)
  candidates: `
    SELECT b.id, b.booking_ref, b.people, b.party_lead_id, c.name AS customer_name, c.phone AS customer_phone
    FROM bookings b JOIN customers c ON c.id = b.customer_id
    WHERE b.departure_id = ? AND b.status NOT IN ('cancelled', 'transferred')
      AND b.id <> ? AND COALESCE(b.party_lead_id, b.id) <> ?
    ORDER BY c.name`,
  members: 'SELECT id FROM bookings WHERE party_lead_id = ? ORDER BY id',
  join: 'UPDATE bookings SET party_lead_id = ? WHERE id = ? OR party_lead_id = ?',
  setLead: 'UPDATE bookings SET party_lead_id = ? WHERE id = ?',
  moveMembers: 'UPDATE bookings SET party_lead_id = ? WHERE party_lead_id = ?',
};

const rootOf = (b) => Number(b.party_lead_id || b.id);
const isLive = (b) => !['cancelled', 'transferred'].includes(b.status);

/**
 * booking id -> its party, for the bookings that are in one:
 * { lead_id, lead_ref, lead_name, people, bookings: [{ id, booking_ref, customer_name, people, … }] }
 * people = everyone on the party's live bookings.
 */
async function partiesOf(bookingIds) {
  const ids = [...new Set((bookingIds || []).map(Number).filter(Boolean))];
  const map = new Map();
  if (!ids.length) return map;
  await tripSchema.ensureSchema();
  const rows = await executeQuery(SQL.parties, [ids, ids, ids, ids]);

  const byRoot = new Map();
  for (const b of rows) {
    const root = rootOf(b);
    if (!byRoot.has(root)) byRoot.set(root, []);
    byRoot.get(root).push(b);
  }
  for (const [root, list] of byRoot) {
    if (list.length < 2) continue; // alone: not a party
    const lead = list.find((b) => Number(b.id) === root) || list[0];
    const party = {
      lead_id: root,
      lead_ref: lead.booking_ref,
      lead_name: lead.customer_name,
      people: list.filter(isLive).reduce((s, b) => s + Number(b.people || 0), 0),
      bookings: [lead, ...list.filter((b) => b !== lead)].map((b) => ({
        id: b.id,
        booking_ref: b.booking_ref,
        customer_name: b.customer_name,
        customer_phone: b.customer_phone,
        people: Number(b.people),
        status: b.status,
        balance_amount: Number(b.balance_amount),
        is_lead: Number(b.id) === root,
      })),
    };
    for (const b of list) map.set(Number(b.id), party);
  }
  return map;
}

// Adds `party` (or null) to each booking / customer row of a list
async function withParties(rows) {
  const parties = await partiesOf(rows.map((r) => r.id)).catch(() => new Map());
  return rows.map((r) => ({ ...r, party: parties.get(Number(r.id)) || null }));
}

async function partyOf(bookingId) {
  return (await partiesOf([bookingId]).catch(() => new Map())).get(Number(bookingId)) || null;
}

async function loadBooking(id) {
  await tripSchema.ensureSchema();
  const [b] = await executeQuery(SQL.booking, [Number(id)]);
  if (!b) throw notFound('Booking not found');
  return b;
}

// Bookings of the same trip date this booking can be combined with
async function candidates(bookingId) {
  const b = await loadBooking(bookingId);
  if (!b.departure_id) return [];
  return executeQuery(SQL.candidates, [b.departure_id, b.id, rootOf(b)]);
}

/**
 * Combine: booking `otherId` (and the party it is in) joins the party of
 * `bookingId`. The lead stays the lead of bookingId's party (or bookingId).
 */
async function combine(admin, bookingId, otherId) {
  const a = await loadBooking(bookingId);
  const b = await loadBooking(otherId);
  if (a.id === b.id) throw badRequest('Choose another booking');
  if (!isLive(a) || !isLive(b)) throw badRequest('Cancelled or transferred bookings cannot be combined');
  if (Number(a.departure_id) !== Number(b.departure_id)) {
    throw badRequest('Only bookings of the same trip date can be combined (change the date first)');
  }
  const leadId = rootOf(a);
  const otherRoot = rootOf(b);
  if (leadId === otherRoot) throw badRequest(`${b.booking_ref} is already in this party`);

  // The other booking's whole party moves under this lead
  await executeQuery(SQL.join, [leadId, otherRoot, otherRoot]);
  await executeQuery(SQL.setLead, [null, leadId]);

  await logActivity(admin, 'update', 'booking', a.id, `${b.booking_ref} (${b.customer_name}) combined with ${a.booking_ref} (${a.customer_name}) as one party`);
  return partyOf(a.id);
}

/**
 * Takes a booking out of its party. When the lead leaves, the next booking
 * becomes the lead. A party of one is no party (nothing to do then).
 * Also used when a booking changes date or is deleted (log = false).
 */
async function leave(admin, bookingId, { log = true } = {}) {
  const b = await loadBooking(bookingId);
  const root = rootOf(b);
  let changed = false;

  if (b.party_lead_id) {
    await executeQuery(SQL.setLead, [null, b.id]);
    changed = true;
  } else {
    const members = await executeQuery(SQL.members, [b.id]);
    if (members.length) {
      const next = members[0].id;
      await executeQuery(SQL.setLead, [null, next]);
      await executeQuery(SQL.moveMembers, [next, b.id]);
      changed = true;
    }
  }

  if (changed && log) {
    await logActivity(admin, 'update', 'booking', b.id, `${b.booking_ref} (${b.customer_name}) removed from its party`);
  }
  return { left: changed, previous_lead_id: root };
}

module.exports = { partiesOf, withParties, partyOf, candidates, combine, leave };
