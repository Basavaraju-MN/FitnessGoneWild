// Batch Creation: a batch combines trip groups (Trip Coordination), also
// from different trips, that travel together, e.g. "Kudremukh – Saturday" and
// "Netravati – Saturday" in one bus. Its page shows all their customers in
// one list. A group is in one batch at most. Customers never see batches.
// A batch has its own guide(s) (they see its customers and add its expenses
// in the guide portal) and its own expenses (expenseManager.js).
// Tables: batches, batch_groups, batch_guides (made in trekLeadSchema.js).
const { executeQuery } = require('../../db/connection');
const { ensureSchema } = require('../trekLead/trekLeadSchema');
const { badRequest, notFound, logActivity } = require('../../utils/http');

const ACTIVE = "b.status IN ('confirmed','completed')";

const SQL = {
  // Every batch with its groups and totals (active bookings only)
  list: `
    SELECT bt.id, bt.name, bt.created_at,
           (SELECT GROUP_CONCAT(gd.name ORDER BY gd.name SEPARATOR ', ') FROM batch_guides bgd
              JOIN guides gd ON gd.id = bgd.guide_id WHERE bgd.batch_id = bt.id) AS guide_names,
           COUNT(DISTINCT bg.group_id) AS group_count,
           GROUP_CONCAT(DISTINCT CONCAT(COALESCE(d.trip_code, t.name), ' · ', tg.name) ORDER BY d.start_date, tg.sort_order SEPARATOR '||') AS group_labels,
           MIN(d.start_date) AS start_date, MAX(d.end_date) AS end_date,
           COALESCE(SUM(CASE WHEN ${ACTIVE} THEN b.people END), 0) AS people,
           COUNT(DISTINCT CASE WHEN ${ACTIVE} THEN b.id END) AS bookings,
           COALESCE(SUM(CASE WHEN ${ACTIVE} THEN b.amount END), 0) AS total_amount,
           COALESCE(SUM(CASE WHEN ${ACTIVE} THEN b.amount_paid END), 0) AS paid_amount,
           COALESCE(SUM(CASE WHEN ${ACTIVE} THEN b.balance_amount END), 0) AS pending_amount
    FROM batches bt
    LEFT JOIN batch_groups bg ON bg.batch_id = bt.id
    LEFT JOIN departure_groups tg ON tg.id = bg.group_id
    LEFT JOIN departures d ON d.id = tg.departure_id
    LEFT JOIN trips t ON t.id = d.trip_id
    LEFT JOIN bookings b ON b.trip_group_id = tg.id AND b.status <> 'transferred'
    GROUP BY bt.id
    ORDER BY MIN(d.start_date) IS NULL, MIN(d.start_date) DESC, bt.id DESC`,
  one: `
    SELECT bt.id, bt.name, bt.created_at,
           (SELECT GROUP_CONCAT(bgd.guide_id ORDER BY gd.name) FROM batch_guides bgd
              JOIN guides gd ON gd.id = bgd.guide_id WHERE bgd.batch_id = bt.id) AS guide_ids,
           (SELECT GROUP_CONCAT(CONCAT(gd.name, IF(gd.phone IS NULL OR gd.phone = '', '', CONCAT(' · ', gd.phone))) ORDER BY gd.name SEPARATOR ', ')
              FROM batch_guides bgd JOIN guides gd ON gd.id = bgd.guide_id WHERE bgd.batch_id = bt.id) AS guide_names
    FROM batches bt WHERE bt.id = ?`,
  knownGuides: 'SELECT id FROM guides WHERE id IN (?)',
  clearGuides: 'DELETE FROM batch_guides WHERE batch_id = ?',
  removeExpenses: 'DELETE FROM trip_expenses WHERE batch_id = ?',
  addGuides: 'INSERT INTO batch_guides (batch_id, guide_id) VALUES ?',
  // Groups that can be put in a batch: on upcoming trips, not in another batch
  // (exceptBatch: the batch being edited keeps its own)
  groups: `
    SELECT tg.id, tg.name, tg.departure_id, d.trip_code, d.start_date, d.end_date, t.name AS trip_name,
           bg.batch_id,
           COALESCE((SELECT SUM(b.people) FROM bookings b WHERE b.trip_group_id = tg.id AND ${ACTIVE}), 0) AS people
    FROM departure_groups tg
    JOIN departures d ON d.id = tg.departure_id
    JOIN trips t ON t.id = d.trip_id
    LEFT JOIN batch_groups bg ON bg.group_id = tg.id
    WHERE (bg.batch_id IS NULL OR bg.batch_id = ?)
      AND (d.end_date >= CURDATE() OR d.trip_status IN ('upcoming','ongoing') OR bg.batch_id = ?)
    ORDER BY d.start_date, t.name, tg.sort_order, tg.id`,
  batchGroups: `
    SELECT tg.id, tg.name, tg.departure_id, d.trip_code, d.start_date, d.end_date, t.name AS trip_name
    FROM batch_groups bg
    JOIN departure_groups tg ON tg.id = bg.group_id
    JOIN departures d ON d.id = tg.departure_id
    JOIN trips t ON t.id = d.trip_id
    WHERE bg.batch_id = ?
    ORDER BY d.start_date, t.name, tg.sort_order, tg.id`,
  // All customers of the batch's groups
  customers: `
    SELECT b.id, b.booking_ref, b.status, b.payment_status, b.people, b.trip_group_id,
           b.with_transport_people, b.without_transport_people, b.travel_mode,
           b.amount, b.amount_paid, b.balance_amount, b.payment_type, b.notes,
           c.id AS customer_id, c.name AS customer_name, c.phone AS customer_phone, c.email AS customer_email,
           p.name AS pickup_name, p.address AS pickup_address,
           tg.name AS group_name, d.id AS departure_id, d.trip_code, d.start_date, d.end_date, t.name AS trip_name
    FROM batch_groups bg
    JOIN departure_groups tg ON tg.id = bg.group_id
    JOIN bookings b ON b.trip_group_id = tg.id AND b.status <> 'transferred'
    JOIN customers c ON c.id = b.customer_id
    JOIN departures d ON d.id = b.departure_id
    JOIN trips t ON t.id = d.trip_id
    LEFT JOIN pickup_points p ON p.id = b.pickup_point_id
    WHERE bg.batch_id = ?
    ORDER BY b.status = 'cancelled', p.sort_order, c.name`,
  existingGroups: 'SELECT tg.id, tg.name, bg.batch_id, d.trip_code, t.name AS trip_name FROM departure_groups tg JOIN departures d ON d.id = tg.departure_id JOIN trips t ON t.id = d.trip_id LEFT JOIN batch_groups bg ON bg.group_id = tg.id WHERE tg.id IN (?)',
  sameName: 'SELECT id FROM batches WHERE name = ? AND id <> ?',
  insert: 'INSERT INTO batches (name, created_by) VALUES (?, ?)',
  rename: 'UPDATE batches SET name = ? WHERE id = ?',
  clearGroups: 'DELETE FROM batch_groups WHERE batch_id = ?',
  addGroups: 'INSERT INTO batch_groups (batch_id, group_id) VALUES ?',
  remove: 'DELETE FROM batches WHERE id = ?',
};

const cleanName = (value) => String(value ?? '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);

// "3,5" or [3, 5] -> [3, 5]
const idsFrom = (value) => [...new Set((Array.isArray(value) ? value : String(value ?? '').split(','))
  .map(Number).filter((n) => Number.isInteger(n) && n > 0))];

const groupLabel = (g) => `${g.trip_code || g.trip_name} · ${g.name}`;

// The batch's guides (undefined = leave as they are)
async function setGuides(batchId, value) {
  if (value === undefined) return false;
  const wanted = idsFrom(value);
  const known = wanted.length ? new Set((await executeQuery(SQL.knownGuides, [wanted])).map((r) => Number(r.id))) : new Set();
  await executeQuery(SQL.clearGuides, [batchId]);
  const ids = wanted.filter((id) => known.has(id));
  if (ids.length) await executeQuery(SQL.addGuides, [ids.map((id) => [batchId, id])]);
  return true;
}

async function listBatches() {
  await ensureSchema();
  const rows = await executeQuery(SQL.list);
  return rows.map((r) => ({ ...r, group_labels: r.group_labels ? r.group_labels.split('||') : [] }));
}

/** Groups to choose from (upcoming trips, not in another batch) */
async function batchableGroups(exceptBatchId) {
  await ensureSchema();
  const id = Number(exceptBatchId) || 0;
  return executeQuery(SQL.groups, [id, id]);
}

async function getBatch(id) {
  await ensureSchema();
  const [batch] = await executeQuery(SQL.one, [Number(id)]);
  if (!batch) throw notFound('Batch not found');
  const [groups, customers] = await Promise.all([
    executeQuery(SQL.batchGroups, [batch.id]),
    executeQuery(SQL.customers, [batch.id]),
  ]);
  // Each customer's co-travellers (shown in the Excel export)
  const travellers = await require('../booking/travellers').travellersOf(customers.map((c) => c.id)).catch(() => new Map());
  return { ...batch, groups, customers: await require('../booking/party').withParties(customers.map((c) => ({ ...c, travellers: travellers.get(c.id) || [] }))) };
}

// Checks the chosen groups: they exist and are not in another batch
async function checkGroups(groupIds, batchId) {
  if (!groupIds.length) throw badRequest('Choose at least one group for the batch');
  const found = await executeQuery(SQL.existingGroups, [groupIds]);
  if (found.length !== groupIds.length) throw badRequest('A chosen group no longer exists. Close this and try again.');
  const taken = found.filter((g) => g.batch_id && Number(g.batch_id) !== Number(batchId));
  if (taken.length) throw badRequest(`Already in another batch: ${taken.map(groupLabel).join(', ')}`);
  return found;
}

async function createBatch(admin, body = {}) {
  await ensureSchema();
  const name = cleanName(body.name);
  if (!name) throw badRequest('Enter the batch name');
  if ((await executeQuery(SQL.sameName, [name, 0])).length) throw badRequest(`There is already a batch called ${name}`);
  const groupIds = idsFrom(body.group_ids);
  const groups = await checkGroups(groupIds, 0);

  const { insertId } = await executeQuery(SQL.insert, [name, admin?.id || null]);
  await executeQuery(SQL.addGroups, [groupIds.map((g) => [insertId, g])]);
  await setGuides(insertId, body.guide_ids);
  await logActivity(admin, 'create', 'batch', insertId, `${name}: ${groups.map(groupLabel).join(', ')}`);
  return { id: insertId };
}

async function updateBatch(admin, id, body = {}) {
  await ensureSchema();
  const [batch] = await executeQuery(SQL.one, [Number(id)]);
  if (!batch) throw notFound('Batch not found');

  const changes = [];
  if (body.name !== undefined) {
    const name = cleanName(body.name);
    if (!name) throw badRequest('Enter the batch name');
    if ((await executeQuery(SQL.sameName, [name, batch.id])).length) throw badRequest(`There is already a batch called ${name}`);
    if (name !== batch.name) {
      await executeQuery(SQL.rename, [name, batch.id]);
      changes.push(`name → ${name}`);
    }
  }
  if (body.group_ids !== undefined) {
    const groupIds = idsFrom(body.group_ids);
    const groups = await checkGroups(groupIds, batch.id);
    await executeQuery(SQL.clearGroups, [batch.id]);
    await executeQuery(SQL.addGroups, [groupIds.map((g) => [batch.id, g])]);
    changes.push(`groups: ${groups.map(groupLabel).join(', ')}`);
  }
  if (await setGuides(batch.id, body.guide_ids)) changes.push('guides');
  if (changes.length) await logActivity(admin, 'update', 'batch', batch.id, `${batch.name}: ${changes.join(' · ')}`);
  return { id: batch.id };
}

// The batch goes; its groups and customers stay on their trips
async function deleteBatch(admin, id) {
  await ensureSchema();
  const [batch] = await executeQuery(SQL.one, [Number(id)]);
  if (!batch) throw notFound('Batch not found');
  await executeQuery(SQL.clearGroups, [batch.id]);
  await executeQuery(SQL.clearGuides, [batch.id]);
  await executeQuery(SQL.removeExpenses, [batch.id]);
  await executeQuery(SQL.remove, [batch.id]);
  await logActivity(admin, 'delete', 'batch', batch.id, batch.name);
  return { id: batch.id };
}

module.exports = { listBatches, batchableGroups, getBatch, createBatch, updateBatch, deleteBatch };
