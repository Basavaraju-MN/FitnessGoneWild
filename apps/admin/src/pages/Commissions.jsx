import { useEffect, useState } from 'react';

import { api, useApi } from '../api';
import { date, label, money, today } from '../format';
import DataTable from '../components/DataTable';
import { FormModal, PageHead, Pill, Stats, useToast } from '../components/ui';
import { BookingDetailModal } from '../components/booking';

/**
 * Guide Commissions: whoever brings customers — a trek lead / guide or anyone
 * of the team (admin, sales, operations) — gets a commission on those bookings
 * ("Referred by" in the Bookings list). Here the office sees what each person
 * is owed, sets their usual rate, and pays them now and then: choose the
 * pending bookings → one payout (date, UPI / cash, reference).
 * A payout entered by mistake can be undone (its bookings are pending again).
 * The guide sees the same in the guide portal (My Referrals).
 */

const PAYOUT_METHODS = [
  { value: 'upi', label: 'UPI' },
  { value: 'cash', label: 'Cash' },
  { value: 'bank_transfer', label: 'Bank transfer' },
  { value: 'other', label: 'Other' },
];

export default function Commissions() {
  const { data, loading, error, reload } = useApi('/commissions');
  const [personKey, setPersonKey] = useState(null);
  const rows = data || [];
  const sum = (key) => rows.reduce((s, g) => s + Number(g[key] || 0), 0);

  return (
    <>
      <PageHead
        title="Guide Commissions"
        subtitle="Commission for the bookings trek leads and the team bring. Choose “Referred by” in the Bookings list; pay the pending ones here now and then."
      />
      <Stats
        items={[
          ['To pay', money(sum('pending_amount')), `${sum('pending_bookings')} booking${sum('pending_bookings') === 1 ? '' : 's'} pending`],
          ['Paid so far', money(sum('paid_amount')), 'all payouts'],
          ['People with pending', rows.filter((g) => Number(g.pending_amount) > 0).length, 'to settle'],
        ]}
      />
      <DataTable
        title="Trek leads and team"
        rows={rows}
        rowKey="key"
        loading={loading}
        error={error}
        onRowClick={(r) => setPersonKey(r.key)}
        selectedKey={personKey}
        exportName="guide-commissions.csv"
        emptyText="No guides yet. Add them on the Guides screen."
        initialSort={{ key: 'pending_amount', dir: 'desc' }}
        columns={[
          { key: 'name', label: 'Name', render: (r) => <><b>{r.name}</b>{!Number(r.is_active) && <span className="muted"> (inactive)</span>}</> },
          { key: 'role_label', label: 'Role' },
          { key: 'rate_text', label: 'Usual rate', render: (r) => r.rate_text || <span className="muted">Not set</span>, csv: (r) => r.rate_text || '' },
          { key: 'total_bookings', label: 'Bookings brought' },
          { key: 'pending_bookings', label: 'Pending bookings' },
          { key: 'pending_people', label: 'People' },
          { key: 'pending_amount', label: 'To pay', render: (r) => (Number(r.pending_amount) > 0 ? <b className="commission-due">{money(r.pending_amount)}</b> : money(0)) },
          { key: 'paid_amount', label: 'Paid so far', render: (r) => money(r.paid_amount) },
          { key: 'last_paid_on', label: 'Last payout', render: (r) => (r.last_paid_on ? date(r.last_paid_on) : '—') },
        ]}
      />
      {personKey && <PersonCommissions key={personKey} personKey={personKey} onClose={() => setPersonKey(null)} onChanged={reload} />}
    </>
  );
}

// One person: pending bookings to pay (tick and pay), paid ones, payouts
function PersonCommissions({ personKey, onClose, onChanged }) {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [picked, setPicked] = useState(new Set());
  const [paying, setPaying] = useState(false);
  const [editingRate, setEditingRate] = useState(false);
  const [openBookingId, setOpenBookingId] = useState(null);

  const load = () => api(`/commissions/people/${personKey}`)
    .then(({ data: one }) => {
      setData(one);
      // Everything pending is ticked to start with
      setPicked(new Set(one.bookings.filter((b) => b.commission_status === 'pending').map((b) => b.id)));
    })
    .catch((err) => toast(err.message, 'error'));
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [personKey]);
  const changed = () => { load(); onChanged(); };

  if (!data) return null;
  const { person: guide, totals } = data;
  const pending = data.bookings.filter((b) => b.commission_status === 'pending');
  const done = data.bookings.filter((b) => b.commission_status !== 'pending');
  const chosen = pending.filter((b) => picked.has(b.id));
  const chosenAmount = chosen.reduce((s, b) => s + Number(b.guide_commission || 0), 0);
  const toggle = (id) => setPicked((now) => {
    const next = new Set(now);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const allPicked = pending.length > 0 && chosen.length === pending.length;

  const undo = async (p) => {
    if (!window.confirm(`Undo the payout of ${money(p.amount)} on ${date(p.paid_on)}? Its ${p.bookings_count} booking(s) become pending again.`)) return;
    try {
      await api(`/commission-payouts/${p.id}`, { method: 'DELETE' });
      toast('Payout undone');
      changed();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const bookingCols = (withTick) => [
    ...(withTick ? [{
      key: 'pick', label: (
        <input
          type="checkbox"
          aria-label="Choose all"
          checked={allPicked}
          onChange={() => setPicked(allPicked ? new Set() : new Set(pending.map((b) => b.id)))}
          onClick={(e) => e.stopPropagation()}
        />
      ),
      sortable: false, export: false,
      render: (r) => <input type="checkbox" aria-label={`Pay ${r.booking_ref}`} checked={picked.has(r.id)} onChange={() => toggle(r.id)} onClick={(e) => e.stopPropagation()} />,
    }] : []),
    { key: 'booking_ref', label: 'Booking', render: (r) => <b>{r.booking_ref}</b> },
    { key: 'customer_name', label: 'Customer' },
    { key: 'trip_name', label: 'Trip' },
    { key: 'start_date', label: 'Travel date', render: (r) => (r.start_date ? date(r.start_date) : '—') },
    { key: 'people', label: 'People' },
    { key: 'amount', label: 'Booking total', render: (r) => money(r.amount) },
    { key: 'payment_status', label: 'Customer paid', render: (r) => <Pill value={r.payment_status} /> },
    { key: 'guide_commission', label: 'Commission', render: (r) => <b>{money(r.guide_commission)}</b> },
    ...(withTick ? [] : [{
      key: 'commission_status', label: 'Commission',
      render: (r) => (r.commission_status === 'paid' ? `Paid ${date(r.commission_paid_on)}` : 'Cancelled booking (not paid)'),
      csv: (r) => (r.commission_status === 'paid' ? `Paid ${date(r.commission_paid_on)}` : 'Cancelled'),
    }]),
  ];

  return (
    <section className="card commission-guide">
      <div className="cardhead">
        <div>
          <h2>{guide.name} <span className="muted">· {guide.role_label}</span></h2>
          <p>
            Usual rate: {guide.rate_text || 'not set'} ·{' '}
            <button type="button" className="linklike" onClick={() => setEditingRate(true)}>Change rate</button>
          </p>
        </div>
        <button type="button" className="btn alt" onClick={onClose}>Close</button>
      </div>

      <Stats
        items={[
          ['To pay', money(totals.pending_amount), `${totals.pending_bookings} booking${totals.pending_bookings === 1 ? '' : 's'}`],
          ['Paid', money(totals.paid_amount), `${totals.paid_bookings} booking${totals.paid_bookings === 1 ? '' : 's'}`],
          ['Earned in all', money(totals.earned_amount), `${totals.people} people brought`],
        ]}
      />

      <DataTable
        title="Pending commission"
        subtitle="Tick the bookings to pay now (all are ticked), then Pay."
        rows={pending}
        columns={bookingCols(true)}
        onRowClick={(r) => setOpenBookingId(r.id)}
        exportName={`${guide.name.replace(/[^A-Za-z0-9_-]+/g, '-')}-pending-commission.csv`}
        emptyText="Nothing pending: every booking they brought is paid."
        initialSort={{ key: 'start_date', dir: 'asc' }}
        pageSize={25}
        actions={(
          <button type="button" className="btn" disabled={!chosen.length} onClick={() => setPaying(true)}>
            Pay {money(chosenAmount)}{chosen.length ? ` (${chosen.length})` : ''}
          </button>
        )}
      />

      <DataTable
        title="Payouts"
        rows={data.payouts}
        exportName={`${guide.name.replace(/[^A-Za-z0-9_-]+/g, '-')}-payouts.csv`}
        emptyText="No payouts yet."
        initialSort={{ key: 'paid_on', dir: 'desc' }}
        columns={[
          { key: 'paid_on', label: 'Paid on', render: (r) => date(r.paid_on) },
          { key: 'amount', label: 'Amount', render: (r) => <b>{money(r.amount)}</b> },
          { key: 'bookings_count', label: 'Bookings' },
          { key: 'booking_refs', label: 'Booking IDs', render: (r) => <span className="muted">{r.booking_refs || '—'}</span> },
          { key: 'method', label: 'How', render: (r) => label(r.method) },
          { key: 'reference', label: 'Reference', render: (r) => r.reference || '—' },
          { key: 'note', label: 'Note', render: (r) => r.note || '—' },
          { key: 'created_by_name', label: 'By', render: (r) => r.created_by_name || '—' },
          { key: 'undo', label: '', sortable: false, export: false, render: (r) => <button type="button" className="btn alt small" onClick={(e) => { e.stopPropagation(); undo(r); }}>Undo</button> },
        ]}
      />

      {done.length > 0 && (
        <DataTable
          title="Paid and cancelled bookings"
          rows={done}
          columns={bookingCols(false)}
          onRowClick={(r) => setOpenBookingId(r.id)}
          emptyText="—"
          initialSort={{ key: 'start_date', dir: 'desc' }}
        />
      )}

      {paying && (
        <FormModal
          title={`Pay ${guide.name} ${money(chosenAmount)}`}
          submitLabel={`Save payout of ${money(chosenAmount)}`}
          initial={{ paid_on: today(), method: 'upi' }}
          fields={[
            { name: 'summary', label: 'Bookings', type: 'info', full: true, text: `${chosen.length} booking${chosen.length === 1 ? '' : 's'}: ${chosen.map((b) => `${b.booking_ref} (${money(b.guide_commission)})`).join(', ')}` },
            { name: 'paid_on', label: 'Paid on', type: 'date', required: true },
            { name: 'method', label: 'How', type: 'select', options: PAYOUT_METHODS, required: true },
            { name: 'reference', label: 'Reference (optional)', placeholder: 'UPI / transaction ID' },
            { name: 'note', label: 'Note (optional)', full: true },
          ]}
          onClose={() => setPaying(false)}
          onSubmit={async (values) => {
            await api(`/commissions/people/${guide.key}/payouts`, {
              method: 'POST',
              body: { ...values, booking_ids: chosen.map((b) => b.id) },
            });
            toast(`Payout of ${money(chosenAmount)} saved`);
            setPaying(false);
            changed();
          }}
        />
      )}

      {editingRate && (
        <FormModal
          title={`Commission rate · ${guide.name}`}
          initial={{ commission_type: guide.commission_type || 'per_person', commission_value: guide.commission_value ?? '' }}
          fields={[
            {
              name: 'commission_type', label: 'Commission', type: 'select', required: true,
              options: [
                { value: 'per_person', label: '₹ per person' },
                { value: 'percent', label: '% of the trip amount (without GST)' },
              ],
            },
            {
              name: 'commission_value', label: 'Rate', type: 'number', min: 0, step: '0.01',
              hint: 'The usual commission: filled in when “Referred by” is set to this person in the Bookings list (it can be changed on each booking with ✎). Empty = no usual rate.',
            },
          ]}
          onClose={() => setEditingRate(false)}
          onSubmit={async (values) => {
            await api(`/commissions/people/${guide.key}/rate`, { method: 'PUT', body: values });
            toast('Commission rate saved');
            setEditingRate(false);
            changed();
          }}
        />
      )}

      {openBookingId && <BookingDetailModal bookingId={openBookingId} onClose={() => setOpenBookingId(null)} onChanged={changed} />}
    </section>
  );
}
