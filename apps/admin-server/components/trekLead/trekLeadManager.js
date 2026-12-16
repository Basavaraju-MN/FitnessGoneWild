// Guide portal ("Trek Lead"): a guide with a login (Guides screen) sees ONLY
// the trips they are a guide on in Trip Coordination, with those trips'
// customers and balances. Everything here is read-only. Every query is
// limited to the logged-in guide's own trips, so changing an id in the
// address bar or the API call cannot show another trip ("not found").
// Also: the guides of a trip (Trip Coordination) and a guide's login.
const bcrypt = require('bcryptjs');

const { executeQuery } = require('../../db/connection');
const dbops = require('../../db/dbops');
const sqlQueries = require('../../db/sqlqueries');
const { HttpError, badRequest, notFound, logActivity } = require('../../utils/http');
const { checkPassword } = require('../common/rules');
const { publicSiteUrl } = require('../../config');
// Collect balance: PhonePe, the same gateway as website bookings
const balancePayment = require('../../../server/src/components/payment/balancePayment');
const { ensureSchema } = require('./trekLeadSchema');

// Role of a guide's login account
const ROLE = 'trek_lead';
// Screens of the guide portal (ids of the admin app's pages)
const LEAD_PAGES = ['dashboard', 'my-trips', 'my-batches', 'my-customers', 'balances', 'my-referrals', 'profile'];

const ACTIVE = "b.status IN ('confirmed','completed')";
// Guides of each trip date: on the whole trip (departure_guides) or on one
// of its trip groups (departure_group_guides, e.g. only the Sunday group)
const ON_TRIP = `
  SELECT dg.departure_id, dg.guide_id FROM departure_guides dg
  UNION
  SELECT tg.departure_id, tgg.guide_id FROM departure_groups tg
  JOIN departure_group_guides tgg ON tgg.group_id = tg.id
  UNION
  SELECT tg.departure_id, bgd.guide_id FROM batch_guides bgd
  JOIN batch_groups bg ON bg.batch_id = bgd.batch_id
  JOIN departure_groups tg ON tg.id = bg.group_id`;
// Trips of the logged-in guide: the trips their guide record is on
// (the parameter is their login id). A guide switched off loses access.
const MINE = `
  SELECT x.departure_id FROM (${ON_TRIP}) x
  JOIN guides g ON g.id = x.guide_id
  WHERE g.admin_user_id = ? AND g.is_active = 1`;

const SQL = {
  isAssigned: `
    SELECT 1 FROM (${ON_TRIP}) x JOIN guides g ON g.id = x.guide_id
    WHERE x.departure_id = ? AND g.admin_user_id = ? AND g.is_active = 1`,
  // What the guide sees: whole trips (on the trip itself) and their groups
  wholeTrips: `
    SELECT dg.departure_id FROM departure_guides dg JOIN guides g ON g.id = dg.guide_id
    WHERE g.admin_user_id = ? AND g.is_active = 1`,
  // Groups of the batches the guide is on (Batch Creation)
  myBatchGroups: `
    SELECT bg.group_id AS id FROM batch_guides bgd
    JOIN batch_groups bg ON bg.batch_id = bgd.batch_id
    JOIN guides g ON g.id = bgd.guide_id
    WHERE g.admin_user_id = ? AND g.is_active = 1`,
  myBatchList: `
    SELECT bt.id, bt.name,
           (SELECT GROUP_CONCAT(gd.name ORDER BY gd.name SEPARATOR ', ') FROM batch_guides x
              JOIN guides gd ON gd.id = x.guide_id WHERE x.batch_id = bt.id) AS guide_names,
           GROUP_CONCAT(DISTINCT CONCAT(COALESCE(d.trip_code, t.name), ' · ', tg.name) ORDER BY d.start_date SEPARATOR '||') AS group_labels,
           MIN(d.start_date) AS start_date, MAX(d.end_date) AS end_date
    FROM batches bt
    JOIN batch_guides bgd ON bgd.batch_id = bt.id
    JOIN guides g ON g.id = bgd.guide_id AND g.admin_user_id = ? AND g.is_active = 1
    LEFT JOIN batch_groups bg ON bg.batch_id = bt.id
    LEFT JOIN departure_groups tg ON tg.id = bg.group_id
    LEFT JOIN departures d ON d.id = tg.departure_id
    LEFT JOIN trips t ON t.id = d.trip_id
    GROUP BY bt.id
    ORDER BY MIN(d.start_date) DESC, bt.id DESC`,
  myBatch: `
    SELECT bt.id, bt.name,
           (SELECT GROUP_CONCAT(CONCAT(gd.name, IF(gd.phone IS NULL OR gd.phone = '', '', CONCAT(' · ', gd.phone))) ORDER BY gd.name SEPARATOR ', ')
              FROM batch_guides x JOIN guides gd ON gd.id = x.guide_id WHERE x.batch_id = bt.id) AS guide_names
    FROM batches bt
    JOIN batch_guides bgd ON bgd.batch_id = bt.id
    JOIN guides g ON g.id = bgd.guide_id AND g.admin_user_id = ? AND g.is_active = 1
    WHERE bt.id = ?`,
  batchGroupList: `
    SELECT tg.id, tg.name, d.trip_code, d.start_date, d.end_date, t.name AS trip_name
    FROM batch_groups bg
    JOIN departure_groups tg ON tg.id = bg.group_id
    JOIN departures d ON d.id = tg.departure_id
    JOIN trips t ON t.id = d.trip_id
    WHERE bg.batch_id = ?
    ORDER BY d.start_date, t.name, tg.sort_order`,
  myGroups: `
    SELECT tg.id, tg.departure_id FROM departure_groups tg
    JOIN departure_group_guides tgg ON tgg.group_id = tg.id
    JOIN guides g ON g.id = tgg.guide_id
    WHERE g.admin_user_id = ? AND g.is_active = 1`,
  tripGroups: `
    SELECT tg.id, tg.name, tg.vehicle, tg.notes,
           (SELECT GROUP_CONCAT(CONCAT(g.name, IF(g.phone IS NULL OR g.phone = '', '', CONCAT(' · ', g.phone))) ORDER BY g.name SEPARATOR ', ')
              FROM departure_group_guides tgg JOIN guides g ON g.id = tgg.guide_id WHERE tgg.group_id = tg.id) AS guide_names
    FROM departure_groups tg WHERE tg.departure_id = ? ORDER BY tg.sort_order, tg.id`,
  pickups: `
    SELECT b.departure_id, GROUP_CONCAT(DISTINCT p.name ORDER BY p.sort_order, p.name SEPARATOR ', ') AS pickups
    FROM bookings b JOIN pickup_points p ON p.id = b.pickup_point_id
    WHERE b.departure_id IN (?) AND ${ACTIVE}
    GROUP BY b.departure_id`,
  // One row per booking on the guide's trips (customer, trip, money)
  bookings: `
    SELECT b.id, b.booking_ref, b.departure_id, b.status, b.payment_status, b.people,
           b.trip_group_id, tg.name AS trip_group, tg.vehicle AS trip_group_vehicle,
           b.with_transport_people, b.without_transport_people, b.travel_mode,
           b.amount, b.amount_paid, b.balance_amount, b.payment_type, b.booked_at,
           c.id AS customer_id, c.name AS customer_name, c.phone AS customer_phone, c.email AS customer_email,
           p.name AS pickup_name, p.address AS pickup_address,
           d.trip_code, d.start_date, d.end_date, d.trip_status, t.name AS trip_name
    FROM bookings b
    JOIN customers c ON c.id = b.customer_id
    JOIN departures d ON d.id = b.departure_id
    JOIN trips t ON t.id = d.trip_id
    LEFT JOIN pickup_points p ON p.id = b.pickup_point_id
    LEFT JOIN departure_groups tg ON tg.id = b.trip_group_id`,
  payments: `
    SELECT id, amount, method, reference, paid_at
    FROM booking_payments WHERE booking_id = ? ORDER BY paid_at, id`,
  // Trip Coordination: the guides of a trip
  existingGuides: 'SELECT id FROM guides WHERE id IN (?)',
  tripGuides: 'SELECT guide_id FROM departure_guides WHERE departure_id = ?',
  clearGuides: 'DELETE FROM departure_guides WHERE departure_id = ?',
  addGuides: 'INSERT INTO departure_guides (departure_id, guide_id, assigned_by) VALUES ?',
  mainGuide: 'UPDATE departures SET guide_id = ? WHERE id = ?',
  // Guides screen: a guide's login
  guide: 'SELECT id, name, email, is_active, admin_user_id FROM guides WHERE id = ?',
  linkLogin: 'UPDATE guides SET admin_user_id = ? WHERE id = ?',
  account: 'SELECT id, username, role FROM admin_users WHERE id = ?',
  updateAccount: 'UPDATE admin_users SET ? WHERE id = ?',
};

const isLead = (admin) => admin?.role === ROLE;

// Completed tab = marked completed / cancelled, or the return date has passed
const today = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10); // IST
const ymd = (value) => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value || '').slice(0, 10));
const isDone = (d) => ['completed', 'cancelled'].includes(d.trip_status);

/* ---------------- The guide's trips ---------------- */

// Which customers the guide sees: every customer of a trip they are on, or
// on a trip they only have a group on (e.g. Sunday), just that group's
async function access(admin) {
  const [whole, groups, batchGroups] = await Promise.all([
    executeQuery(SQL.wholeTrips, [admin.id]),
    executeQuery(SQL.myGroups, [admin.id]),
    executeQuery(SQL.myBatchGroups, [admin.id]),
  ]);
  const wholeTrips = new Set(whole.map((r) => Number(r.departure_id)));
  // Groups seen: the guide's own groups and the groups of their batches
  const groupIds = new Set([...groups, ...batchGroups].map((r) => Number(r.id)));
  return {
    wholeTrips,
    groupIds,
    sees: (row) => wholeTrips.has(Number(row.departure_id)) || groupIds.has(Number(row.trip_group_id)),
  };
}

const isActive = (b) => b.status === 'confirmed' || b.status === 'completed';

async function myTrips(admin) {
  await ensureSchema();
  const sql = `${sqlQueries.departuresBase}
    WHERE d.id IN (${MINE})
    GROUP BY d.id
    ORDER BY d.start_date`;
  const trips = await executeQuery(sql, [admin.id]);
  if (!trips.length) return [];

  const [pickups, customers] = await Promise.all([
    executeQuery(SQL.pickups, [trips.map((t) => t.id)]),
    myCustomers(admin),
  ]);
  const byTrip = new Map(pickups.map((p) => [p.departure_id, p.pickups]));
  // People and money of what this guide sees (only their group's, on a trip
  // where they are only on a group)
  const totals = new Map();
  for (const b of customers.filter(isActive)) {
    const t = totals.get(b.departure_id) || { people: 0, bookings: 0, total_amount: 0, paid_amount: 0, pending_amount: 0 };
    t.people += Number(b.people || 0);
    t.bookings += 1;
    t.total_amount += Number(b.amount || 0);
    t.paid_amount += Number(b.amount_paid || 0);
    t.pending_amount += Number(b.balance_amount || 0);
    totals.set(b.departure_id, t);
  }
  const none = { people: 0, bookings: 0, total_amount: 0, paid_amount: 0, pending_amount: 0 };
  return trips.map((t) => ({ ...t, ...(totals.get(t.id) || none), pickups: byTrip.get(t.id) || '' }));
}

// The trip, only when this guide is on it (else "not found")
async function assertAssigned(admin, departureId) {
  await ensureSchema();
  const id = Number(departureId);
  if (!Number.isInteger(id) || id < 1) throw notFound('Trip not found');
  const rows = await executeQuery(SQL.isAssigned, [id, admin.id]);
  if (!rows.length) throw notFound('Trip not found');
  return id;
}

async function myTrip(admin, departureId) {
  const id = await assertAssigned(admin, departureId);
  const departure = await dbops.getDepartureById(id);
  if (!departure) throw notFound('Trip not found');

  const [rows, allGroups, can] = await Promise.all([
    executeQuery(`${SQL.bookings} WHERE b.departure_id = ? AND b.status <> 'transferred' ORDER BY b.status = 'cancelled', p.sort_order, c.name`, [id]),
    executeQuery(SQL.tripGroups, [id]),
    access(admin),
  ]);
  const customers = rows.filter(can.sees);
  const tickets = await dbops.getBookingTicketOptions(customers.map((c) => c.id));
  // my_groups: the groups this guide is on (their vehicle, the other guides);
  // empty = they are on the whole trip
  const myGroups = allGroups.filter((g) => can.groupIds.has(Number(g.id)));
  const wholeTrip = can.wholeTrips.has(id);
  const sum = (key) => customers.filter(isActive).reduce((s, c) => s + Number(c[key] || 0), 0);
  return {
    ...departure,
    // Totals of what this guide sees
    people: sum('people'),
    bookings: customers.filter(isActive).length,
    total_amount: sum('amount'),
    paid_amount: sum('amount_paid'),
    pending_amount: sum('balance_amount'),
    groups: wholeTrip ? allGroups : myGroups,
    my_groups: wholeTrip ? [] : myGroups,
    customers: await require('../booking/party').withParties(customers.map((c) => ({ ...c, tickets: tickets.get(c.id) || [] }))),
  };
}

/* ---------------- The guide's batches (Batch Creation) ---------------- */

async function myBatches(admin) {
  await ensureSchema();
  const [batches, customers] = await Promise.all([
    executeQuery(SQL.myBatchList, [admin.id]),
    myCustomers(admin),
  ]);
  if (!batches.length) return [];
  // Totals per batch from the customers the guide sees
  const groupsOf = new Map();
  for (const b of batches) {
    const ids = (await executeQuery('SELECT group_id FROM batch_groups WHERE batch_id = ?', [b.id])).map((r) => Number(r.group_id));
    groupsOf.set(b.id, new Set(ids));
  }
  return batches.map((b) => {
    const list = customers.filter((c) => groupsOf.get(b.id).has(Number(c.trip_group_id)) && isActive(c));
    const sum = (key) => list.reduce((s, c) => s + Number(c[key] || 0), 0);
    return {
      ...b,
      group_labels: b.group_labels ? b.group_labels.split('||') : [],
      people: sum('people'),
      bookings: list.length,
      paid_amount: sum('amount_paid'),
      pending_amount: sum('balance_amount'),
    };
  });
}

// One batch of the guide: its groups and all their customers
async function myBatch(admin, batchId) {
  await ensureSchema();
  const id = Number(batchId);
  const [batch] = await executeQuery(SQL.myBatch, [admin.id, Number.isInteger(id) ? id : 0]);
  if (!batch) throw notFound('Batch not found');
  const groups = await executeQuery(SQL.batchGroupList, [batch.id]);
  const ids = groups.map((g) => g.id);
  const customers = ids.length
    ? await executeQuery(`${SQL.bookings} WHERE b.trip_group_id IN (?) AND b.status <> 'transferred' ORDER BY b.status = 'cancelled', p.sort_order, c.name`, [ids])
    : [];
  const tickets = await dbops.getBookingTicketOptions(customers.map((c) => c.id));
  return { ...batch, groups, customers: await require('../booking/party').withParties(customers.map((c) => ({ ...c, tickets: tickets.get(c.id) || [] }))) };
}

// Every booking on the guide's trips (Customers and Payment balances screens)
async function myCustomers(admin) {
  await ensureSchema();
  const [rows, can] = await Promise.all([
    executeQuery(`${SQL.bookings} WHERE b.departure_id IN (${MINE}) AND b.status <> 'transferred' ORDER BY d.start_date DESC, c.name`, [admin.id]),
    access(admin),
  ]);
  return require('../booking/party').withParties(rows.filter(can.sees));
}

// One booking with its payments, only on the guide's own trips
async function myBooking(admin, bookingId) {
  await ensureSchema();
  const id = Number(bookingId);
  if (!Number.isInteger(id) || id < 1) throw notFound('Booking not found');
  const [booking] = await executeQuery(`${SQL.bookings} WHERE b.id = ? AND b.status <> 'transferred' AND b.departure_id IN (${MINE})`, [id, admin.id]);
  if (!booking || !(await access(admin)).sees(booking)) throw notFound('Booking not found');

  const [payments, tickets, travellers] = await Promise.all([
    executeQuery(SQL.payments, [id]),
    dbops.getBookingTicketOptions([id]),
    require('../booking/travellers').listTravellers(id).catch(() => []),
  ]);
  return { ...booking, payments, tickets: tickets.get(id) || [], travellers, party: await require('../booking/party').partyOf(id) };
}

/* ---------------- Collect a balance through PhonePe ---------------- */

// Only bookings this guide sees (on a group-only trip: their group's)
const assertMyBooking = async (admin, bookingId) => {
  const rows = await executeQuery(`SELECT b.id, b.departure_id, b.trip_group_id FROM bookings b WHERE b.id = ? AND b.status <> 'transferred' AND b.departure_id IN (${MINE})`, [bookingId, admin.id]);
  if (!rows.length || !(await access(admin)).sees(rows[0])) throw notFound('Booking not found');
};

const toAmount = (value) => Math.round(Number(value) * 100) / 100;

// Cash the guide received (all of the balance, or part: the rest online).
// The booking is only changed when the amount still fits the balance.
async function recordCash(admin, bookingId, body = {}) {
  await ensureSchema();
  const id = Number(bookingId);
  if (!Number.isInteger(id) || id < 1) throw notFound('Booking not found');
  await assertMyBooking(admin, id);

  const amount = toAmount(body.amount);
  if (!(amount > 0)) throw badRequest('Enter the cash amount received');
  const [booking] = await executeQuery('SELECT booking_ref, status, balance_amount FROM bookings WHERE id = ?', [id]);
  if (booking.status === 'cancelled') throw badRequest('This booking is cancelled');
  if (amount > Number(booking.balance_amount) + 0.009) throw badRequest(`Only ₹${Number(booking.balance_amount)} is left to pay`);

  // MySQL sets the columns left to right: balance and status use the new amount_paid
  const updated = await executeQuery(`
    UPDATE bookings
       SET amount_paid = amount_paid + ?,
           balance_amount = GREATEST(0, amount - amount_paid),
           payment_status = CASE WHEN amount_paid <= 0 THEN 'unpaid'
                                 WHEN amount_paid + 0.009 >= amount THEN 'paid'
                                 ELSE 'partial' END
     WHERE id = ? AND status <> 'cancelled' AND balance_amount + 0.009 >= ?`, [amount, id, amount]);
  if (!updated.affectedRows) throw badRequest('The balance just changed. Close this and open it again.');

  const note = ['Cash collected by guide', String(body.note || '').trim().slice(0, 200)].filter(Boolean).join(' · ');
  await dbops.createBookingPayment({ bookingId: id, amount, method: 'cash', reference: null, note, receivedBy: admin.id, paidAt: null });
  await logActivity(admin, 'payment', 'booking', id, `₹${amount} cash (collected by guide)`);

  const [after] = await executeQuery('SELECT amount, amount_paid, balance_amount, payment_status FROM bookings WHERE id = ?', [id]);
  return { amount, booking: after };
}

// PhonePe payment page for the booking's balance, or part of it (amount):
// QR to scan, or a link the guide sends the customer on WhatsApp
async function collectBalance(admin, bookingId, body = {}) {
  await ensureSchema();
  const id = Number(bookingId);
  if (!Number.isInteger(id) || id < 1) throw notFound('Booking not found');
  await assertMyBooking(admin, id);
  return paymentLink(admin, id, body);
}

// Office (Bookings / Batches / Coordination → Collect balance): the same
// PhonePe link, sent to the customer on WhatsApp from the admin portal
async function officePaymentLink(admin, bookingId, body = {}) {
  await ensureSchema();
  const id = Number(bookingId);
  if (!Number.isInteger(id) || id < 1) throw notFound('Booking not found');
  return paymentLink(admin, id, body);
}

async function paymentLink(admin, id, body) {
  try {
    const order = await balancePayment.create({
      bookingId: id,
      amount: body.amount,
      collectedBy: admin.id,
      returnUrl: `${publicSiteUrl}/balance-paid`,
    });
    const { booking } = order;
    const message = [
      `Hi ${booking.customer_name}, please pay ₹${order.amount.toLocaleString('en-IN')} towards your balance for ${booking.trip_name || 'your trek'} (booking ${booking.booking_ref}) here:`,
      order.checkoutUrl,
      '— The Fitness Gone Wild',
    ].join('\n');
    return { merchantOrderId: order.merchantOrderId, checkoutUrl: order.checkoutUrl, amount: order.amount, message, phone: booking.customer_phone || '' };
  } catch (error) {
    if (error.status === 400 || error.status === 404) throw new HttpError(error.status, error.message);
    console.error('PhonePe balance payment:', error?.message || error, error?.data || '');
    const reason = error?.data?.message || error?.message || 'no answer';
    throw badRequest(`PhonePe could not create the payment (${String(reason).slice(0, 160)}). Please try again.`);
  }
}

// Has the customer paid? Verified with PhonePe; once paid the balance is
// added to the booking automatically
async function collectionStatus(admin, merchantOrderId) {
  return paymentLinkStatus(admin, merchantOrderId, true);
}

// Office: has the customer paid the link sent from the admin portal?
async function officePaymentLinkStatus(admin, merchantOrderId) {
  return paymentLinkStatus(admin, merchantOrderId, false);
}

async function paymentLinkStatus(admin, merchantOrderId, onlyMine) {
  await ensureSchema();
  const found = await balancePayment.orderDetails(String(merchantOrderId || ''));
  if (!found?.details.bookingId) throw notFound('Payment not found');
  if (onlyMine) await assertMyBooking(admin, Number(found.details.bookingId));
  const { status, amount, booking } = await balancePayment.check(found.transaction.merchant_order_id);
  return {
    status,
    amount,
    booking: booking && {
      id: booking.id,
      departure_id: booking.departure_id,
      amount: booking.amount,
      amount_paid: booking.amount_paid,
      balance_amount: booking.balance_amount,
      payment_status: booking.payment_status,
    },
  };
}

async function dashboard(admin) {
  const trips = await myTrips(admin);
  const now = today();

  const live = trips.filter((t) => t.trip_status !== 'cancelled');
  const completed = trips.filter((t) => isDone(t) || ymd(t.end_date) < now);
  const upcoming = live.filter((t) => !isDone(t) && ymd(t.end_date) >= now);
  const sum = (list, key) => list.reduce((s, t) => s + Number(t[key] || 0), 0);

  return {
    counts: {
      assigned: trips.length,
      upcoming: upcoming.length,
      completed: completed.length,
      customers: sum(live, 'people'),
      bookings: sum(live, 'bookings'),
      total: sum(live, 'total_amount'),
      collected: sum(live, 'paid_amount'),
      pending: sum(live, 'pending_amount'),
    },
    upcoming: upcoming.slice(0, 6),
  };
}

/* ---------------- Guides of a trip (Trip Coordination) ---------------- */

// "3,5" or [3, 5] -> [3, 5]; undefined = leave the guides as they are
function parseGuideIds(value) {
  if (value === undefined) return undefined;
  const list = Array.isArray(value) ? value : String(value ?? '').split(',');
  return [...new Set(list.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
}

// Replaces the trip's guides. departures.guide_id is kept = the first
// guide (dashboard, reports and the Excel sheet show it).
async function setTripGuides(admin, departureId, wanted) {
  if (wanted === undefined) return;
  await ensureSchema();
  const known = wanted.length
    ? new Set((await executeQuery(SQL.existingGuides, [wanted])).map((r) => Number(r.id)))
    : new Set();
  const ids = wanted.filter((id) => known.has(id));

  await executeQuery(SQL.mainGuide, [ids[0] || null, departureId]);
  const current = (await executeQuery(SQL.tripGuides, [departureId])).map((r) => Number(r.guide_id));
  if (current.length === ids.length && ids.every((id) => current.includes(id))) return; // no change

  await executeQuery(SQL.clearGuides, [departureId]);
  if (ids.length) await executeQuery(SQL.addGuides, [ids.map((id) => [departureId, id, admin?.id || null])]);
  await logActivity(admin, 'assign_guides', 'departure', departureId, ids.length ? `Guides: ${ids.join(', ')}` : 'No guide');
}

/* ---------------- A guide's login (Add / Edit guide form) ---------------- */

const isOff = (value) => value === false || value === 0 || value === '0';

// The login part of the guide form, checked BEFORE the guide is saved so a
// wrong login never leaves a half-saved guide. guideId: null for a new guide.
async function checkGuideLogin(body = {}, guideId) {
  await ensureSchema();
  const username = String(body.login_username || '').trim();
  const password = String(body.login_password || '');
  const [guide] = guideId ? await executeQuery(SQL.guide, [guideId]) : [];
  const accountId = guide?.admin_user_id || 0;

  if (!username && !accountId) {
    if (password) throw badRequest('Enter a username for the login, or leave the password empty');
    return; // no login wanted
  }
  if (username && !/^[\w.@-]{3,60}$/.test(username)) {
    throw badRequest('Username: 3 to 60 letters, numbers, . _ - or @ (no spaces)');
  }
  if (!accountId && !password) throw badRequest('Enter a password for the login');
  if (password) checkPassword(password);

  const email = String(body.email ?? guide?.email ?? '').trim().toLowerCase();
  if (!email) throw badRequest('Enter the guide’s email: the login needs it');

  const taken = await executeQuery(
    'SELECT username, email FROM admin_users WHERE (username = ? OR email = ?) AND id <> ?',
    [username || '-', email, accountId]
  );
  if (taken.some((u) => username && u.username === username)) throw badRequest(`Username ${username} is already used`);
  if (taken.some((u) => String(u.email).toLowerCase() === email)) throw badRequest(`Email ${email} is already used by another login`);
}

// After the guide is saved: create or update their login from the form,
// then keep the login's name, email and on/off in step with the guide
async function saveGuideForm(admin, guideId, body = {}) {
  await saveGuideLogin(admin, guideId, {
    username: body.login_username,
    password: body.login_password,
    enabled: !isOff(body.login_active ?? true),
  });
  await syncGuideLogin(guideId);
}

// First time: creates the login (role trek_lead) with the guide's name and
// email. Later: changes the username, switches it on or off, or sets a new
// password (when given).
async function saveGuideLogin(admin, guideId, body = {}) {
  await ensureSchema();
  const [guide] = await executeQuery(SQL.guide, [guideId]);
  if (!guide) throw notFound('Guide not found');

  const enabled = !isOff(body.enabled);
  const username = String(body.username || '').trim();
  const password = String(body.password || '');
  if (password) checkPassword(password);

  const [account] = guide.admin_user_id ? await executeQuery(SQL.account, [guide.admin_user_id]) : [];

  try {
    if (!account) {
      if (!enabled || !username) return { id: guide.id }; // no login wanted
      if (!guide.email) throw badRequest('Enter the guide’s email: the login needs it');
      if (!password) throw badRequest('Enter a password for the login');
      const userId = await dbops.createAdminUser({
        username,
        full_name: guide.name,
        email: String(guide.email).trim().toLowerCase(),
        role: ROLE,
        password_hash: await bcrypt.hash(password, 10),
        is_active: Number(guide.is_active) ? 1 : 0,
      });
      await executeQuery(SQL.linkLogin, [userId, guide.id]);
      await logActivity(admin, 'create_login', 'guide', guide.id, username);
      return { id: guide.id };
    }

    // A guide switched off (Edit → Active) cannot log in even if the login is on
    const changes = { is_active: enabled && Number(guide.is_active) ? 1 : 0 };
    if (username && username !== account.username) changes.username = username;
    if (password) changes.password_hash = await bcrypt.hash(password, 10);
    await executeQuery(SQL.updateAccount, [changes, account.id]);
    const detail = [enabled ? 'login on' : 'login off', changes.username, password && 'new password'].filter(Boolean).join(', ');
    await logActivity(admin, 'update_login', 'guide', guide.id, detail);
    return { id: guide.id };
  } catch (error) {
    if (error?.code === 'ER_DUP_ENTRY') throw badRequest('This username or email is already used by another login');
    throw error;
  }
}

// After a guide is edited, their login follows the name, email and the
// Active switch (a guide switched off cannot log in)
async function syncGuideLogin(guideId) {
  await ensureSchema();
  const [guide] = await executeQuery(SQL.guide, [guideId]);
  if (!guide?.admin_user_id) return;
  const changes = { full_name: guide.name };
  if (guide.email) changes.email = String(guide.email).trim().toLowerCase();
  if (!Number(guide.is_active)) changes.is_active = 0;
  try {
    await executeQuery(SQL.updateAccount, [changes, guide.admin_user_id]);
  } catch (error) {
    if (error?.code === 'ER_DUP_ENTRY') throw badRequest('This email is already used by another login');
    throw error;
  }
}

module.exports = {
  ROLE,
  LEAD_PAGES,
  myBatches,
  myBatch,
  isLead,
  ensureSchema,
  myTrips,
  myTrip,
  myCustomers,
  myBooking,
  collectBalance,
  recordCash,
  collectionStatus,
  officePaymentLink,
  officePaymentLinkStatus,
  dashboard,
  parseGuideIds,
  setTripGuides,
  checkGuideLogin,
  saveGuideForm,
};
