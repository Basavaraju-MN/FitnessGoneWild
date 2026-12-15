import { useEffect, useState } from 'react';

import { api, useApi, useDataChange } from '../api';
import { useAdmin } from '../context';
import { date, label, money, whatsappLink } from '../format';
import DataTable from '../components/DataTable';
import { FormModal, PageHead, Pill, Stats, useToast } from '../components/ui';
import { BookingDetailModal, PaymentModal } from '../components/booking';
import PartyTag from '../components/PartyTag';
import { exportBatchExcel } from '../exportTripExcel';
import TripExpenses from '../components/TripExpenses';

/**
 * Batch Creation: combine trip groups (Trip Coordination → Trip groups),
 * also of different trips, that travel together, e.g. "Kudremukh – Saturday"
 * and "Netravati – Saturday" in one bus. A batch shows all their customers
 * in one list. A group can be in one batch at a time. A batch has its own
 * guide(s) (they see its customers in the guide portal and add expenses) and
 * its own expenses and profit / loss.
 */

const dates = (start, end) => (start ? `${date(start)}${end && end !== start ? ` → ${date(end)}` : ''}` : '—');
const groupOption = (g) => ({
  value: g.id,
  label: `${g.trip_code || g.trip_name} · ${g.name} · ${dates(g.start_date, g.end_date)} · ${Number(g.people) || 0} people${g.trip_code ? ` (${g.trip_name})` : ''}`,
});

// Create / edit: name and the groups (only groups not in another batch)
function BatchForm({ batch, onClose, onSaved }) {
  const toast = useToast();
  const { lookups } = useAdmin();
  const [groups, setGroups] = useState(null);

  useEffect(() => {
    api(`/batches/groups${batch ? `?batch_id=${batch.id}` : ''}`)
      .then(({ data }) => setGroups(data || []))
      .catch((error) => {
        toast(error.message, 'error');
        onClose();
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [batch?.id]);

  if (!groups) return null;

  return (
    <FormModal
      wide
      title={batch ? `Edit batch ${batch.name}` : 'Create batch'}
      submitLabel={batch ? 'Save' : 'Create batch'}
      initial={batch ? { name: batch.name, group_ids: (batch.groups || []).map((g) => String(g.id)), guide_ids: batch.guide_ids || '' } : {}}
      fields={[
        { name: 'name', label: 'Batch name', required: true, full: true, placeholder: 'Saturday Bus – 13 Dec', hint: 'e.g. the bus or the day: Saturday Bus 1, Sunday Tempo…' },
        {
          name: 'group_ids', label: 'Groups in this batch', type: 'multiselect', full: true, required: true,
          placeholder: 'Choose a group…', addPlaceholder: 'Add another group…',
          options: groups.map(groupOption),
          hint: groups.length
            ? 'Groups of upcoming trips (Trip Coordination → Trip groups). Combine groups of different trips that travel together. A group already in another batch is not listed.'
            : 'No groups to choose. First split a trip\'s customers into groups in Trip Coordination → Trip groups.',
        },
        {
          // The batch's guides: with a login they see its customers and add its expenses
          name: 'guide_ids', label: 'Guides of this batch', type: 'multiselect', full: true,
          placeholder: 'Choose a guide…', addPlaceholder: 'Add another guide…',
          options: (lookups?.guides || []).map((g) => ({ value: g.id, label: `${g.name}${Number(g.has_login) ? ' 🔑' : ''}` })),
          hint: (lookups?.guides || []).length
            ? '🔑 = has a login: sees this batch\'s customers in the guide portal, collects balances and adds expenses.'
            : 'No guides yet. Add them on the Guides screen.',
        },
      ]}
      onClose={onClose}
      onSubmit={async (values) => {
        const body = { name: values.name, group_ids: values.group_ids || [], guide_ids: values.guide_ids || [] };
        const { data } = batch
          ? await api(`/batches/${batch.id}`, { method: 'PUT', body })
          : await api('/batches', { method: 'POST', body });
        toast(batch ? `Batch ${values.name} saved` : `Batch ${values.name} created`);
        onSaved(data?.id || batch?.id);
      }}
    />
  );
}

export default function Batches() {
  const toast = useToast();
  const { data, loading, error, reload } = useApi('/batches');
  const [openId, setOpenId] = useState(null);
  const [batch, setBatch] = useState(null);
  const [form, setForm] = useState(null); // 'new' | the batch being edited
  const [openBookingId, setOpenBookingId] = useState(null);
  const [payingBooking, setPayingBooking] = useState(null);

  const loadBatch = async (id = openId) => {
    if (!id) return setBatch(null);
    try {
      const { data: one } = await api(`/batches/${id}`);
      setBatch(one);
    } catch (err) {
      toast(err.message, 'error');
      setBatch(null);
    }
    return undefined;
  };
  useEffect(() => {
    loadBatch(openId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId]);
  useDataChange(() => openId && loadBatch(openId)); // new booking / payment: update the open batch

  const refresh = () => {
    reload();
    loadBatch();
  };

  const removeBatch = async (row) => {
    if (!window.confirm(`Delete the batch ${row.name}? Its groups and customers stay on their trips.`)) return;
    try {
      await api(`/batches/${row.id}`, { method: 'DELETE' });
      toast(`Batch ${row.name} deleted`);
      if (openId === row.id) setOpenId(null);
      reload();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const active = (batch?.customers || []).filter((c) => c.status !== 'cancelled');
  const sum = (key) => active.reduce((s, c) => s + Number(c[key] || 0), 0);

  return (
    <>
      <PageHead
        title="Batch Creation"
        subtitle="Combine trip groups (also of different trips) that travel together, e.g. one bus. See all their customers in one list."
      >
        <button type="button" className="btn" onClick={() => setForm('new')}>＋ Create batch</button>
      </PageHead>

      <DataTable
        title="Batches"
        rows={data}
        loading={loading}
        error={error}
        searchPlaceholder="Search batches…"
        emptyText="No batches yet. Create one from the trip groups of Trip Coordination."
        initialSort={{ key: 'start_date', dir: 'desc' }}
        onRowClick={(r) => setOpenId(r.id)}
        columns={[
          { key: 'name', label: 'Batch', render: (r) => <b>{r.name}</b> },
          {
            key: 'group_labels', label: 'Groups', sortable: false,
            render: (r) => (r.group_labels.length
              ? <div className="batch-chips">{r.group_labels.map((g) => <span key={g} className="batch-chip">{g}</span>)}</div>
              : <span className="muted">No groups</span>),
            csv: (r) => r.group_labels.join(', '),
          },
          { key: 'guide_names', label: 'Guides', render: (r) => r.guide_names || <span className="muted">No guide</span>, csv: (r) => r.guide_names || '' },
          { key: 'start_date', label: 'Travel dates', render: (r) => dates(r.start_date, r.end_date), csv: (r) => dates(r.start_date, r.end_date) },
          { key: 'people', label: 'People' },
          { key: 'bookings', label: 'Bookings' },
          { key: 'paid_amount', label: 'Collected', render: (r) => money(r.paid_amount) },
          { key: 'pending_amount', label: 'Pending', render: (r) => (Number(r.pending_amount) > 0 ? <b>{money(r.pending_amount)}</b> : money(0)) },
          {
            key: 'actions', label: '', sortable: false, export: false,
            render: (r) => (
              <div className="row-actions" onClick={(e) => e.stopPropagation()}>
                <button type="button" className="btn small" onClick={() => setOpenId(r.id)}>Open</button>
                <button type="button" className="btn alt small" onClick={async () => {
                  const { data: one } = await api(`/batches/${r.id}`);
                  setForm(one);
                }}
                >
                  Edit
                </button>
                <button type="button" className="btn alt small danger-text" onClick={() => removeBatch(r)}>Delete</button>
              </div>
            ),
          },
        ]}
      />

      {batch && (
        <section className="batch-detail">
          <div className="batch-detail-head">
            <div>
              <h2>{batch.name}</h2>
              <p className="batch-guides">🧭 Guides: {batch.guide_names || <span className="muted">not assigned yet (Edit batch)</span>}</p>
              <div className="batch-chips">
                {batch.groups.map((g) => (
                  <span key={g.id} className="batch-chip" title={g.trip_name}>
                    {g.trip_code || g.trip_name} · {g.name} · {dates(g.start_date, g.end_date)}
                  </span>
                ))}
              </div>
            </div>
            <div className="row-actions">
              <button type="button" className="btn alt" onClick={() => setForm(batch)}>Edit batch</button>
              <button
                type="button"
                className="btn alt"
                disabled={!active.length}
                onClick={() => exportBatchExcel(batch).catch((err) => toast(`Export failed: ${err.message}`, 'error'))}
              >
                Export Excel
              </button>
              <button type="button" className="btn alt" onClick={() => setOpenId(null)}>Close</button>
            </div>
          </div>

          <Stats
            items={[
              ['People', sum('people'), `${active.length} bookings`],
              ['Trip total', money(sum('amount')), 'incl. GST'],
              ['Collected', money(sum('amount_paid')), 'Online + offline'],
              ['Pending', money(sum('balance_amount')), `${active.filter((c) => Number(c.balance_amount) > 0).length} with balance`],
            ]}
          />

          <DataTable
            title="Customers in this batch"
            rows={batch.customers}
            searchPlaceholder="Search customers…"
            exportName={`${batch.name.replace(/[^A-Za-z0-9_-]+/g, '-')}-customers.csv`}
            emptyText="No customers in these groups yet. Put customers in the groups in Trip Coordination."
            initialSort={{ key: 'pickup_name', dir: 'asc' }}
            columns={[
              { key: 'customer_name', label: 'Customer', render: (r) => <><b>{r.customer_name}</b><PartyTag row={r} /></> },
              { key: 'customer_phone', label: 'Phone', render: (r) => <a className="link" href={whatsappLink(r.customer_phone)} target="_blank" rel="noreferrer">{r.customer_phone}</a>, csv: (r) => r.customer_phone },
              { key: 'trip_name', label: 'Trip', render: (r) => <>{r.trip_code ? <b>{r.trip_code}</b> : null} {r.trip_name}</>, csv: (r) => `${r.trip_code ? `${r.trip_code} ` : ''}${r.trip_name}` },
              { key: 'group_name', label: 'Group' },
              { key: 'booking_ref', label: 'Booking', render: (r) => <button type="button" className="link" onClick={() => setOpenBookingId(r.id)}>{r.booking_ref}</button>, csv: (r) => r.booking_ref },
              { key: 'people', label: 'People' },
              { key: 'travel_mode', label: 'Transport', render: (r) => label(r.travel_mode) || '—', csv: (r) => label(r.travel_mode) },
              { key: 'pickup_name', label: 'Pickup', render: (r) => r.pickup_name || 'Self' },
              { key: 'amount', label: 'Total', render: (r) => money(r.amount) },
              { key: 'amount_paid', label: 'Paid', render: (r) => money(r.amount_paid) },
              { key: 'balance_amount', label: 'Pending', render: (r) => <b>{money(r.balance_amount)}</b> },
              { key: 'status', label: 'Status', render: (r) => (r.status === 'cancelled' ? <Pill value="cancelled" /> : <Pill value={r.payment_status} />) },
              {
                key: 'actions', label: '', sortable: false, export: false,
                render: (r) => (Number(r.balance_amount) > 0 && r.status !== 'cancelled'
                  ? <button type="button" className="btn small" onClick={() => setPayingBooking(r)}>Collect balance</button>
                  : null),
              },
            ]}
          />

          {/* The batch's expenses and profit / loss (guides' expenses wait for approval) */}
          <TripExpenses key={`batch-exp-${batch.id}`} batchId={batch.id} mode="office" onChanged={reload} />
        </section>
      )}

      {form && (
        <BatchForm
          batch={form === 'new' ? null : form}
          onClose={() => setForm(null)}
          onSaved={(id) => {
            setForm(null);
            reload();
            if (id === openId) loadBatch(id);
            else setOpenId(id);
          }}
        />
      )}

      {openBookingId && <BookingDetailModal bookingId={openBookingId} onClose={() => setOpenBookingId(null)} onChanged={refresh} />}

      {payingBooking && (
        <PaymentModal
          booking={payingBooking}
          onClose={() => setPayingBooking(null)}
          onSaved={() => {
            setPayingBooking(null);
            refresh();
          }}
        />
      )}
    </>
  );
}
