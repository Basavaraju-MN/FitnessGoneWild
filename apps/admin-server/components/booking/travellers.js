// Co-travellers of a booking: one customer books for several people
// (e.g. 3 people), the office adds the names of the others here.
// The customer who booked is the first traveller; this list holds the rest,
// so a booking of N people has at most N − 1 co-travellers.
// Table booking_travellers is created by the server itself (once per start).
const { executeQuery } = require('../../db/connection');
const { HttpError, logActivity } = require('../../utils/http');

const badRequest = (message) => new HttpError(400, message);
const notFound = (message) => new HttpError(404, message);

const SQL = {
  table: `
    CREATE TABLE IF NOT EXISTS booking_travellers (
      id INT NOT NULL AUTO_INCREMENT,
      booking_id INT NOT NULL,
      name VARCHAR(100) NOT NULL,
      phone VARCHAR(20) NULL,
      age TINYINT UNSIGNED NULL,
      gender VARCHAR(10) NULL,
      created_by INT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_booking_travellers_booking (booking_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`,
  list: 'SELECT id, booking_id, name, phone, age, gender FROM booking_travellers WHERE booking_id IN (?) ORDER BY id',
  booking: 'SELECT id, booking_ref, people FROM bookings WHERE id = ?',
  count: 'SELECT COUNT(*) AS n FROM booking_travellers WHERE booking_id = ?',
  one: 'SELECT * FROM booking_travellers WHERE id = ?',
  add: 'INSERT INTO booking_travellers (booking_id, name, phone, age, gender, created_by) VALUES (?, ?, ?, ?, ?, ?)',
  update: 'UPDATE booking_travellers SET name = ?, phone = ?, age = ?, gender = ? WHERE id = ?',
  remove: 'DELETE FROM booking_travellers WHERE id = ?',
};

let ready = null;
function ensureTable() {
  if (!ready) {
    ready = executeQuery(SQL.table).catch((error) => {
      ready = null; // try again next time
      throw error;
    });
  }
  return ready;
}

const GENDERS = ['male', 'female', 'other'];

// { name, phone, age, gender } from the form, checked
function cleanTraveller(body = {}) {
  const name = String(body.name ?? '').trim().replace(/\s+/g, ' ');
  if (!name) throw badRequest('Enter the traveller\'s name');
  if (name.length > 100) throw badRequest('Name: 100 letters at most');

  const phone = String(body.phone ?? '').replace(/[^\d+]/g, '');
  if (phone && !/^\+?\d{10,15}$/.test(phone)) throw badRequest('Mobile number: 10 digits (or empty)');

  let age = null;
  if (body.age !== undefined && body.age !== null && body.age !== '') {
    age = Number(body.age);
    if (!Number.isInteger(age) || age < 1 || age > 120) throw badRequest('Age: a whole number from 1 to 120 (or empty)');
  }

  const gender = String(body.gender ?? '').toLowerCase() || null;
  if (gender && !GENDERS.includes(gender)) throw badRequest('Gender: male, female or other');

  return { name, phone: phone || null, age, gender };
}

// booking id -> [travellers], for many bookings at once (Trip Coordination, batches)
async function travellersOf(bookingIds) {
  const ids = [...new Set((bookingIds || []).map(Number).filter(Boolean))];
  const map = new Map();
  if (!ids.length) return map;
  await ensureTable();
  for (const t of await executeQuery(SQL.list, [ids])) {
    if (!map.has(t.booking_id)) map.set(t.booking_id, []);
    map.get(t.booking_id).push(t);
  }
  return map;
}

async function listTravellers(bookingId) {
  return (await travellersOf([bookingId])).get(Number(bookingId)) || [];
}

async function addTraveller(admin, bookingId, body) {
  await ensureTable();
  const [booking] = await executeQuery(SQL.booking, [Number(bookingId)]);
  if (!booking) throw notFound('Booking not found');
  const t = cleanTraveller(body);

  // The customer is one of the people: the rest are co-travellers
  const max = Math.max(0, Number(booking.people) - 1);
  const [{ n }] = await executeQuery(SQL.count, [booking.id]);
  if (Number(n) >= max) {
    throw badRequest(max === 0
      ? 'This booking is for 1 person (the customer). Change its people first to add co-travellers.'
      : `This booking is for ${booking.people} people: the customer + ${max} co-traveller${max === 1 ? '' : 's'}, all added already.`);
  }

  const result = await executeQuery(SQL.add, [booking.id, t.name, t.phone, t.age, t.gender, admin?.id || null]);
  await logActivity(admin, 'create', 'booking', booking.id, `${booking.booking_ref}: co-traveller ${t.name} added`);
  return { id: result.insertId, travellers: await listTravellers(booking.id) };
}

async function updateTraveller(admin, id, body) {
  await ensureTable();
  const [row] = await executeQuery(SQL.one, [Number(id)]);
  if (!row) throw notFound('Traveller not found');
  const t = cleanTraveller(body);
  await executeQuery(SQL.update, [t.name, t.phone, t.age, t.gender, row.id]);
  await logActivity(admin, 'update', 'booking', row.booking_id, `co-traveller ${row.name} → ${t.name}`);
  return { travellers: await listTravellers(row.booking_id) };
}

async function removeTraveller(admin, id) {
  await ensureTable();
  const [row] = await executeQuery(SQL.one, [Number(id)]);
  if (!row) throw notFound('Traveller not found');
  await executeQuery(SQL.remove, [row.id]);
  await logActivity(admin, 'delete', 'booking', row.booking_id, `co-traveller ${row.name} removed`);
  return { travellers: await listTravellers(row.booking_id) };
}

module.exports = { ensureTable, travellersOf, listTravellers, addTraveller, updateTraveller, removeTraveller };
