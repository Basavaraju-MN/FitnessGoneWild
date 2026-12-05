// Trip groups (Trip Coordination): the office's own split of ONE trip date
// (same trip code), e.g. "Saturday" and "Sunday", or "Bus 1" and "Bus 2".
// Each group has its own vehicle and guide(s); each customer (booking) can be
// put in one group. Customers book as usual and never see the groups.
// A guide who is only on a group sees just that group's customers in the
// guide portal (trekLeadManager.js). Tables: departure_groups,
// departure_group_guides, bookings.trip_group_id (made in trekLeadSchema.js).
const { executeQuery } = require('../../db/connection');
const { ensureSchema } = require('../trekLead/trekLeadSchema');
const { badRequest, notFound, logActivity } = require('../../utils/http');

const SQL = {
  list: `
    SELECT tg.id, tg.departure_id, tg.name, tg.vehicle, tg.notes, tg.sort_order,
           (SELECT GROUP_CONCAT(tgg.guide_id ORDER BY g.name) FROM departure_group_guides tgg
              JOIN guides g ON g.id = tgg.guide_id WHERE tgg.group_id = tg.id) AS guide_ids,
           (SELECT GROUP_CONCAT(CONCAT(g.name, IF(g.phone IS NULL OR g.phone = '', '', CONCAT(' · ', g.phone))) ORDER BY g.name SEPARATOR ', ')
              FROM departure_group_guides tgg JOIN guides g ON g.id = tgg.guide_id WHERE tgg.group_id = tg.id) AS guide_names,
           COALESCE((SELECT SUM(b.people) FROM bookings b WHERE b.trip_group_id = tg.id AND b.status IN ('confirmed','completed')), 0) AS people,
           COALESCE((SELECT COUNT(*) FROM bookings b WHERE b.trip_group_id = tg.id AND b.status IN ('confirmed','completed')), 0) AS bookings
    FROM departure_groups tg
    WHERE tg.departure_id = ?
    ORDER BY tg.sort_order, tg.id`,
  one: 'SELECT id, departure_id, name FROM departure_groups WHERE id = ?',
  departure: 'SELECT id FROM departures WHERE id = ?',
  sameName: 'SELECT id FROM departure_groups WHERE departure_id = ? AND name = ? AND id <> ?',
  nextOrder: 'SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM departure_groups WHERE departure_id = ?',
  insert: 'INSERT INTO departure_groups SET ?',
  update: 'UPDATE departure_groups SET ? WHERE id = ?',
  remove: 'DELETE FROM departure_groups WHERE id = ?',
  unassign: 'UPDATE bookings SET trip_group_id = NULL WHERE trip_group_id = ?',
  leaveBatch: 'DELETE FROM batch_groups WHERE group_id = ?',
  clearGuides: 'DELETE FROM departure_group_guides WHERE group_id = ?',
  addGuides: 'INSERT INTO departure_group_guides (group_id, guide_id) VALUES ?',
  knownGuides: 'SELECT id FROM guides WHERE id IN (?)',
};

const text = (value, max) => String(value ?? '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max) || null;

// "3,5" or [3, 5] -> [3, 5]; undefined = leave the guides as they are
function guideIdsFrom(value) {
  if (value === undefined) return undefined;
  const list = Array.isArray(value) ? value : String(value ?? '').split(',');
  return [...new Set(list.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
}

async function setGuides(groupId, wanted) {
  if (wanted === undefined) return;
  const known = wanted.length ? new Set((await executeQuery(SQL.knownGuides, [wanted])).map((r) => Number(r.id))) : new Set();
  const ids = wanted.filter((id) => known.has(id));
  await executeQuery(SQL.clearGuides, [groupId]);
  if (ids.length) await executeQuery(SQL.addGuides, [ids.map((id) => [groupId, id])]);
}

function cleanGroup(body, { creating }) {
  const data = {};
  if (creating || body.name !== undefined) {
    data.name = text(body.name, 60);
    if (!data.name) throw badRequest('Enter the group name, e.g. Saturday');
  }
  if (body.vehicle !== undefined) data.vehicle = text(body.vehicle, 150);
  if (body.notes !== undefined) data.notes = text(body.notes, 300);
  return data;
}

/** The groups of a trip date, with their guides and people */
async function listGroups(departureId) {
  await ensureSchema();
  return executeQuery(SQL.list, [departureId]);
}

async function createGroup(admin, departureId, body = {}) {
  await ensureSchema();
  const id = Number(departureId);
  if (!(await executeQuery(SQL.departure, [id])).length) throw notFound('Trip coordination not found');
  const data = cleanGroup(body, { creating: true });
  if ((await executeQuery(SQL.sameName, [id, data.name, 0])).length) throw badRequest(`This trip already has a group called ${data.name}`);
  const [{ n }] = await executeQuery(SQL.nextOrder, [id]);
  const { insertId } = await executeQuery(SQL.insert, [{ ...data, departure_id: id, sort_order: n }]);
  await setGuides(insertId, guideIdsFrom(body.guide_ids));
  await logActivity(admin, 'create', 'trip_group', insertId, `${data.name} (trip ${id})${data.vehicle ? ` · ${data.vehicle}` : ''}`);
  return { id: insertId };
}

async function updateGroup(admin, groupId, body = {}) {
  await ensureSchema();
  const [group] = await executeQuery(SQL.one, [groupId]);
  if (!group) throw notFound('Group not found');
  const data = cleanGroup(body, { creating: false });
  if (data.name && (await executeQuery(SQL.sameName, [group.departure_id, data.name, group.id])).length) {
    throw badRequest(`This trip already has a group called ${data.name}`);
  }
  if (Object.keys(data).length) await executeQuery(SQL.update, [data, group.id]);
  await setGuides(group.id, guideIdsFrom(body.guide_ids));
  await logActivity(admin, 'update', 'trip_group', group.id, `${data.name || group.name}: ${[...Object.keys(data), ...(body.guide_ids !== undefined ? ['guides'] : [])].join(', ')}`);
  return { id: group.id };
}

// The group goes; its customers stay on the trip without a group
async function deleteGroup(admin, groupId) {
  await ensureSchema();
  const [group] = await executeQuery(SQL.one, [groupId]);
  if (!group) throw notFound('Group not found');
  await executeQuery(SQL.unassign, [group.id]);
  await executeQuery(SQL.leaveBatch, [group.id]);
  await executeQuery(SQL.clearGuides, [group.id]);
  await executeQuery(SQL.remove, [group.id]);
  await logActivity(admin, 'delete', 'trip_group', group.id, `${group.name} (trip ${group.departure_id})`);
  return { id: group.id };
}

/** For saving a booking's group: the group id, checked to be on that trip date; null = none */
async function groupForBooking(value, departureId) {
  await ensureSchema();
  if (value === null || value === '' || value === undefined) return null;
  const [group] = await executeQuery(SQL.one, [Number(value)]);
  if (!group || Number(group.departure_id) !== Number(departureId)) throw badRequest('That group is not on this trip');
  return group.id;
}

module.exports = { listGroups, createGroup, updateGroup, deleteGroup, groupForBooking };
