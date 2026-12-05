// Referral commissions: whoever brought a booking gets a commission on it —
// a trek lead / guide, or someone of the team (admin, sales, operations).
// The office picks "Referred by" in the Bookings list (one dropdown with the
// whole team), the commission comes from that person's usual rate (or is
// typed), a guide sees it in the guide portal (My Referrals), and the office
// pays now and then (Guide Commissions screen: pending bookings → one payout).
//
// A person is a key: 'g-7' = guide 7 (guides table), 'u-3' = team member 3
// (admin_users; trek lead logins are listed as their guide instead).
//
// Database (made by the server itself, once per start):
//   guides / admin_users .commission_type   'per_person' or 'percent' (of the trip amount without GST)
//   guides / admin_users .commission_value  the usual rate
//   bookings.referred_guide_id | referred_user_id   who brought it (one of the two)
//   bookings.guide_commission       the commission for this booking (₹)
//   bookings.commission_payout_id   the payout it was paid in (empty = pending)
//   guide_payouts (guide_id | user_id)  one payment (date, method, amount)
const { executeQuery } = require('../../db/connection');
const { HttpError, logActivity } = require('../../utils/http');

const badRequest = (message) => new HttpError(400, message);
const notFound = (message) => new HttpError(404, message);

// The two kinds of people (fixed table / column names, never from a request)
const KINDS = {
  g: { table: 'guides', name: 'name', extra: 'admin_user_id, NULL AS role', bookingCol: 'referred_guide_id', payoutCol: 'guide_id' },
  u: { table: 'admin_users', name: 'full_name', extra: 'NULL AS admin_user_id, role', bookingCol: 'referred_user_id', payoutCol: 'user_id' },
};
const keyOf = (kind, id) => `${kind}-${Number(id)}`;
function parseKey(value) {
  const m = /^([gu])-(\d+)$/.exec(String(value || '').trim());
  return m ? { kind: m[1], id: Number(m[2]) } : null;
}
const ROLE_LABEL = { admin: 'Admin', sales: 'Sales', operations: 'Operations', editor: 'Editor' };
const roleLabel = (p) => (p.kind === 'g' ? 'Trek lead' : ROLE_LABEL[p.role] || 'Team');

const COLUMNS = [ // [table, column, how to add it]
  ['guides', 'commission_type', 'ALTER TABLE guides ADD COLUMN commission_type VARCHAR(12) NULL'],
  ['guides', 'commission_value', 'ALTER TABLE guides ADD COLUMN commission_value DECIMAL(10,2) NULL'],
  ['admin_users', 'commission_type', 'ALTER TABLE admin_users ADD COLUMN commission_type VARCHAR(12) NULL'],
  ['admin_users', 'commission_value', 'ALTER TABLE admin_users ADD COLUMN commission_value DECIMAL(10,2) NULL'],
  ['bookings', 'referred_guide_id', 'ALTER TABLE bookings ADD COLUMN referred_guide_id INT NULL, ADD KEY idx_bookings_referred_guide (referred_guide_id)'],
  ['bookings', 'referred_user_id', 'ALTER TABLE bookings ADD COLUMN referred_user_id INT NULL, ADD KEY idx_bookings_referred_user (referred_user_id)'],
  ['bookings', 'guide_commission', 'ALTER TABLE bookings ADD COLUMN guide_commission DECIMAL(10,2) NULL'],
  ['bookings', 'commission_payout_id', 'ALTER TABLE bookings ADD COLUMN commission_payout_id INT NULL, ADD KEY idx_bookings_commission_payout (commission_payout_id)'],
];

const SQL = {
  hasColumn: `
    SELECT IS_NULLABLE AS nullable FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
  payouts: `
    CREATE TABLE IF NOT EXISTS guide_payouts (
      id INT NOT NULL AUTO_INCREMENT,
      guide_id INT NULL,
      user_id INT NULL,
      amount DECIMAL(10,2) NOT NULL,
      bookings_count INT NOT NULL DEFAULT 0,
      paid_on DATE NOT NULL,
      method VARCHAR(20) NOT NULL DEFAULT 'upi',
      reference VARCHAR(100) NULL,
      note VARCHAR(300) NULL,
      created_by INT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_guide_payouts_guide (guide_id),
      KEY idx_guide_payouts_user (user_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`,
  // Tables made by the first version (guides only)
  payoutUser: 'ALTER TABLE guide_payouts ADD COLUMN user_id INT NULL AFTER guide_id, ADD KEY idx_guide_payouts_user (user_id)',
  payoutGuideNullable: 'ALTER TABLE guide_payouts MODIFY COLUMN guide_id INT NULL',

  person: (k) => `SELECT id, ${KINDS[k].name} AS name, is_active, commission_type, commission_value, ${KINDS[k].extra} FROM ${KINDS[k].table} WHERE id = ?`,
  guideOfLogin: 'SELECT id, name, commission_type, commission_value FROM guides WHERE admin_user_id = ?',
  setRate: (k) => `UPDATE ${KINDS[k].table} SET commission_type = ?, commission_value = ? WHERE id = ?`,

  // Everyone who can be picked in "Referred by": guides + the team (not trek lead logins)
  referrers: `
    SELECT 'g' AS kind, id, name, NULL AS role, commission_type, commission_value FROM guides WHERE is_active = 1
    UNION ALL
    SELECT 'u' AS kind, id, full_name AS name, role, commission_type, commission_value FROM admin_users
    WHERE is_active = 1 AND role <> 'trek_lead'`,

  // Bookings with their referral (booking screens)
  bookingReferral: `
    SELECT b.id, b.booking_ref, b.people, b.amount, b.status, b.referred_guide_id, b.referred_user_id,
           b.guide_commission, b.commission_payout_id,
           g.name AS guide_name, u.full_name AS user_name, u.role AS user_role, p.paid_on AS commission_paid_on
    FROM bookings b
    LEFT JOIN guides g ON g.id = b.referred_guide_id
    LEFT JOIN admin_users u ON u.id = b.referred_user_id
    LEFT JOIN guide_payouts p ON p.id = b.commission_payout_id
    WHERE b.id IN (?)`,
  setReferral: 'UPDATE bookings SET referred_guide_id = ?, referred_user_id = ?, guide_commission = ? WHERE id = ?',

  // Each person with referrals, a rate, or still active: pending and paid
  summary: (k) => `
    SELECT x.id, x.${KINDS[k].name} AS name, x.is_active, x.commission_type, x.commission_value, ${k === 'u' ? 'x.role' : 'NULL AS role'},
           COALESCE(pend.bookings, 0) AS pending_bookings, COALESCE(pend.people, 0) AS pending_people,
           COALESCE(pend.amount, 0) AS pending_amount,
           COALESCE(paid.amount, 0) AS paid_amount, paid.last_paid_on,
           COALESCE(alls.bookings, 0) AS total_bookings
    FROM ${KINDS[k].table} x
    LEFT JOIN (SELECT ${KINDS[k].bookingCol} AS pid, COUNT(*) AS bookings, SUM(people) AS people, SUM(COALESCE(guide_commission, 0)) AS amount
               FROM bookings WHERE ${KINDS[k].bookingCol} IS NOT NULL AND commission_payout_id IS NULL AND status <> 'cancelled'
               GROUP BY ${KINDS[k].bookingCol}) pend ON pend.pid = x.id
    LEFT JOIN (SELECT ${KINDS[k].payoutCol} AS pid, SUM(amount) AS amount, MAX(paid_on) AS last_paid_on FROM guide_payouts
               WHERE ${KINDS[k].payoutCol} IS NOT NULL GROUP BY ${KINDS[k].payoutCol}) paid ON paid.pid = x.id
    LEFT JOIN (SELECT ${KINDS[k].bookingCol} AS pid, COUNT(*) AS bookings FROM bookings
               WHERE ${KINDS[k].bookingCol} IS NOT NULL AND status <> 'cancelled' GROUP BY ${KINDS[k].bookingCol}) alls ON alls.pid = x.id
    WHERE ${k === 'u' ? "x.role <> 'trek_lead' AND " : ''}(x.is_active = 1 OR pend.pid IS NOT NULL OR paid.pid IS NOT NULL)`,

  // The bookings a person brought (pending first, then paid)
  referred: (k) => `
    SELECT b.id, b.booking_ref, b.people, b.amount, b.amount_paid, b.balance_amount, b.status, b.payment_status,
           b.guide_commission, b.commission_payout_id, b.booked_at,
           c.name AS customer_name, c.phone AS customer_phone,
           t.name AS trip_name, d.start_date, d.end_date, p.paid_on AS commission_paid_on
    FROM bookings b
    JOIN customers c ON c.id = b.customer_id
    LEFT JOIN trips t ON t.id = b.trip_id
    LEFT JOIN departures d ON d.id = b.departure_id
    LEFT JOIN guide_payouts p ON p.id = b.commission_payout_id
    WHERE b.${KINDS[k].bookingCol} = ?
    ORDER BY b.commission_payout_id IS NOT NULL, d.start_date DESC, b.id DESC`,

  payoutsOf: (k) => `
    SELECT p.*, u.full_name AS created_by_name,
           (SELECT GROUP_CONCAT(b.booking_ref ORDER BY b.id SEPARATOR ', ') FROM bookings b WHERE b.commission_payout_id = p.id) AS booking_refs
    FROM guide_payouts p LEFT JOIN admin_users u ON u.id = p.created_by
    WHERE p.${KINDS[k].payoutCol} = ? ORDER BY p.paid_on DESC, p.id DESC`,

  pendingOf: (k) => `
    SELECT id, booking_ref, guide_commission, people FROM bookings
    WHERE ${KINDS[k].bookingCol} = ? AND commission_payout_id IS NULL AND status <> 'cancelled' AND id IN (?)`,
  addPayout: 'INSERT INTO guide_payouts (guide_id, user_id, amount, bookings_count, paid_on, method, reference, note, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  markPaid: 'UPDATE bookings SET commission_payout_id = ? WHERE id IN (?)',
  payout: 'SELECT * FROM guide_payouts WHERE id = ?',
  unmarkPaid: 'UPDATE bookings SET commission_payout_id = NULL WHERE commission_payout_id = ?',
  removePayout: 'DELETE FROM guide_payouts WHERE id = ?',
  gst: "SELECT setting_value AS v FROM settings WHERE setting_key = 'gst_percent'",
};

let ready = null;
function ensureSchema() {
  if (!ready) {
    ready = (async () => {
      for (const [table, column, add] of COLUMNS) {
        if (!(await executeQuery(SQL.hasColumn, [table, column])).length) await executeQuery(add);
      }
      await executeQuery(SQL.payouts);
      if (!(await executeQuery(SQL.hasColumn, ['guide_payouts', 'user_id'])).length) await executeQuery(SQL.payoutUser);
      const [guideCol] = await executeQuery(SQL.hasColumn, ['guide_payouts', 'guide_id']);
      if (guideCol && guideCol.nullable === 'NO') await executeQuery(SQL.payoutGuideNullable);
    })().catch((error) => {
      ready = null; // try again next time
      throw error;
    });
  }
  return ready;
}

const round2 = (n) => Math.round(Number(n) * 100) / 100;
const TYPES = ['per_person', 'percent'];
const METHODS = ['upi', 'cash', 'bank_transfer', 'other'];

const rateText = (p) => {
  if (!p?.commission_type || p.commission_value === null || p.commission_value === undefined) return '';
  return p.commission_type === 'percent' ? `${Number(p.commission_value)}% of the trip amount` : `₹${Number(p.commission_value)} per person`;
};

async function gstPercent() {
  const [row] = await executeQuery(SQL.gst).catch(() => []);
  const n = Number(row?.v);
  return Number.isFinite(n) && n >= 0 ? n : 5;
}

// The person's usual commission for a booking (people, total with GST)
async function suggestedCommission(person, { people, amount }) {
  if (!person?.commission_type || person.commission_value === null) return 0;
  const value = Number(person.commission_value) || 0;
  if (person.commission_type === 'percent') {
    const withoutGst = Number(amount || 0) / (1 + (await gstPercent()) / 100);
    return Math.round((withoutGst * value) / 100);
  }
  return round2(value * Number(people || 0));
}

async function loadPerson(key) {
  await ensureSchema();
  const k = parseKey(key);
  if (!k) throw notFound('Person not found');
  const [row] = await executeQuery(SQL.person(k.kind), [k.id]);
  if (!row || (k.kind === 'u' && row.role === 'trek_lead')) throw notFound('Person not found');
  const person = { ...row, kind: k.kind, key: keyOf(k.kind, row.id) };
  return { ...person, role_label: roleLabel(person), rate_text: rateText(person) };
}

/* ---------------- "Referred by" dropdown ---------------- */

// [{ key, name, role_label, rate_text }]: guides first, then the team
async function referrers() {
  await ensureSchema();
  const order = { g: 0, admin: 1, sales: 2, operations: 3 };
  return (await executeQuery(SQL.referrers))
    .map((r) => ({ key: keyOf(r.kind, r.id), name: r.name, kind: r.kind, role_label: roleLabel(r), rate_text: rateText(r) }))
    .sort((a, b) => ((order[a.kind === 'g' ? 'g' : a.role_label.toLowerCase()] ?? 9) - (order[b.kind === 'g' ? 'g' : b.role_label.toLowerCase()] ?? 9))
      || String(a.name).localeCompare(String(b.name)));
}

/* ---------------- On a booking ---------------- */

const referralOf = (r) => {
  const kind = r.referred_guide_id ? 'g' : r.referred_user_id ? 'u' : null;
  if (!kind) return null;
  return {
    referred_by: keyOf(kind, kind === 'g' ? r.referred_guide_id : r.referred_user_id),
    referred_name: kind === 'g' ? r.guide_name : r.user_name,
    referred_role: kind === 'g' ? 'Trek lead' : ROLE_LABEL[r.user_role] || 'Team',
    guide_commission: r.guide_commission === null ? null : Number(r.guide_commission),
    commission_payout_id: r.commission_payout_id,
    commission_paid_on: r.commission_paid_on,
    commission_status: r.commission_payout_id ? 'paid' : r.status === 'cancelled' ? 'cancelled' : 'pending',
  };
};

// booking id -> its referral (who brought it, commission, paid or pending)
async function referralsOf(bookingIds) {
  const ids = [...new Set((bookingIds || []).map(Number).filter(Boolean))];
  const map = new Map();
  if (!ids.length) return map;
  await ensureSchema();
  for (const r of await executeQuery(SQL.bookingReferral, [ids])) {
    const referral = referralOf(r);
    if (referral) map.set(Number(r.id), referral);
  }
  return map;
}

// Adds the referral fields to each booking of a list
async function withReferrals(rows) {
  const map = await referralsOf(rows.map((r) => r.id)).catch(() => new Map());
  return rows.map((r) => ({ ...r, ...(map.get(Number(r.id)) || { referred_by: null }) }));
}

/**
 * Sets (or clears) who brought a booking and the commission.
 * body.referred_by: 'g-7' / 'u-3', or '' / null to clear
 *   (body.referred_guide_id: a guide id, the same as 'g-<id>').
 * body.guide_commission: ₹; empty = that person's usual rate.
 * Nothing changes when neither is sent. A paid commission cannot change
 * (undo the payout first).
 */
async function setBookingReferral(admin, bookingId, body = {}) {
  const sentPerson = body.referred_by !== undefined || body.referred_guide_id !== undefined;
  if (!sentPerson && body.guide_commission === undefined) return null;
  await ensureSchema();
  const [b] = await executeQuery(SQL.bookingReferral, [[Number(bookingId)]]);
  if (!b) throw notFound('Booking not found');
  const now = referralOf(b);

  let wanted = now?.referred_by || null;
  if (body.referred_by !== undefined) wanted = body.referred_by || null;
  else if (body.referred_guide_id !== undefined) wanted = body.referred_guide_id ? keyOf('g', body.referred_guide_id) : null;
  const samePerson = String(wanted || '') === String(now?.referred_by || '');
  const amountIn = body.guide_commission;
  const amountEmpty = amountIn === undefined || amountIn === '' || amountIn === null;
  const sameAmount = amountIn === undefined
    || (amountEmpty && samePerson)
    || (!amountEmpty && now?.guide_commission !== null && now?.guide_commission !== undefined && round2(amountIn) === round2(now.guide_commission));
  if (samePerson && sameAmount) return null;

  if (b.commission_payout_id) {
    throw badRequest(`The commission of ${b.booking_ref} was already paid to ${now?.referred_name}. Undo that payout (Guide Commissions) to change it.`);
  }

  if (!wanted) {
    await executeQuery(SQL.setReferral, [null, null, null, b.id]);
    await logActivity(admin, 'update', 'booking', b.id, `${b.booking_ref}: referral by ${now?.referred_name || '—'} removed`);
    return { referred_by: null };
  }

  const person = await loadPerson(wanted).catch(() => { throw badRequest('Choose a person from the list'); });
  let amount;
  if (amountEmpty) {
    amount = await suggestedCommission(person, b);
  } else {
    amount = Number(amountIn);
    if (!Number.isFinite(amount) || amount < 0) throw badRequest('Commission: an amount of 0 or more');
    amount = round2(amount);
  }
  await executeQuery(SQL.setReferral, [person.kind === 'g' ? person.id : null, person.kind === 'u' ? person.id : null, amount, b.id]);
  await logActivity(admin, 'update', 'booking', b.id, `${b.booking_ref}: referred by ${person.name} (${person.role_label}), commission ₹${amount}`);
  return { referred_by: person.key, guide_commission: amount };
}

/* ---------------- Guide Commissions screen ---------------- */

async function summary() {
  await ensureSchema();
  const [guides, team] = await Promise.all([executeQuery(SQL.summary('g')), executeQuery(SQL.summary('u'))]);
  return [...guides.map((r) => ({ ...r, kind: 'g' })), ...team.map((r) => ({ ...r, kind: 'u' }))]
    .map((r) => ({
      ...r,
      key: keyOf(r.kind, r.id),
      role_label: roleLabel(r),
      rate_text: rateText(r),
      pending_amount: Number(r.pending_amount),
      paid_amount: Number(r.paid_amount),
    }))
    .sort((a, b) => b.pending_amount - a.pending_amount || String(a.name).localeCompare(String(b.name)));
}

// pending (to pay), paid, cancelled (no commission), with totals
function splitBookings(bookings) {
  const list = bookings.map((b) => ({
    ...b,
    guide_commission: Number(b.guide_commission || 0),
    commission_status: b.commission_payout_id ? 'paid' : b.status === 'cancelled' ? 'cancelled' : 'pending',
  }));
  const pending = list.filter((b) => b.commission_status === 'pending');
  const paid = list.filter((b) => b.commission_status === 'paid');
  const total = (rows) => round2(rows.reduce((s, b) => s + b.guide_commission, 0));
  return {
    bookings: list,
    totals: {
      pending_amount: total(pending),
      pending_bookings: pending.length,
      paid_amount: total(paid),
      paid_bookings: paid.length,
      earned_amount: total([...pending, ...paid]),
      people: [...pending, ...paid].reduce((s, b) => s + Number(b.people || 0), 0),
    },
  };
}

async function personDetail(key) {
  const person = await loadPerson(key);
  const [bookings, payouts] = await Promise.all([
    executeQuery(SQL.referred(person.kind), [person.id]),
    executeQuery(SQL.payoutsOf(person.kind), [person.id]),
  ]);
  return { person, ...splitBookings(bookings), payouts };
}

async function setRate(admin, key, body = {}) {
  const person = await loadPerson(key);
  const type = body.commission_type || null;
  const empty = body.commission_value === '' || body.commission_value === null || body.commission_value === undefined;
  if (type && !TYPES.includes(type)) throw badRequest('Commission: per person or percent');
  let value = null;
  if (type && !empty) {
    value = Number(body.commission_value);
    if (!Number.isFinite(value) || value < 0) throw badRequest('Commission rate: 0 or more');
    if (type === 'percent' && value > 100) throw badRequest('Commission: at most 100%');
  }
  const saved = { commission_type: type && value !== null ? type : null, commission_value: value };
  await executeQuery(SQL.setRate(person.kind), [saved.commission_type, saved.commission_value, person.id]);
  await logActivity(admin, 'update', person.kind === 'g' ? 'guide' : 'admin_user', person.id, `${person.name}: commission rate ${rateText(saved) || 'removed'}`);
  return saved;
}

/**
 * Pays a person's pending commissions (the chosen bookings) in one payout.
 * body: { booking_ids, paid_on, method, reference, note }
 */
async function createPayout(admin, key, body = {}) {
  const person = await loadPerson(key);
  const ids = [...new Set((Array.isArray(body.booking_ids) ? body.booking_ids : []).map(Number).filter(Boolean))];
  if (!ids.length) throw badRequest('Choose the bookings to pay');
  const rows = await executeQuery(SQL.pendingOf(person.kind), [person.id, ids]);
  if (rows.length !== ids.length) {
    throw badRequest('Some of the chosen bookings are no longer pending for this person. Reload and try again.');
  }

  const paidOn = String(body.paid_on || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) throw badRequest('Enter the payment date');
  const method = body.method || 'upi';
  if (!METHODS.includes(method)) throw badRequest('Choose how it was paid');
  const amount = round2(rows.reduce((s, b) => s + Number(b.guide_commission || 0), 0));

  const result = await executeQuery(SQL.addPayout, [
    person.kind === 'g' ? person.id : null, person.kind === 'u' ? person.id : null,
    amount, rows.length, paidOn, method,
    String(body.reference || '').trim().slice(0, 100) || null,
    String(body.note || '').trim().slice(0, 300) || null,
    admin?.id || null,
  ]);
  await executeQuery(SQL.markPaid, [result.insertId, ids]);
  await logActivity(admin, 'create', person.kind === 'g' ? 'guide' : 'admin_user', person.id,
    `${person.name}: commission ₹${amount} paid for ${rows.length} booking${rows.length === 1 ? '' : 's'} (${rows.map((r) => r.booking_ref).join(', ')})`);
  return { id: result.insertId, amount, bookings: rows.length };
}

// A payout entered by mistake: its bookings are pending again
async function deletePayout(admin, payoutId) {
  await ensureSchema();
  const [payout] = await executeQuery(SQL.payout, [Number(payoutId)]);
  if (!payout) throw notFound('Payout not found');
  const key = payout.guide_id ? keyOf('g', payout.guide_id) : keyOf('u', payout.user_id);
  const person = await loadPerson(key).catch(() => ({ name: 'someone', kind: payout.guide_id ? 'g' : 'u', id: payout.guide_id || payout.user_id }));
  await executeQuery(SQL.unmarkPaid, [payout.id]);
  await executeQuery(SQL.removePayout, [payout.id]);
  await logActivity(admin, 'delete', person.kind === 'g' ? 'guide' : 'admin_user', person.id,
    `${person.name}: payout of ₹${Number(payout.amount)} (${String(payout.paid_on).slice(0, 10)}) undone`);
  return { id: payout.id };
}

/* ---------------- Guide portal: My Referrals ---------------- */

async function myReferrals(admin) {
  await ensureSchema();
  const [guide] = await executeQuery(SQL.guideOfLogin, [admin.id]);
  if (!guide) return { guide: null, bookings: [], payouts: [], totals: splitBookings([]).totals };
  const [bookings, payouts] = await Promise.all([
    executeQuery(SQL.referred('g'), [guide.id]),
    executeQuery(SQL.payoutsOf('g'), [guide.id]),
  ]);
  const split = splitBookings(bookings);
  return {
    guide: { id: guide.id, name: guide.name, rate_text: rateText(guide) },
    // The guide sees their customers' names, not phone numbers or the booking's money
    bookings: split.bookings.map((b) => ({
      id: b.id, booking_ref: b.booking_ref, customer_name: b.customer_name, trip_name: b.trip_name,
      start_date: b.start_date, end_date: b.end_date, people: b.people, status: b.status,
      guide_commission: b.guide_commission, commission_status: b.commission_status, commission_paid_on: b.commission_paid_on,
    })),
    totals: split.totals,
    payouts: payouts.map((p) => ({
      id: p.id, paid_on: p.paid_on, amount: Number(p.amount), bookings_count: p.bookings_count,
      method: p.method, reference: p.reference, booking_refs: p.booking_refs,
    })),
  };
}

module.exports = {
  ensureSchema,
  referrers,
  rateText,
  referralsOf,
  withReferrals,
  setBookingReferral,
  summary,
  personDetail,
  setRate,
  createPayout,
  deletePayout,
  myReferrals,
};
