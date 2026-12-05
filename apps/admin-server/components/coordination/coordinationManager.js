// Trip Coordination screen (departures: trek + dates + team).
// Called by controller/controller.js; reads and writes through db/dbops.js.
const dbops = require('../../db/dbops');
const tripCode = require('../../../server/src/components/trip/tripCode');
// The guides of a trip (table departure_guides; they can log in to see it)
const trekLead = require('../trekLead/trekLeadManager');
// B2B tables (inbound vendor shown on each customer)
const b2b = require('../b2b/b2bManager');
// Trip groups: Saturday / Sunday, Bus 1 / Bus 2… with their own vehicle and guides
const tripGroups = require('./tripGroups');
const {
  badRequest,
  notFound,
  pick,
  requireFields,
  isDate,
  logActivity,
} = require('../../utils/http');

const DEPARTURE_FIELDS = [
  'trip_id', 'start_date', 'end_date', 'departure_type', 'seats_total',
  'status', 'trip_status', // guides: guide_ids, see trekLead
  'price_override', 'notes', 'trip_code',
];

// open = the website takes bookings for this date; full = shown as sold out
const DEPARTURE_STATUSES = ['open', 'full', 'cancelled', 'completed'];

function cleanDeparture(body) {
  const data = pick(body, DEPARTURE_FIELDS);

  for (const key of ['start_date', 'end_date']) {
    if (data[key] !== undefined && data[key] !== null && !isDate(data[key])) {
      throw badRequest(`${key} must be YYYY-MM-DD`);
    }
  }

  if (data.start_date && data.end_date && data.end_date < data.start_date) {
    throw badRequest('Return date cannot be before the travel date');
  }

  // Seats: empty = keep as it is (a new trip gets the table default)
  if (data.seats_total === '' || data.seats_total === null) delete data.seats_total;
  if (data.seats_total !== undefined) {
    const seats = Number(data.seats_total);
    if (!Number.isInteger(seats) || seats < 1 || seats > 999) throw badRequest('Seats must be a whole number from 1 to 999');
    data.seats_total = seats;
  }

  // Booking on the website: open, or sold out (full)
  if (data.status === '' || data.status === null) delete data.status;
  if (data.status !== undefined && !DEPARTURE_STATUSES.includes(data.status)) {
    throw badRequest('Unknown booking status');
  }

  // Trip code: your own numbering (letters, numbers, - _ /); empty = none yet
  if (data.trip_code !== undefined) {
    const code = String(data.trip_code ?? '').trim().toUpperCase();
    if (code && !/^[A-Z0-9][A-Z0-9 _/-]{0,29}$/.test(code)) {
      throw badRequest('Trip code: use letters, numbers, spaces, - _ or / (up to 30)');
    }
    data.trip_code = code || null;
  }

  return data;
}

// Trips that already had bookings get their code the first time the list loads
async function getDepartures({ when, tripId }) {
  await trekLead.ensureSchema();
  await tripCode.fillMissingTripCodes().catch((error) => console.error('Trip codes:', error?.message || error));
  return dbops.getDepartures({ when: when || 'upcoming', tripId });
}

async function getDeparture(id) {
  await trekLead.ensureSchema();
  await b2b.ensureSchema();
  const departure = await dbops.getDepartureById(id);
  if (!departure) throw notFound('Trip coordination not found');

  const [customers, groups] = await Promise.all([dbops.getDepartureCustomers(id), tripGroups.listGroups(id)]);
  // Price options each customer booked ("2 × Chennai to Chennai"), if any
  const ids = customers.map((c) => c.id);
  const [tickets, travellers] = await Promise.all([
    dbops.getBookingTicketOptions(ids),
    require('../booking/travellers').travellersOf(ids).catch(() => new Map()),
  ]);
  return {
    ...departure,
    groups,
    customers: await require('../booking/party').withParties(customers.map((c) => ({ ...c, tickets: tickets.get(c.id) || [], travellers: travellers.get(c.id) || [] }))),
  };
}

async function createDeparture(admin, body) {
  requireFields(body, ['trip_id', 'start_date']);
  const data = cleanDeparture(body);
  data.end_date = data.end_date || data.start_date;
  data.departure_type = data.departure_type || 'scheduled';

  const existing = await dbops.findDeparture(data);
  if (existing) throw badRequest(`This trip already has a coordination for these dates (#${existing.id})`);

  if (data.trip_code && (await dbops.isTripCodeTaken(data.trip_code, 0))) {
    throw badRequest(`Trip code ${data.trip_code} is already used by another trip`);
  }

  const guideIds = trekLead.parseGuideIds(body.guide_ids);
  const id = await dbops.createDeparture(data);
  await logActivity(admin, 'create', 'departure', id, `${data.start_date} → ${data.end_date}`);
  if (guideIds?.length) await trekLead.setTripGuides(admin, id, guideIds);
  return { id };
}

async function updateDeparture(admin, id, body) {
  const data = cleanDeparture(body);
  const guideIds = trekLead.parseGuideIds(body.guide_ids); // undefined = not changed
  if (!Object.keys(data).length && guideIds === undefined) throw badRequest('Nothing to update');
  if (data.trip_code && (await dbops.isTripCodeTaken(data.trip_code, id))) {
    throw badRequest(`Trip code ${data.trip_code} is already used by another trip`);
  }

  if (!(await dbops.getDepartureForBooking(id))) throw notFound('Trip coordination not found');
  if (Object.keys(data).length) {
    await dbops.updateDeparture(id, data);
    await logActivity(admin, 'update', 'departure', id, Object.keys(data).join(', '));
  }
  await trekLead.setTripGuides(admin, id, guideIds);
  return { id };
}

module.exports = {
  getDepartures,
  getDeparture,
  createDeparture,
  updateDeparture,
};
