import { useMemo, useState } from 'react';

import { useApi } from '../api';
import { useAdmin } from '../context';
import { exportBookingsExcel } from '../exportBookingsExcel';
import { date, dateTime, label, money } from '../format';
import DataTable from '../components/DataTable';
import { PageHead, Pill, Stats } from '../components/ui';
import { BookedVia, BookingDetailModal, NewBookingModal, PaymentModal, ReferredBySelect, SoldBySelect, bookedViaText, isOnlineBooking, referralText } from '../components/booking';
import { RowMenu, useInvoiceActions } from '../components/invoiceActions';
import { cameFromColumn } from '../components/CameFrom';

// onSoldBy: reload after "Sold by" is changed in the list
export const bookingColumns = (open, collect, invoice, onSoldBy) => [
  { key: 'booking_ref', label: 'Booking ID', render: (r) => <button className="link" onClick={() => open(r.id)}>{r.booking_ref}</button>, csv: (r) => r.booking_ref },
  // Online (website) or offline (entered in the admin)
  { key: 'booked_via', label: 'Booked via', sortValue: (r) => bookedViaText(r), render: (r) => <BookedVia booking={r} />, csv: (r) => bookedViaText(r) },
  { key: 'customer_name', label: 'Customer', render: (r) => <><b>{r.customer_name}</b><br /><span className="muted">{r.customer_phone}</span></>, csv: (r) => `${r.customer_name} (${r.customer_phone})` },
  { key: 'trip_name', label: 'Trip' },
  { key: 'trek_start_date', label: 'Travel date', render: (r) => date(r.trek_start_date) },
  { key: 'people', label: 'People' },
  { key: 'travel_mode', label: 'Transport', render: (r) => label(r.travel_mode) || '—', csv: (r) => label(r.travel_mode) },
  { key: 'pickup_name', label: 'Pickup' },
  { key: 'amount', label: 'Total', render: (r) => money(r.amount) },
  // Coupon the customer applied (website booking pop-up)
  {
    key: 'coupon_code', label: 'Coupon',
    render: (r) => (r.coupon_code ? <span className="coupon-tag" title={`−${money(r.discount_amount)} off the total (after GST)`}>{r.coupon_code}<small>−{money(r.discount_amount)}</small></span> : <span className="muted">—</span>),
    csv: (r) => (r.coupon_code ? `${r.coupon_code} (−${r.discount_amount})` : ''),
  },
  { key: 'amount_paid', label: 'Paid', render: (r) => money(r.amount_paid) },
  { key: 'balance_amount', label: 'Balance', render: (r) => (Number(r.balance_amount) > 0 ? <b>{money(r.balance_amount)}</b> : money(0)) },
  { key: 'payment_status', label: 'Payment', render: (r) => <Pill value={r.payment_status} /> },
  { key: 'status', label: 'Status', render: (r) => <Pill value={r.status} /> },
  { key: 'booked_at', label: 'Booked on', render: (r) => dateTime(r.booked_at) },
  // Where a website booking came from (Instagram ad, Google, ...)
  cameFromColumn,
  // Sales representative (admin only): chosen right here in the list
  {
    key: 'sold_by_name', label: 'Sold by',
    render: (r) => <SoldBySelect booking={r} onSaved={onSoldBy} />,
    csv: (r) => r.sold_by_name || '',
  },
  // Who brought the customer (trek lead or anyone of the team): chosen right
  // here; their commission is paid from Guide Commissions
  {
    key: 'referred_name', label: 'Referred by',
    render: (r) => <ReferredBySelect booking={r} onSaved={onSoldBy} />,
    sortValue: (r) => r.referred_name || '~',
    csv: (r) => referralText(r),
  },
  {
    key: 'actions', label: '', sortable: false, export: false,
    render: (r) => (
      <div className="row-actions">
        {collect && Number(r.balance_amount) > 0 && r.status !== 'cancelled' && (
          <button className="btn small" onClick={() => collect(r)}>Collect balance</button>
        )}
        {invoice && (
          <RowMenu
            items={[
              { icon: '🟢', label: invoice.busy === r.id ? 'Preparing invoice…' : 'Send invoice on WhatsApp', onClick: () => invoice.send(r), disabled: invoice.busy === r.id },
              { icon: '⬇', label: 'Download invoice (PDF)', onClick: () => invoice.download(r) },
              { icon: '🧾', label: 'View invoice', onClick: () => invoice.view(r) },
              { icon: '₹', label: 'Collect balance', onClick: () => collect(r), hidden: !collect || !(Number(r.balance_amount) > 0) || r.status === 'cancelled' },
              { icon: '↗', label: 'Open booking', onClick: () => open(r.id) },
              invoice.modeItem,
            ]}
          />
        )}
      </div>
    ),
  },
];

export default function Bookings() {
  const { data, loading, error, reload } = useApi('/bookings');
  const [openId, setOpenId] = useState(null);
  const [creating, setCreating] = useState(false);
  const [collecting, setCollecting] = useState(null);
  const [filter, setFilter] = useState('active');
  // All bookings, or only online (website) / offline (admin) ones
  const [via, setVia] = useState('all');
  const invoice = useInvoiceActions();
  const { lookups } = useAdmin();
  // Excel file name / title: what the list shows, e.g. "Bookings Online Balance due"
  const excelTitle = ['Bookings',
    via === 'online' ? 'Online' : via === 'offline' ? 'Offline' : '',
    { active: 'Active', balance: 'Balance due', cancelled: 'Cancelled', all: 'All' }[filter]]
    .filter(Boolean).join(' ');

  const rows = useMemo(() => {
    const list = (data || []).filter((b) => via === 'all' || (via === 'online') === isOnlineBooking(b));
    if (filter === 'active') return list.filter((b) => b.status !== 'cancelled');
    if (filter === 'balance') return list.filter((b) => b.status !== 'cancelled' && Number(b.balance_amount) > 0);
    if (filter === 'cancelled') return list.filter((b) => b.status === 'cancelled');
    return list;
  }, [data, filter, via]);

  const active = (data || []).filter((b) => b.status === 'confirmed' || b.status === 'completed');
  const sum = (key) => active.reduce((s, b) => s + Number(b[key] || 0), 0);

  return (
    <>
      <PageHead title="Bookings" subtitle="Website and offline bookings with payment status.">
        <button className="btn" onClick={() => setCreating(true)}>＋ New Booking</button>
      </PageHead>

      <Stats
        items={[
          ['Confirmed bookings', active.length, `${sum('people')} travellers · ${active.filter(isOnlineBooking).length} online · ${active.filter((b) => !isOnlineBooking(b)).length} offline`],
          ['Booking value', money(sum('amount')), 'Trip totals incl. GST'],
          ['Collected', money(sum('amount_paid')), 'Online + offline'],
          ['Balance due', money(sum('balance_amount')), `${active.filter((b) => Number(b.balance_amount) > 0).length} bookings`],
        ]}
      />

      <DataTable
        title="Booking List"
        rows={rows}
        loading={loading}
        error={error}
        exportExcel={(list) => exportBookingsExcel(list, { gstPercent: lookups?.gstPercent ?? 5, title: excelTitle })}
        searchPlaceholder="Search bookings…"
        initialSort={{ key: 'booked_at', dir: 'desc' }}
        actions={
          <>
            <select value={via} onChange={(e) => setVia(e.target.value)} aria-label="Online or offline bookings">
              <option value="all">Online + offline</option>
              <option value="online">🌐 Online (website)</option>
              <option value="offline">🏢 Offline (admin)</option>
            </select>
            <select value={filter} onChange={(e) => setFilter(e.target.value)}>
              <option value="active">Active</option>
              <option value="balance">Balance due</option>
              <option value="cancelled">Cancelled</option>
              <option value="all">All</option>
            </select>
          </>
        }
        columns={bookingColumns(setOpenId, setCollecting, invoice, reload)}
      />

      {collecting && (
        <PaymentModal
          booking={collecting}
          onClose={() => setCollecting(null)}
          onSaved={() => {
            setCollecting(null);
            reload();
          }}
        />
      )}

      {invoice.dialog}
      {openId && <BookingDetailModal bookingId={openId} onClose={() => setOpenId(null)} onChanged={reload} />}
      {creating && (
        <NewBookingModal
          onClose={() => setCreating(false)}
          onSaved={(id) => {
            setCreating(false);
            reload();
            setOpenId(id);
          }}
        />
      )}
    </>
  );
}
