import { useEffect, useRef, useState } from 'react';

import { api } from '../api';
import { useAdmin } from '../context';
import { date, dateTime, label, money, whatsappLink } from '../format';
import { Field, FormModal, Modal, Pill, useToast } from './ui';
import { useInvoiceActions } from './invoiceActions';
import SearchSelect from './SearchSelect';

const GST_RATE = 0.05;

export const PAYMENT_METHODS = [
  { value: 'upi', label: 'UPI' },
  { value: 'cash', label: 'Cash' },
  { value: 'bank_transfer', label: 'Bank transfer' },
  { value: 'card', label: 'Card' },
  { value: 'phonepe', label: 'PhonePe' },
  { value: 'other', label: 'Other' },
];

const BOOKING_STATUSES = ['confirmed', 'pending', 'completed', 'cancelled'].map((v) => ({ value: v, label: label(v) }));

// "Sold by": the sales representative who sold a booking (any admin user,
// sales people first). Admin only: the customer never sees it.
const salesRepOptions = (lookups) =>
  (lookups?.users || []).filter((u) => u.role !== 'trek_lead')
    .sort((a, b) => (a.role === 'sales' ? 0 : 1) - (b.role === 'sales' ? 0 : 1) || String(a.full_name).localeCompare(b.full_name))
    .map((u) => ({ value: u.id, label: `${u.full_name}${u.role ? ` (${label(u.role)})` : ''}` }));

// current: the booking's present rep, kept as a choice even if no longer active
const soldByField = (lookups, current) => {
  const options = salesRepOptions(lookups);
  if (current?.sold_by && !options.some((o) => String(o.value) === String(current.sold_by))) {
    options.push({ value: current.sold_by, label: `${current.sold_by_name || `User #${current.sold_by}`} (inactive)` });
  }
  return {
    name: 'sold_by', label: 'Sold by', type: 'select', placeholder: 'Not assigned', options,
    hint: 'Sales representative · only for the admin, the customer never sees it',
  };
};

/* ---------- "Referred by": who brought the customer ----------
 * A trek lead / guide or anyone of the team (admin, sales, operations).
 * They get a commission on the booking (their usual rate, or an amount typed
 * here), a guide sees it in the guide portal (My Referrals), and the office
 * pays it from the Guide Commissions screen. Chosen right in the Bookings list.
 * A commission already paid cannot be changed (undo the payout first).
 */
export const referralText = (b) => {
  if (!b?.referred_by) return '';
  const state = b.commission_payout_id ? `paid ${date(b.commission_paid_on)}` : b.status === 'cancelled' ? 'cancelled (no commission)' : 'pending';
  return `${b.referred_name} (${b.referred_role}) · ${money(b.guide_commission || 0)} · ${state}`;
};

// The list shows name · role · rate; the closed dropdown only the name
const referrerOptions = (lookups) => (lookups?.referrers || []).map((r) => ({
  value: r.key,
  short: r.name,
  label: `${r.name} · ${r.role_label}${r.rate_text ? ` · ${r.rate_text}` : ''}`,
}));

export function ReferredBySelect({ booking, onSaved }) {
  const toast = useToast();
  const { lookups } = useAdmin();
  const [saving, setSaving] = useState(false);
  const [editingAmount, setEditingAmount] = useState(false);
  const options = referrerOptions(lookups);
  // Someone no longer in the list (deactivated): still shown
  if (booking.referred_by && !options.some((o) => o.value === booking.referred_by)) {
    options.push({ value: booking.referred_by, short: booking.referred_name || 'Someone', label: `${booking.referred_name || 'Someone'} (inactive)` });
  }
  const paid = Boolean(booking.commission_payout_id);

  const save = async (body, done) => {
    setSaving(true);
    try {
      await api(`/bookings/${booking.id}`, { method: 'PATCH', body });
      toast(done);
      onSaved?.();
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setSaving(false);
    }
  };
  // A new person: their usual rate (the amount can be changed with ✎)
  const change = (next) => {
    const name = options.find((o) => o.value === next)?.short;
    save({ referred_by: next || '', guide_commission: '' }, next ? `${booking.booking_ref}: referred by ${name}` : `${booking.booking_ref}: referral removed`);
  };

  return (
    <div className="referred-by" onClick={(event) => event.stopPropagation()}>
      <SearchSelect
        className="sold-by-select"
        value={booking.referred_by || ''}
        disabled={saving || paid}
        ariaLabel={`Referred by for ${booking.booking_ref}`}
        onChange={change}
        placeholder="No one"
        options={options}
      />
      {/* Commission badge on the same line: amber = to pay (click to change), green = paid */}
      {booking.referred_by && (() => {
        const state = paid ? 'paid' : booking.status === 'cancelled' ? 'cancelled' : 'pending';
        const title = paid
          ? `Commission paid on ${date(booking.commission_paid_on)}`
          : state === 'cancelled' ? 'Booking cancelled: no commission' : 'Commission to pay · click to change the amount';
        return (
          <button
            type="button"
            className={`commission-badge ${state}`}
            title={title}
            disabled={paid || saving}
            onClick={() => setEditingAmount(true)}
          >
            {money(booking.guide_commission || 0)}
            {paid && <span aria-hidden="true">✓</span>}
          </button>
        );
      })()}
      {editingAmount && (
        <FormModal
          title={`Commission · ${booking.booking_ref}`}
          initial={{ guide_commission: booking.guide_commission ?? '' }}
          fields={[{
            name: 'guide_commission', label: `Commission for ${booking.referred_name} (₹)`, type: 'number', min: 0, step: '0.01', full: true,
            placeholder: 'Empty = their usual rate',
            hint: `${booking.people} people · booking total ${money(booking.amount)}`,
          }]}
          onClose={() => setEditingAmount(false)}
          onSubmit={async (values) => {
            await api(`/bookings/${booking.id}`, { method: 'PATCH', body: { referred_by: booking.referred_by, guide_commission: values.guide_commission ?? '' } });
            toast('Commission saved');
            setEditingAmount(false);
            onSaved?.();
          }}
        />
      )}
    </div>
  );
}

/* ---------- "Sold by" dropdown in the bookings list ----------
 * Changes the booking's sales representative straight from the table
 * (e.g. a website booking, which has none). Saved as soon as it changes.
 */
export function SoldBySelect({ booking, onSaved }) {
  const toast = useToast();
  const { lookups } = useAdmin();
  const [value, setValue] = useState(booking.sold_by ?? '');
  const [saving, setSaving] = useState(false);

  useEffect(() => setValue(booking.sold_by ?? ''), [booking.sold_by]);

  const { options } = soldByField(lookups, booking);

  const change = async (next) => {
    const before = value;
    setValue(next);
    setSaving(true);
    try {
      await api(`/bookings/${booking.id}`, { method: 'PATCH', body: { sold_by: next } });
      const name = options.find((o) => String(o.value) === String(next))?.label;
      toast(name ? `${booking.booking_ref}: sold by ${name}` : `${booking.booking_ref}: sales representative removed`);
      onSaved?.();
    } catch (error) {
      setValue(before);
      toast(error.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <SearchSelect
      className="sold-by-select"
      value={value}
      disabled={saving}
      ariaLabel={`Sold by for ${booking.booking_ref}`}
      onClick={(event) => event.stopPropagation()}
      onChange={change}
      placeholder="Not assigned"
      options={options}
    />
  );
}

/* ---------- Co-travellers of a booking ---------- */
const GENDERS = [
  { value: 'male', label: 'Male' },
  { value: 'female', label: 'Female' },
  { value: 'other', label: 'Other' },
];
const travellerFields = [
  { name: 'name', label: 'Name', required: true, full: true },
  { name: 'phone', label: 'Mobile (optional)', placeholder: '10 digits' },
  { name: 'age', label: 'Age (optional)', type: 'number', min: 1, max: 120 },
  { name: 'gender', label: 'Gender (optional)', type: 'select', placeholder: '—', options: GENDERS },
];

// The people on a booking: the customer who booked + the co-travellers the
// office adds (a booking of N people has the customer + N − 1 co-travellers)
function BookingTravellers({ booking, onChanged }) {
  const toast = useToast();
  const [form, setForm] = useState(null); // null | 'new' | traveller
  const list = booking.travellers || [];
  const max = Math.max(0, Number(booking.people) - 1);
  const missing = Math.max(0, max - list.length);

  const remove = async (t) => {
    if (!window.confirm(`Remove ${t.name} from this booking?`)) return;
    try {
      await api(`/booking-travellers/${t.id}`, { method: 'DELETE' });
      toast(`${t.name} removed`);
      onChanged();
    } catch (error) {
      toast(error.message, 'error');
    }
  };

  return (
    <div className="modal-section">
      <div className="travellers-head">
        <h3>Travellers ({1 + list.length} of {booking.people})</h3>
        {missing > 0 && <button type="button" className="btn small" onClick={() => setForm('new')}>+ Add co-traveller</button>}
      </div>
      <table className="table">
        <thead><tr><th>#</th><th>Name</th><th>Mobile</th><th>Age</th><th>Gender</th><th /></tr></thead>
        <tbody>
          <tr>
            <td>1</td>
            <td><b>{booking.customer_name}</b> <span className="muted">(booked)</span></td>
            <td>{booking.customer_phone || '—'}</td>
            <td>—</td><td>—</td><td />
          </tr>
          {list.map((t, i) => (
            <tr key={t.id}>
              <td>{i + 2}</td>
              <td>{t.name}</td>
              <td>{t.phone || '—'}</td>
              <td>{t.age || '—'}</td>
              <td>{t.gender ? label(t.gender) : '—'}</td>
              <td className="travellers-actions">
                <button type="button" className="btn alt small" onClick={() => setForm(t)}>Edit</button>
                <button type="button" className="btn alt small" onClick={() => remove(t)}>Remove</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {missing > 0 && (
        <p className="muted" style={{ marginBottom: 0 }}>
          {missing} more {missing === 1 ? 'name' : 'names'} to add ({booking.people} people on this booking).
        </p>
      )}

      {form && (
        <FormModal
          title={form === 'new' ? 'Add co-traveller' : `Edit ${form.name}`}
          initial={form === 'new' ? {} : form}
          fields={travellerFields}
          submitLabel={form === 'new' ? 'Add' : 'Save'}
          onClose={() => setForm(null)}
          onSubmit={async (values) => {
            if (form === 'new') {
              await api(`/bookings/${booking.id}/travellers`, { method: 'POST', body: values });
              toast(`${values.name} added`);
            } else {
              await api(`/booking-travellers/${form.id}`, { method: 'PATCH', body: values });
              toast('Traveller updated');
            }
            setForm(null);
            onChanged();
          }}
        />
      )}
    </div>
  );
}

/* ---------- Combined bookings ("party") ---------- */
// Bookings of the same trip date travelling together (customer A 3 people +
// customer B 2 = a party of 5). Each keeps its own payments and invoice.
function BookingParty({ booking, onChanged, onOpenBooking }) {
  const toast = useToast();
  const [choosing, setChoosing] = useState(null); // null | list of bookings to choose from
  const p = booking.party;
  const live = !['cancelled', 'transferred'].includes(booking.status);

  const openChooser = async () => {
    try {
      const { data } = await api(`/bookings/${booking.id}/party-candidates`);
      if (!data.length) return toast('No other bookings on this trip date to combine with', 'error');
      setChoosing(data);
    } catch (error) {
      toast(error.message, 'error');
    }
  };
  const leave = async () => {
    if (!window.confirm(`Take ${booking.booking_ref} out of this party? Its payments and invoice stay as they are.`)) return;
    try {
      await api(`/bookings/${booking.id}/party`, { method: 'DELETE' });
      toast('Removed from the party');
      onChanged();
    } catch (error) {
      toast(error.message, 'error');
    }
  };

  if (!p && !live) return null;
  return (
    <div className="modal-section">
      <div className="travellers-head">
        <h3>{p ? `Party of ${p.people} people` : 'Party'}</h3>
        <div>
          {live && <button type="button" className="btn small" onClick={openChooser}>+ Combine with another booking</button>}
          {p && <button type="button" className="btn alt small" style={{ marginLeft: 6 }} onClick={leave}>Remove from party</button>}
        </div>
      </div>
      {p ? (
        <table className="table">
          <thead><tr><th>Booking</th><th>Customer</th><th>People</th><th>Balance</th><th>Status</th></tr></thead>
          <tbody>
            {p.bookings.map((b) => (
              <tr key={b.id} className={Number(b.id) === Number(booking.id) ? 'party-current' : ''}>
                <td>
                  {Number(b.id) === Number(booking.id) || !onOpenBooking
                    ? <b>{b.booking_ref}</b>
                    : <button type="button" className="linklike" onClick={() => onOpenBooking(b.id)}>{b.booking_ref}</button>}
                  {b.is_lead ? <span className="muted"> · lead</span> : null}
                </td>
                <td>{b.customer_name}</td>
                <td>{b.people}</td>
                <td>{money(b.balance_amount)}</td>
                <td><Pill value={b.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="muted" style={{ margin: 0 }}>
          Booked together with another customer on this trip date? Combine the bookings: they are shown as one party
          in Trip Coordination, the Excel and the guide portal. Each keeps its own payments and invoice.
        </p>
      )}

      {choosing && (
        <FormModal
          title={`Combine with ${booking.booking_ref}`}
          submitLabel="Combine"
          fields={[
            {
              name: 'booking_id', label: 'Booking on the same trip date', type: 'select', required: true, full: true,
              placeholder: 'Choose a booking…',
              options: choosing.map((b) => ({
                value: b.id,
                label: `${b.customer_name} · ${b.people} ${Number(b.people) === 1 ? 'person' : 'people'} · ${b.booking_ref}${b.party_lead_id ? ' (in another party: it moves with its party)' : ''}`,
              })),
              hint: 'Both bookings stay as they are (money, invoice); they are only shown together as one party.',
            },
          ]}
          onClose={() => setChoosing(null)}
          onSubmit={async (values) => {
            await api(`/bookings/${booking.id}/party`, { method: 'POST', body: { booking_id: Number(values.booking_id) } });
            toast('Bookings combined');
            setChoosing(null);
            onChanged();
          }}
        />
      )}
    </div>
  );
}

/* ---------- New booking (phone / WhatsApp / walk-in) ---------- */
export function NewBookingModal({ departureId, onClose, onSaved }) {
  const toast = useToast();
  const { lookups, user } = useAdmin();
  const [departures, setDepartures] = useState(null);

  useEffect(() => {
    api('/departures?when=upcoming')
      .then(({ data }) => setDepartures(data))
      .catch((error) => {
        toast(error.message, 'error');
        setDepartures([]);
      });
  }, [toast]);

  if (!departures) return null;

  const departureOf = (values) => departures.find((d) => String(d.id) === String(values.departure_id));
  const tripOf = (values) => lookups?.trips.find((t) => t.id === departureOf(values)?.trip_id);
  // The trek's price options ("Chennai to Chennai"…); none = with / without transport
  const allOptions = lookups?.priceOptions || [];
  const optionsOf = (values) => allOptions.filter((o) => o.trip_id === departureOf(values)?.trip_id);
  const optionPeople = (values, option) => Math.max(0, Number(values[`ticket_${option.id}`]) || 0);
  // People in the booking (with + without transport, or per price option)
  const peopleOf = (values) => (optionsOf(values).length
    ? optionsOf(values).reduce((sum, o) => sum + optionPeople(values, o), 0)
    : (Number(values.with_transport_people) || 0) + (Number(values.without_transport_people) || 0));
  // Trip amount without GST for the whole booking: a trek with price options
  // takes the amount for all people; otherwise price per person × people
  const baseOf = (values) => (optionsOf(values).length
    ? Number(values.trip_amount) || 0
    : Math.round((Number(values.price_per_person) || 0) * peopleOf(values) * 100) / 100);

  const gstPercent = Number(lookups?.gstPercent ?? GST_RATE * 100);
  const withGst = (base) => Math.round(Number(base || 0) * (1 + gstPercent / 100) * 100) / 100;

  // Active coupons for this trek. The discount shown here is a preview: the
  // server checks the coupon's rules (dates, uses, people, amount) on save.
  const couponsOf = (values) => (lookups?.coupons || []).filter((c) =>
    c.applies_to !== 'selected' || c.trip_ids.includes(departureOf(values)?.trip_id));
  const couponOf = (values) => couponsOf(values).find((c) => c.code === values.coupon_code);
  const discountOf = (values) => {
    const coupon = couponOf(values);
    const base = baseOf(values);
    if (!coupon || base <= 0) return 0;
    // GST first: the coupon comes off the total with GST
    const gross = withGst(base);
    let off = coupon.discount_type === 'percent' ? (gross * coupon.discount_value) / 100 : coupon.discount_value;
    if (coupon.discount_type === 'percent' && coupon.max_discount != null) off = Math.min(off, coupon.max_discount);
    return Math.round(Math.min(Math.max(0, off), gross) * 100) / 100;
  };
  // Trip amount + GST, minus the coupon
  const totalOf = (values) => Math.round((withGst(baseOf(values)) - discountOf(values)) * 100) / 100;

  // Trip price × people, without GST (GST is added on top)
  const suggested = (values) => {
    const trip = tripOf(values);
    if (!trip) return 0;
    const options = optionsOf(values);
    if (options.length) {
      return Math.round(options.reduce((sum, o) => sum + optionPeople(values, o) * Number(o.price), 0) * 100) / 100;
    }
    const withPrice = Number(trip.with_transport_price || trip.price);
    const withoutPrice = Number(trip.without_transport_price || trip.price);
    const subtotal =
      (Number(values.with_transport_people) || 0) * withPrice +
      (Number(values.without_transport_people) || 0) * withoutPrice;
    return Math.round(subtotal * 100) / 100;
  };

  return (
    <FormModal
      wide
      title="New booking"
      submitLabel="Create booking"
      initial={{
        departure_id: departureId || '',
        with_transport_people: 1,
        without_transport_people: 0,
        paid_amount: 0,
        payment_method: 'upi',
        status: 'confirmed',
        // Whoever enters the booking, unless someone else sold it
        sold_by: user?.id || '',
      }}
      fields={[
        {
          name: 'departure_id',
          label: 'Trip & date',
          type: 'select',
          required: true,
          full: true,
          options: departures.map((d) => ({
            value: d.id,
            label: `${d.trip_code ? `${d.trip_code} · ` : ''}${d.trip_name} · ${date(d.start_date)}${d.end_date !== d.start_date ? ` → ${date(d.end_date)}` : ''}`,
          })),
          hint: departures.length ? '' : 'No upcoming trip coordinations. Create one in Trip Coordination first.',
        },
        { name: 'name', label: 'Customer name', required: true },
        { name: 'phone', label: 'Phone', required: true, hint: 'An existing customer with this phone is reused' },
        { name: 'email', label: 'Email', type: 'email' },
        {
          name: 'pickup_point_id',
          label: 'Pickup point',
          type: 'select',
          options: (values) =>
            (lookups?.pickupPoints || [])
              .filter((p) => p.trip_id === departureOf(values)?.trip_id)
              .map((p) => ({ value: p.id, label: p.address ? `${p.name} – ${p.address}` : p.name })),
        },
        { name: 'with_transport_people', label: 'People with transport', type: 'number', min: 0, max: 9999, hidden: (values) => optionsOf(values).length > 0 },
        { name: 'without_transport_people', label: 'People without transport', type: 'number', min: 0, max: 9999, hidden: (values) => optionsOf(values).length > 0 },
        // A trek with price options: people per option instead
        ...allOptions.map((o) => ({
          name: `ticket_${o.id}`,
          label: `${o.label} (${money(o.price)})`,
          type: 'number',
          min: 0,
          max: 9999,
          hint: 'People',
          hidden: (values) => departureOf(values)?.trip_id !== o.trip_id,
        })),
        {
          // Usual case: the price of one person; the total is price × people
          name: 'price_per_person',
          label: 'Price per person (₹, without GST)',
          type: 'number',
          min: 0,
          step: '0.01',
          required: true,
          hidden: (values) => optionsOf(values).length > 0,
          hint: (values) => {
            const trip = tripOf(values);
            const listed = trip ? Number(trip.with_transport_price || trip.price) : 0;
            const people = peopleOf(values);
            const base = baseOf(values);
            if (!(Number(values.price_per_person) > 0)) return listed ? `Trip price: ${money(listed)} per person` : 'Price of one person';
            const off = discountOf(values);
            return [
              `${money(values.price_per_person)} × ${people} people = ${money(base)}`,
              `+ GST ${gstPercent}% ${money(withGst(base) - base)}`,
              off > 0 ? `− Coupon ${money(off)}` : '',
              `= Total ${money(totalOf(values))}`,
            ].filter(Boolean).join(' · ');
          },
        },
        {
          // A trek with price options: the amount for all its people
          name: 'trip_amount',
          label: 'Trip amount for all people (₹, without GST)',
          type: 'number',
          min: 0,
          step: '0.01',
          required: true,
          hidden: (values) => optionsOf(values).length === 0,
          hint: (values) => {
            const base = Number(values.trip_amount) || 0;
            const off = discountOf(values);
            const parts = [];
            if (base > 0) parts.push(`+ GST ${gstPercent}% ${money(withGst(base) - base)}`);
            if (base > 0 && off > 0) parts.push(`− Coupon ${money(off)}`);
            if (base > 0) parts.push(`= Total ${money(totalOf(values))}`);
            if (suggested(values)) parts.push(`Ticket prices × people: ${money(suggested(values))}`);
            return parts.join(' · ');
          },
        },
        {
          name: 'coupon_code',
          label: 'Coupon',
          type: 'select',
          placeholder: 'No coupon',
          options: (values) => couponsOf(values).map((c) => ({ value: c.code, label: `${c.code} · ${c.label}` })),
          hint: (values) => {
            const off = discountOf(values);
            if (!values.coupon_code) return couponsOf(values).length ? 'Coupon the customer used (comes off the total, after GST)' : 'No active coupons for this trek';
            return off > 0 ? `${money(off)} off the total, after GST` : 'Enter the trip amount to see the discount';
          },
        },
        {
          name: 'paid_amount', label: 'Paid now (₹)', type: 'number', min: 0, step: '0.01',
          hint: (values) => {
            const total = totalOf(values);
            const paid = Number(values.paid_amount) || 0;
            if (total > 0 && paid > total) return `⚠ More than the booking total ${money(total)}. Check the Trip amount: it is for all people, not per person.`;
            return total > 0 ? `What the customer sent (e.g. advance) · Balance: ${money(total - paid)}` : 'Leave 0 if nothing is paid yet';
          },
        },
        { name: 'payment_method', label: 'Payment method', type: 'select', options: PAYMENT_METHODS },
        { name: 'payment_reference', label: 'Payment reference', placeholder: 'UPI / transaction ID' },
        { name: 'status', label: 'Booking status', type: 'select', options: BOOKING_STATUSES },
        soldByField(lookups),
        { name: 'notes', label: 'Notes', type: 'textarea', full: true },
      ]}
      onClose={onClose}
      onSubmit={async (values) => {
        const options = optionsOf(values);
        const body = options.length
          ? { ...values, ticket_options: options.map((o) => ({ id: o.id, people: optionPeople(values, o) })).filter((t) => t.people > 0) }
          : { ...values, trip_amount: baseOf(values) }; // price per person × people
        delete body.price_per_person;
        const { data } = await api('/bookings', { method: 'POST', body });
        toast('Booking created');
        onSaved?.(data.id);
      }}
    />
  );
}

/* ---------- Collect balance (office) ----------
 * Balance card, then two ways:
 *   📲 Send payment link: a PhonePe page for the amount (open 1 hour) sent on
 *      WhatsApp; once the customer pays, the balance updates by itself
 *   ✍️ Record received: cash / UPI the customer already sent us
 */
export function PaymentModal({ booking, onClose, onSaved }) {
  const toast = useToast();
  const balance = Number(booking.balance_amount);
  const [mode, setMode] = useState('link'); // link | record
  const [amount, setAmount] = useState(booking.balance_amount);
  const [values, setValues] = useState({ method: 'upi', reference: '', paid_at: '', mark_completed: true, note: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = (name) => (value) => setValues((v) => ({ ...v, [name]: value }));

  // Link: idle | creating | waiting | paid
  const [linkState, setLinkState] = useState('idle');
  const [link, setLink] = useState(null); // { merchantOrderId, checkoutUrl, message, phone, amount }
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  const clears = Number(amount) + 0.009 >= balance;
  const amountHint = !(Number(amount) > 0)
    ? 'Enter the amount'
    : Number(amount) > balance + 0.009
      ? `⚠ More than the balance of ${money(balance)}`
      : clears ? 'The full balance' : `${money(Math.max(0, balance - Number(amount)))} will still be due`;

  const sendLink = async () => {
    const wanted = Number(amount);
    if (!(wanted > 0) || wanted > balance + 0.009) return toast('Enter an amount up to the balance', 'error');
    // Opened on the click, filled in when the link is ready (browsers block later windows)
    const win = window.open('', '_blank');
    setLinkState('creating');
    try {
      const { data } = await api(`/bookings/${booking.id}/payment-link`, { method: 'POST', body: { amount: wanted } });
      setLink(data);
      setLinkState('waiting');
      const url = whatsappLink(data.phone || booking.customer_phone, data.message);
      if (win) win.location.href = url;
      else window.open(url, '_blank');
    } catch (err) {
      win?.close();
      setLinkState('idle');
      toast(err.message, 'error');
    }
    return undefined;
  };

  // Waiting for the customer: ask every 5 seconds whether PhonePe got the money
  useEffect(() => {
    if (linkState !== 'waiting' || !link) return undefined;
    let stop = false;
    const tick = async () => {
      try {
        const { data } = await api(`/payment-links/${encodeURIComponent(link.merchantOrderId)}`);
        if (stop) return;
        if (data.status === 'SUCCESS') {
          setLinkState('paid');
          toast(`${money(data.amount)} received online · ${booking.booking_ref}`);
          onSavedRef.current?.();
        } else if (data.status === 'FAILED') {
          setLinkState('idle');
          setLink(null);
          toast("The customer's payment failed or the link expired. Send a new link.", 'error');
        }
      } catch {
        // network blip: try again on the next tick
      }
    };
    const timer = setInterval(tick, 5000);
    return () => { stop = true; clearInterval(timer); };
  }, [linkState, link, booking.booking_ref, toast]);

  const copyMessage = async () => {
    try {
      await navigator.clipboard.writeText(link.message);
      toast('Message with the link copied');
    } catch {
      toast(link.checkoutUrl);
    }
  };

  const record = async (event) => {
    event.preventDefault();
    if (mode !== 'record') return;
    setSaving(true);
    setError('');
    try {
      const { data } = await api(`/bookings/${booking.id}/payments`, { method: 'POST', body: { ...values, amount } });
      toast(
        data.status === 'completed'
          ? `Payment recorded · ${booking.booking_ref} is fully paid and completed`
          : Number(data.balance) > 0
            ? `Payment recorded · balance ${money(data.balance)} left`
            : `Payment recorded · ${booking.booking_ref} is fully paid`
      );
      onSaved?.();
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  };

  const linkLocked = linkState !== 'idle';

  return (
    <Modal title={`Collect balance · ${booking.booking_ref}`} onClose={onClose}>
      <form className="paybox" onSubmit={record}>
        <div className="paybox-summary">
          <div className="paybox-who">
            <b>{booking.customer_name || 'Customer'}</b>
            <span className="muted">{booking.trip_name || ''}</span>
            <span className="muted">Total {money(booking.amount)} · Paid {money(booking.amount_paid)}</span>
          </div>
          <div className="paybox-due">
            <small>Balance due</small>
            <b>{money(balance)}</b>
          </div>
        </div>

        <div className="collect-modes" role="tablist" aria-label="How is the customer paying?">
          <button type="button" role="tab" aria-selected={mode === 'link'} className={mode === 'link' ? 'active' : ''} onClick={() => setMode('link')}>
            📲 Send link
          </button>
          <button type="button" role="tab" aria-selected={mode === 'record'} className={mode === 'record' ? 'active' : ''} onClick={() => setMode('record')} disabled={linkState === 'waiting' || linkState === 'creating'}>
            ✍️ Record received
          </button>
        </div>

        <div className="field paybox-amount">
          <label htmlFor="pay-amount">{mode === 'link' ? 'Amount to ask for (₹)' : 'Amount received (₹)'}</label>
          <input id="pay-amount" type="number" min="0" step="0.01" required value={amount ?? ''} disabled={mode === 'link' && linkLocked} onChange={(e) => setAmount(e.target.value)} />
          <small>{amountHint}</small>
        </div>

        {mode === 'link' ? (
          <div className="paybox-link">
            {linkState === 'paid' ? (
              <div className="paylink-status paid">✓ {money(link?.amount)} paid online · the booking is updated</div>
            ) : linkState === 'waiting' ? (
              <>
                <div className="paylink-status"><span className="collect-spinner" aria-hidden="true" /> Link sent · waiting for {booking.customer_name || 'the customer'} to pay {money(link.amount)}…</div>
                <div className="paylink-actions">
                  <a className="btn alt" href={whatsappLink(link.phone || booking.customer_phone, link.message)} target="_blank" rel="noreferrer">Open WhatsApp again</a>
                  <button type="button" className="btn alt" onClick={copyMessage}>Copy message</button>
                </div>
                <p className="muted paybox-note">You can close this. The payment is added to the booking by itself when the customer pays.</p>
              </>
            ) : (
              <>
                <button type="button" className="btn paylink-send" onClick={sendLink} disabled={linkState === 'creating'}>
                  {linkState === 'creating' ? 'Creating link…' : `Send ${Number(amount) > 0 ? `${money(amount)} ` : ''}link on WhatsApp`}
                </button>
                <p className="muted paybox-note">Opens WhatsApp with a PhonePe payment link for the customer. The link stays open for 1 hour, and the balance updates by itself once they pay.</p>
              </>
            )}
          </div>
        ) : (
          <div className="paybox-record">
            <div className="form">
              <Field field={{ name: 'method', label: 'Method', type: 'select', options: PAYMENT_METHODS, required: true }} value={values.method} values={values} onChange={set('method')} />
              <Field field={{ name: 'reference', label: 'Reference', placeholder: 'UPI / transaction ID' }} value={values.reference} values={values} onChange={set('reference')} />
              <Field field={{ name: 'paid_at', label: 'Paid on', type: 'date', hint: 'Leave empty for today' }} value={values.paid_at} values={values} onChange={set('paid_at')} />
              <Field field={{ name: 'note', label: 'Note', placeholder: 'Optional' }} value={values.note} values={values} onChange={set('note')} />
              <Field
                field={{ name: 'mark_completed', label: 'Mark booking as Completed', type: 'checkbox', full: true, hint: clears ? 'Fully paid, so the booking will be closed as Completed.' : 'Only applies once the full balance is paid.' }}
                value={values.mark_completed}
                values={values}
                onChange={set('mark_completed')}
              />
            </div>
            {error && <div className="form-error">{error}</div>}
          </div>
        )}

        <div className="modalfoot">
          <button type="button" className="btn alt" onClick={onClose}>{linkState === 'paid' ? 'Done' : 'Close'}</button>
          {mode === 'record' && <button className="btn" disabled={saving}>{saving ? 'Saving…' : 'Record payment'}</button>}
        </div>
      </form>
    </Modal>
  );
}

/* ---------- Refund (PhonePe or paid back by us) ----------
 * Opened from a booking or from a payment row on the Payments screen.
 * mode: preferred way ('phonepe' | 'manual'); the form falls back to manual
 * when nothing can go back through PhonePe.
 */
export function RefundModal({ bookingId, mode: preferredMode, onClose, onSaved }) {
  const toast = useToast();
  const [booking, setBooking] = useState(null);

  useEffect(() => {
    api(`/bookings/${bookingId}`)
      .then(({ data }) => setBooking(data))
      .catch((error) => {
        toast(error.message, 'error');
        onClose();
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookingId]);

  if (!booking) return null;
  const info = booking.refundInfo || {};

  if (!(info.refundable > 0)) {
    return (
      <Modal title={`Refund · ${booking.booking_ref}`} onClose={onClose} footer={<button className="btn alt" onClick={onClose}>Close</button>}>
        <div className="body">
          Nothing left to refund on this booking: paid {money(info.paid)}, refunded {money(info.refunded)}
          {info.pending > 0 ? `, ${money(info.pending)} in process` : ''}.
        </div>
      </Modal>
    );
  }

  const startMode = preferredMode === 'manual' || !info.canPhonePe ? 'manual' : 'phonepe';

  return (
    <FormModal
      title={`Refund · ${booking.booking_ref}`}
      submitLabel="Save refund"
      initial={{
        mode: startMode,
        amount: info.suggested > 0 ? info.suggested : info.suggested === 0 ? 0 : '',
        method: 'upi',
      }}
      fields={[
        {
          name: 'summary', label: 'Booking', type: 'info', full: true,
          text: `${booking.customer_name} · ${booking.trip_name || ''} · ${label(booking.status)} · Paid ${money(info.paid)} · Refunded ${money(info.refunded)}${info.pending > 0 ? ` · In process ${money(info.pending)}` : ''} · Can refund ${money(info.refundable)}`,
        },
        {
          name: 'policy', label: booking.status === 'cancelled' ? 'Cancellation policy' : 'Note', type: 'info', full: true,
          text: info.suggested == null
            ? info.policyNote
            : `${info.policyNote} → suggested ${money(info.suggested)} (${info.policyPercent}%). You can change the amount.`,
        },
        {
          name: 'mode', label: 'How was it refunded?', type: 'select', required: true, full: true,
          options: [
            { value: 'manual', label: 'We sent the money ourselves (UPI / cash / bank) — mark as refunded' },
            ...(info.canPhonePe ? [{ value: 'phonepe', label: `Through PhonePe — back to the customer's original UPI / card (up to ${money(info.phonepeRefundable)})` }] : []),
          ],
        },
        {
          name: 'amount', label: 'Amount refunded (₹)', type: 'number', min: 0, step: '0.01', required: true,
          hint: (v) => (v.mode === 'phonepe'
            ? `PhonePe sends it back; usually reaches the customer in 3–7 working days`
            : `Up to ${money(info.refundable)}`),
        },
        { name: 'method', label: 'Sent via', type: 'select', options: PAYMENT_METHODS.filter((m) => m.value !== 'phonepe'), required: true, hidden: (v) => v.mode !== 'manual' },
        { name: 'reference', label: 'Reference', placeholder: 'UPI / transaction ID', hidden: (v) => v.mode !== 'manual' },
        { name: 'refunded_at', label: 'Sent on', type: 'date', hint: 'Leave empty for today', hidden: (v) => v.mode !== 'manual' },
        { name: 'reason', label: 'Reason / note', type: 'textarea', full: true, placeholder: 'e.g. Cancelled 10 days before the trip' },
      ]}
      onClose={onClose}
      onSubmit={async (values) => {
        if (!(Number(values.amount) > 0)) throw new Error('Enter the amount refunded');
        if (!window.confirm(`${values.mode === 'phonepe' ? 'Refund' : 'Mark as refunded:'} ${money(values.amount)} to ${booking.customer_name}${values.mode === 'phonepe' ? ' through PhonePe' : ''}?`)) {
          throw new Error('Refund not saved');
        }
        const { data } = await api(`/bookings/${booking.id}/refunds`, { method: 'POST', body: values });
        toast(
          data.state === 'completed'
            ? `${money(values.amount)} marked as refunded`
            : `PhonePe refund of ${money(values.amount)} started — status updates automatically`
        );
        onSaved?.();
      }}
    />
  );
}

/* ---------- Cancel people (booked 2, one drops out) ----------
 * Simple on purpose: how many cancel, the refund, how it goes back.
 * Cancelling alone keeps the balance as it is (the cancelled people's part is
 * kept as the cancellation charge). A refund comes off the balance; only the
 * part above the balance goes back to the customer as money.
 * priceWith / priceWithout: what one person pays on this booking, without GST.
 */
function CancelPeopleModal({ booking, priceWith, priceWithout, gstPercent, canRefund, onClose, onSaved }) {
  const toast = useToast();
  const info = booking.refundInfo || {};
  const r2 = (n) => Math.round(n * 100) / 100;
  const people = Number(booking.people) || 0;
  const bookedWith = Number(booking.with_transport_people) || 0;
  const bookedWithout = Number(booking.without_transport_people) || 0;
  const mixed = bookedWith > 0 && bookedWithout > 0;
  const netPaid = Number(info.refundable) || 0; // paid, minus refunds already given
  const netTotal = r2(Number(booking.amount) - (Number(booking.amount_paid) - netPaid));
  const percent = info.cancelPolicyPercent ?? 100;
  const gst = 1 + (Number(gstPercent) || 0) / 100;
  const balanceNow = r2(Math.max(0, netTotal - netPaid)); // what the customer still owes today

  // A booking with price options ("2 × Bangalore to Bangalore"): people cancel from each option
  const tickets = booking.tickets || [];
  const hasTickets = tickets.length > 0;
  // Nothing is picked at the start: the admin types how many cancel
  const [ticketCounts, setTicketCounts] = useState({});
  const ticketCount = (t) => Math.min(Number(t.people) || 0, Math.max(0, Math.floor(Number(ticketCounts[t.id]) || 0)));
  const [cancelWith, setCancelWith] = useState(0);
  const [cancelWithout, setCancelWithout] = useState(0);
  const [refundTyped, setRefundTyped] = useState(''); // empty = no refund: the balance stays as it is
  const [how, setHow] = useState(info.canPhonePe ? 'phonepe' : 'manual');
  const [method, setMethod] = useState('upi');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const cancelled = hasTickets ? tickets.reduce((s, t) => s + ticketCount(t), 0) : cancelWith + cancelWithout;
  const left = people - cancelled;
  // The cancelled people's part, and the price of the people still going
  const shareNoGst = hasTickets
    ? tickets.reduce((s, t) => s + ticketCount(t) * (Number(t.price) || 0), 0)
    : cancelWith * priceWith + cancelWithout * priceWithout;
  const share = r2(Math.min(netTotal, shareNoGst * gst));
  const policyAmount = r2((share * percent) / 100); // only a hint: nothing is filled in

  // Cancelling alone does not change the balance. The refund typed comes off the
  // balance; whatever is above the balance goes back to the customer as money.
  const refund = r2(Math.max(0, Number(refundTyped) || 0));
  const maxRefund = netTotal; // the balance + everything paid
  const offBalance = r2(Math.min(refund, balanceNow));
  const moneyBack = r2(refund - offBalance);
  const newBalance = r2(balanceNow - offBalance);
  const finalAmount = r2(Math.max(0, netTotal - refund));

  const pickCount = (setter, max) => (event) => {
    setter(Math.min(max, Math.max(0, Math.floor(Number(event.target.value) || 0))));
  };

  const save = async (event) => {
    event.preventDefault();
    setError('');
    if (cancelled < 1) return setError('Choose how many people are cancelling');
    if (left < 1) return setError('Everyone is cancelling: change the booking status to Cancelled instead');
    if (refund > maxRefund + 0.009) return setError(`The refund can be at most ${money(maxRefund)}`);
    if (moneyBack > 0 && !canRefund) {
      return setError(`${money(moneyBack)} would go back to the customer: your role cannot give refunds. Keep the refund at most ${money(balanceNow)}.`);
    }
    // Only the part above the balance is real money going back
    const mode = moneyBack > 0 ? how : 'none';
    setSaving(true);
    try {
      const { data } = await api(`/bookings/${booking.id}/cancel-people`, {
        method: 'POST',
        body: {
          cancel_with: cancelWith,
          cancel_without: cancelWithout,
          cancel_tickets: tickets.map((t) => ({ id: t.id, people: ticketCount(t) })).filter((t) => t.people > 0),
          final_amount: finalAmount,
          reason: note,
          refund: { mode, amount: moneyBack, method, reason: note },
        },
      });
      toast(data.refund?.state === 'pending'
        ? `${cancelled} cancelled · PhonePe refund of ${money(moneyBack)} started`
        : `${cancelled} cancelled · balance ${money(newBalance)}${mode !== 'none' ? ` · ${money(moneyBack)} refunded` : ''}`);
      onSaved?.();
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  };

  const row = { display: 'flex', justifyContent: 'space-between', gap: 12, padding: '4px 0' };

  return (
    <Modal title={`Cancel people · ${booking.booking_ref}`} onClose={onClose}>
      <form onSubmit={save}>
        <div className="form">
          <div className="field full">
            <div className="field-info">
              <b>{booking.customer_name}</b> booked <b>{people} people</b> · Paid <b>{money(netPaid)}</b>
            </div>
          </div>

          {/* 1. How many */}
          {hasTickets ? (
            <div className="field full">
              <label>1. How many people are cancelling?</label>
              {tickets.map((t) => (
                <div key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '4px 0' }}>
                  <input
                    type="number" min={0} max={Number(t.people)} placeholder="0" value={ticketCount(t) || ''} style={{ width: 80 }}
                    aria-label={`People cancelling on ${t.label}`}
                    onChange={(event) => {
                      setTicketCounts((c) => ({ ...c, [t.id]: event.target.value }));
                    }}
                  />
                  <span>of {t.people} × {t.label} ({money(t.price)} each)</span>
                </div>
              ))}
            </div>
          ) : mixed ? (
            <>
              <div className="field">
                <label htmlFor="cp-with">1. People cancelling (with transport)</label>
                <input id="cp-with" type="number" min={0} max={bookedWith} placeholder="0" value={cancelWith || ''} onChange={pickCount(setCancelWith, bookedWith)} />
              </div>
              <div className="field">
                <label htmlFor="cp-without">People cancelling (without transport)</label>
                <input id="cp-without" type="number" min={0} max={bookedWithout} placeholder="0" value={cancelWithout || ''} onChange={pickCount(setCancelWithout, bookedWithout)} />
              </div>
            </>
          ) : (
            <div className="field full">
              <label htmlFor="cp-n">1. How many people are cancelling?</label>
              <input
                id="cp-n" type="number" min={0} max={people - 1} placeholder="0"
                value={(bookedWith ? cancelWith : cancelWithout) || ''}
                onChange={bookedWith ? pickCount(setCancelWith, bookedWith) : pickCount(setCancelWithout, bookedWithout)}
              />
            </div>
          )}

          {/* 2. Refund */}
          <div className="field full">
            <label htmlFor="cp-refund">2. Refund amount (₹)</label>
            <input
              id="cp-refund" type="number" min={0} max={maxRefund} step="0.01" placeholder="0"
              value={refundTyped}
              onChange={(event) => setRefundTyped(event.target.value)}
            />
            <small>
              Leave empty and the balance stays {money(balanceNow)}. The refund comes off the balance
              {balanceNow > 0 ? `; anything above ${money(balanceNow)} goes back to the customer` : ' and goes back to the customer'}.
              {info.cancelPolicyNote ? ` (${info.cancelPolicyNote} → ${money(policyAmount)})` : ''}
            </small>
          </div>

          {moneyBack > 0 && (
            <>
              <div className="field full">
                <label>3. How will {money(moneyBack)} go back to the customer?</label>
                {[
                  ...(info.canPhonePe ? [['phonepe', 'PhonePe (back to the customer automatically)']] : []),
                  ['manual', 'I will send it myself (UPI / cash / bank)'],
                ].map(([value, text]) => (
                  <label key={value} style={{ display: 'flex', gap: 8, alignItems: 'center', fontWeight: 'normal' }}>
                    <input type="radio" name="cp-how" checked={how === value} onChange={() => setHow(value)} style={{ width: 'auto' }} />
                    {text}
                  </label>
                ))}
                {how === 'manual' && (
                  <select value={method} onChange={(event) => setMethod(event.target.value)} style={{ marginTop: 6 }}>
                    {PAYMENT_METHODS.filter((m) => m.value !== 'phonepe').map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                  </select>
                )}
              </div>
            </>
          )}

          <div className="field full">
            <label htmlFor="cp-note">Note (optional)</label>
            <input id="cp-note" value={note} onChange={(event) => setNote(event.target.value)} placeholder="e.g. Friend fell ill" />
          </div>

          {/* What happens */}
          <div className="field full">
            <div className="field-info">
              <div style={row}><span>People on the booking</span><b>{people} → {Math.max(0, left)}</b></div>
              <div style={row}><span>Balance now</span><b>{money(balanceNow)}</b></div>
              <div style={row}><span>Refund</span><b>− {money(offBalance)}</b></div>
              <div style={{ ...row, borderTop: '1px solid #ddd', marginTop: 4, paddingTop: 6 }}><span>Balance after</span><b>{money(newBalance)}</b></div>
              {moneyBack > 0 && <div style={row}><span>Money back to the customer</span><b>{money(moneyBack)}</b></div>}
            </div>
          </div>

          {error && <div className="form-error">{error}</div>}
        </div>
        <div className="modalfoot">
          <button type="button" className="btn alt" onClick={onClose}>Close</button>
          <button className="btn" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </Modal>
  );
}

/* ---------- Booking details ---------- */
/* ---------- Online / offline booking ---------- */
// Online = booked and paid on the website (it has a PhonePe order);
// offline = entered here in the admin (phone, walk-in, cash, UPI…)
export const isOnlineBooking = (booking) => Boolean(booking?.merchant_order_id);
export const bookedViaText = (booking) => (isOnlineBooking(booking) ? 'Online' : 'Offline');

export function BookedVia({ booking }) {
  const online = isOnlineBooking(booking);
  return (
    <span
      className={`booked-via ${online ? 'online' : 'offline'}`}
      title={online ? 'Booked and paid on the website (PhonePe)' : 'Entered in the admin (phone, walk-in, cash, UPI…)'}
    >
      {online ? '🌐 Online' : '🏢 Offline'}
    </span>
  );
}

/**
 * Change date: moves a booking to another date of the same trip. Its seats
 * leave the old date and join the new one (Trip Coordination, guides' portal,
 * the website's seats left), a new invoice shows the new date, and the change
 * is kept in the Activity Log. Money and payments stay as they are.
 */
const NEW_DATE = 'new';
function ChangeDateModal({ booking, onClose, onMoved }) {
  const toast = useToast();
  const [dates, setDates] = useState(null); // upcoming dates of this trip (Trip Coordination)

  useEffect(() => {
    api(`/departures?trip_id=${booking.trip_id}&when=upcoming`)
      .then(({ data }) => setDates((data || []).filter((d) => Number(d.id) !== Number(booking.departure_id))))
      // Without Trip Coordination access: only "Another date"
      .catch(() => setDates([]));
  }, [booking.trip_id, booking.departure_id]);

  if (!dates) return null;

  const people = Number(booking.people) || 0;
  const seatsLeft = (d) => Number(d.seats_total) - Number(d.seats_booked);
  const options = [
    ...dates.map((d) => ({
      value: String(d.id),
      label: `${date(d.start_date)}${d.end_date && d.end_date !== d.start_date ? ` → ${date(d.end_date)}` : ''}${d.trip_code ? ` · ${d.trip_code}` : ''} · ${Math.max(0, seatsLeft(d))} seats left${d.status !== 'open' ? ` (${label(d.status)})` : ''}`,
    })),
    { value: NEW_DATE, label: 'Another date (not in Trip Coordination yet)' },
  ];
  const chosen = (values) => dates.find((d) => String(d.id) === String(values.departure_id));

  return (
    <FormModal
      title={`Change date · ${booking.booking_ref}`}
      submitLabel="Change date"
      initial={{ departure_id: dates.length ? '' : NEW_DATE }}
      fields={[
        {
          name: 'now', label: 'Now', type: 'info', full: true,
          text: `${booking.trip_name || 'Trip'} · ${date(booking.trek_start_date)}${booking.trek_end_date && booking.trek_end_date !== booking.trek_start_date ? ` → ${date(booking.trek_end_date)}` : ''} · ${people} ${people === 1 ? 'person' : 'people'}`,
        },
        { name: 'departure_id', label: 'New date', type: 'select', required: true, full: true, options },
        {
          name: 'start_date', label: 'Travel date', type: 'date', required: true,
          hidden: (values) => values.departure_id !== NEW_DATE,
          hint: () => `Added to Trip Coordination with the same number of days (${Number(booking.trip_days) || 1}).`,
        },
        {
          name: 'allow_full', label: 'Move even if full (more people than seats left)', type: 'checkbox', full: true,
          hidden: (values) => {
            const d = chosen(values);
            return !d || seatsLeft(d) >= people;
          },
        },
        { name: 'reason', label: 'Reason (kept in the Activity Log)', type: 'textarea', full: true, rows: 2, placeholder: 'Customer asked to shift to the next weekend' },
        {
          name: 'what', label: 'What changes', type: 'info', full: true,
          text: `The booking and its ${people} seat${people === 1 ? '' : 's'} move to the new date: both trip dates in Trip Coordination, the guides' customer lists and the website's seats left are updated, and a new invoice shows the new date. Payments, balance and pickup stay the same. Send the new invoice to the customer from this booking.`,
        },
      ]}
      onClose={onClose}
      onSubmit={async (values) => {
        const body = values.departure_id === NEW_DATE
          ? { start_date: values.start_date }
          : { departure_id: values.departure_id, allow_full: Boolean(values.allow_full) };
        const { data } = await api(`/bookings/${booking.id}/move`, { method: 'POST', body: { ...body, reason: values.reason } });
        toast(`Moved to ${date(data.start_date)}${data.created ? ' (new date added to Trip Coordination)' : ''}`);
        onMoved();
      }}
    />
  );
}

export function BookingDetailModal({ bookingId, onClose, onChanged }) {
  const toast = useToast();
  const { lookups, user } = useAdmin();
  const [booking, setBooking] = useState(null);
  const [paying, setPaying] = useState(false);
  const [refunding, setRefunding] = useState(false);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [moving, setMoving] = useState(false);
  const [cancellingPeople, setCancellingPeople] = useState(false);

  const load = async () => {
    try {
      const { data } = await api(`/bookings/${bookingId}`);
      setBooking(data);
    } catch (error) {
      toast(error.message, 'error');
      onClose();
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookingId]);

  // Invoice actions (saved PDF → WhatsApp / download / view)
  const invoice = useInvoiceActions();
  const [waMessages, setWaMessages] = useState([]);
  useEffect(() => {
    api(`/bookings/${bookingId}/whatsapp`).then(({ data }) => setWaMessages(data || [])).catch(() => setWaMessages([]));
  }, [bookingId, invoice.busy]);

  const changed = () => {
    load();
    onChanged?.();
  };

  const setStatus = async (status) => {
    if (status === 'cancelled' && !window.confirm('Cancel this booking? Its seats are released.')) return;
    try {
      await api(`/bookings/${booking.id}`, { method: 'PATCH', body: { status } });
      toast('Status updated');
      changed();
    } catch (error) {
      toast(error.message, 'error');
    }
  };

  if (!booking) return null;

  // Edit: price per person (without GST); the total is price × people + GST − coupon.
  // A booking without price options can also change transport (with ⇄ without):
  // then there is a price per person for each, total = with × price + without × price.
  const editPeople = Math.max(1, Number(booking.people) || 1);
  const editTripAmount = (Number(booking.amount) + (Number(booking.discount_amount) || 0)) / (1 + Number(lookups?.gstPercent ?? 5) / 100);
  const round2 = (n) => Math.round(n * 100) / 100;
  const editPerPerson = round2(editTripAmount / editPeople);
  const canChangeTransport = !booking.tickets?.length && booking.status !== 'transferred';
  const editTrip = lookups?.trips?.find((t) => t.id === booking.trip_id);
  const listWith = Number(editTrip?.with_transport_price || editTrip?.price) || 0;
  const listWithout = Number(editTrip?.without_transport_price || editTrip?.price) || 0;
  const bookedWith = Number(booking.with_transport_people) || 0;
  const bookedWithout = Number(booking.without_transport_people) || 0;
  // Starting prices: what this booking pays now (a mixed booking: the trip's
  // prices scaled to its amount); a mode it does not have yet: the trip's price
  const mixFactor = bookedWith && bookedWithout && (bookedWith * listWith + bookedWithout * listWithout) > 0
    ? editTripAmount / (bookedWith * listWith + bookedWithout * listWithout) : 0;
  const editStart = {
    with_transport_people: bookedWith,
    without_transport_people: bookedWithout,
    price_with: mixFactor ? round2(listWith * mixFactor) : bookedWith ? editPerPerson : listWith,
    price_without: mixFactor ? round2(listWithout * mixFactor) : bookedWithout ? editPerPerson : listWithout,
  };
  const editWith = (values) => Math.max(0, Number(values.with_transport_people) || 0);
  const editWithout = (values) => Math.max(0, Number(values.without_transport_people) || 0);
  const editBaseOf = (values) => (canChangeTransport
    ? round2(editWith(values) * (Number(values.price_with) || 0) + editWithout(values) * (Number(values.price_without) || 0))
    : round2((Number(values.price_per_person) || 0) * editPeople));
  const editTotalLine = (values) => {
    const g = Number(lookups?.gstPercent ?? 5);
    const off = Number(booking.discount_amount) || 0;
    const base = editBaseOf(values);
    const total = round2(base * (1 + g / 100) - off);
    const coupon = off > 0 ? ` − Coupon ${booking.coupon_code} ${money(off)}` : '';
    return `${money(base)} + GST ${g}%${coupon} = Total ${money(total)} · Already paid: ${money(booking.amount_paid)}`;
  };
  // Price or transport changed: the amount is sent (otherwise left exactly as it is)
  const editAmountChanged = (values) => (canChangeTransport
    ? ['with_transport_people', 'without_transport_people', 'price_with', 'price_without']
      .some((k) => String(values[k]) !== String(editStart[k]))
    : String(values.price_per_person) !== String(editPerPerson));

  const rows = [
    ['Customer', booking.customer_name],
    ['Phone', booking.customer_phone],
    ['Email', booking.customer_email || '—'],
    ['Trip', booking.trip_name || '—'],
    ['Dates', `${date(booking.trek_start_date)}${booking.trek_end_date && booking.trek_end_date !== booking.trek_start_date ? ` → ${date(booking.trek_end_date)}` : ''}${Number(booking.is_custom_trip) ? ' (custom)' : ''}`],
    ['People', booking.tickets?.length
      ? `${booking.people} (${booking.tickets.map((t) => `${t.people} × ${t.label} at ${money(t.price)}`).join(', ')})`
      : `${booking.people} (${booking.with_transport_people} with transport, ${booking.without_transport_people} without)`],
    ['Pickup', booking.pickup_name || '—'],
    ['Booked on', `${dateTime(booking.booked_at)}${booking.merchant_order_id ? ' · on the website' : ''}`],
    ['Sold by', booking.sold_by_name || 'Not assigned'],
    ...(booking.referred_by ? [['Referred by', referralText(booking)]] : []),
    ['Trip amount (without GST)', money(Number(booking.amount) / (1 + Number(lookups?.gstPercent ?? 5) / 100))],
    [`GST (${Number(lookups?.gstPercent ?? 5)}%)`, money(Number(booking.amount) - Number(booking.amount) / (1 + Number(lookups?.gstPercent ?? 5) / 100))],
    ...(booking.coupon_code ? [['Coupon', `${booking.coupon_code} · −${money(booking.discount_amount)} (after GST)`]] : []),
    ['Total (incl. GST)', money(booking.amount)],
    ['Paid', money(booking.amount_paid)],
    ['Balance', money(booking.balance_amount)],
    ['Payment', `${label(booking.payment_type)} · ${label(booking.payment_status)}`],
    ...(Number(booking.refund_amount) > 0
      ? [['Refunded', `${money(booking.refund_amount)} · ${dateTime(booking.refunded_at)}`]]
      : []),
  ];
  const info = booking.refundInfo || {};
  const canRefund = user?.modules?.includes('payments') && info.refundable > 0;
  // Deleting removes its payments too, so it needs the Payments screen as well
  const canDelete = user?.modules?.includes('bookings') && user?.modules?.includes('payments');
  // Some of the people on the booking cancel (not all: that is status Cancelled)
  const canCancelPeople = Number(booking.people) > 1 && !['cancelled', 'transferred'].includes(booking.status);

  const checkRefund = async (refund) => {
    try {
      const { data } = await api(`/refunds/${refund.id}/check`, { method: 'POST' });
      toast(data.state === 'pending' ? 'Still processing at PhonePe' : `Refund ${data.state}`, data.state === 'failed' ? 'error' : 'success');
      changed();
    } catch (error) {
      toast(error.message, 'error');
    }
  };

  return (
    <>
      <Modal
        wide
        title={`Booking ${booking.booking_ref}`}
        onClose={onClose}
        footer={
          <>
            <button className="btn whatsapp-btn" onClick={() => invoice.send(booking)} disabled={invoice.busy === booking.id}>{invoice.busy === booking.id ? 'Preparing invoice…' : 'Send invoice on WhatsApp'}</button>
            <button className="btn alt" onClick={() => invoice.view(booking)}>View invoice</button>
            <button className="btn alt" onClick={() => invoice.download(booking)}>Download PDF</button>
            <a className="btn alt" href={whatsappLink(booking.customer_phone)} target="_blank" rel="noreferrer">WhatsApp</a>
            <a className="btn alt" href={`tel:${booking.customer_phone}`}>Call</a>
            <button className="btn alt" onClick={() => setEditing(true)}>Edit</button>
            {booking.status !== 'transferred' && (
              <button className="btn alt" onClick={() => setMoving(true)}>Change date</button>
            )}
            {canCancelPeople && (
              <button className="btn alt" onClick={() => setCancellingPeople(true)}>Cancel people</button>
            )}
            {Number(booking.balance_amount) > 0 && booking.status !== 'cancelled' && (
              <button className="btn" onClick={() => setPaying(true)}>Collect balance</button>
            )}
            {canRefund && <button className={`btn ${booking.status === 'cancelled' ? 'danger' : 'alt'}`} onClick={() => setRefunding(true)}>Refund</button>}
            {canDelete && <button className="btn danger" onClick={() => setDeleting(true)}>Delete booking</button>}
          </>
        }
      >
        <div className="modal-section">
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 14 }}>
            <BookedVia booking={booking} />
            <Pill value={booking.status} />
            <Pill value={booking.payment_status} />
            <span className="muted" style={{ marginLeft: 'auto' }}>Status</span>
            <select className="inline-select" value={booking.status} onChange={(e) => setStatus(e.target.value)}>
              {BOOKING_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </div>
          <div className="details" style={{ padding: 0 }}>
            {rows.map(([title, value]) => (
              <div key={title}><small>{title}</small><b>{value}</b></div>
            ))}
          </div>
          {booking.notes && <p className="muted" style={{ marginBottom: 0 }}>📝 {booking.notes}</p>}
        </div>

        <BookingTravellers booking={booking} onChanged={changed} />
        <BookingParty booking={booking} onChanged={changed} />

        <div className="modal-section">
          <h3>Payments</h3>
          {booking.merchant_order_id && (
            <p className="muted" style={{ marginTop: 0 }}>
              Online (PhonePe) · Order {booking.merchant_order_id}
              {booking.payment_transaction_id ? ` · Txn ${booking.payment_transaction_id}` : ''}
              {booking.paid_at ? ` · ${dateTime(booking.paid_at)}` : ''}
            </p>
          )}
          {booking.payments.length === 0 ? (
            <p className="muted">No payments recorded in the admin.</p>
          ) : (
            <table className="table">
              <thead><tr><th>Date</th><th>Amount</th><th>Method</th><th>Reference</th><th>By</th><th>Note</th></tr></thead>
              <tbody>
                {booking.payments.map((p) => (
                  <tr key={p.id}>
                    <td>{dateTime(p.paid_at)}</td>
                    <td><b>{money(p.amount)}</b></td>
                    <td>{label(p.method)}</td>
                    <td>{p.reference || '—'}</td>
                    <td>{p.received_by_name || '—'}</td>
                    <td>{p.note || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {waMessages.length > 0 && (
          <div className="modal-section">
            <h3>Invoices sent on WhatsApp</h3>
            <table className="table">
              <thead><tr><th>Sent</th><th>To</th><th>Status</th><th>Last update</th></tr></thead>
              <tbody>
                {waMessages.map((m) => (
                  <tr key={m.id}>
                    <td>{dateTime(m.created_at)}</td>
                    <td>+{m.to_phone}</td>
                    <td><Pill value={m.status} />{m.error && <small className="refund-error">{m.error}</small>}</td>
                    <td>{dateTime(m.updated_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {(booking.refunds?.length > 0 || booking.status === 'cancelled') && (
          <div className="modal-section">
            <h3>Refunds</h3>
            {(booking.status === 'cancelled' || booking.refunds?.length > 0) && (
              <p className="muted" style={{ marginTop: 0 }}>
                Paid {money(info.paid)} · Refunded {money(info.refunded)}
                {info.pending > 0 ? ` · In process ${money(info.pending)}` : ''} · Can still refund {money(info.refundable)}
                {' · '}{info.policyNote}
              </p>
            )}
            {!booking.refunds?.length ? (
              <p className="muted" style={{ marginBottom: 0 }}>No refunds yet.</p>
            ) : (
              <table className="table">
                <thead><tr><th>Date</th><th>Amount</th><th>Via</th><th>Status</th><th>Reference</th><th>By</th><th>Reason</th><th /></tr></thead>
                <tbody>
                  {booking.refunds.map((r) => (
                    <tr key={r.id}>
                      <td>{dateTime(r.completed_at || r.created_at)}</td>
                      <td><b>{money(r.amount)}</b></td>
                      <td>{r.mode === 'phonepe' ? 'PhonePe (original payment)' : label(r.method)}</td>
                      <td><Pill value={r.state === 'pending' ? 'in_process' : r.state} />{r.error_message && <small className="refund-error">{r.error_message}</small>}</td>
                      <td>{r.mode === 'phonepe' ? <span title={r.phonepe_refund_id || ''}>{r.merchant_refund_id}</span> : r.reference || '—'}</td>
                      <td>{r.initiated_by_name || '—'}</td>
                      <td>{r.reason || '—'}</td>
                      <td>{r.mode === 'phonepe' && r.state === 'pending' && <button className="link" onClick={() => checkRefund(r)}>Check status</button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </Modal>

      {paying && (
        <PaymentModal
          booking={booking}
          onClose={() => setPaying(false)}
          onSaved={() => {
            setPaying(false);
            changed();
          }}
        />
      )}

      {invoice.dialog}

      {refunding && (
        <RefundModal
          bookingId={booking.id}
          onClose={() => setRefunding(false)}
          onSaved={() => {
            setRefunding(false);
            changed();
          }}
        />
      )}

      {cancellingPeople && (
        <CancelPeopleModal
          booking={booking}
          priceWith={editStart.price_with}
          priceWithout={editStart.price_without}
          gstPercent={Number(lookups?.gstPercent ?? 5)}
          canRefund={Boolean(user?.modules?.includes('payments'))}
          onClose={() => setCancellingPeople(false)}
          onSaved={() => {
            setCancellingPeople(false);
            changed();
          }}
        />
      )}

      {moving && (
        <ChangeDateModal
          booking={booking}
          onClose={() => setMoving(false)}
          onMoved={() => {
            setMoving(false);
            changed();
          }}
        />
      )}

      {deleting && (
        <FormModal
          title={`Delete ${booking.booking_ref}`}
          submitLabel="Delete booking"
          fields={[
            {
              name: 'what',
              label: 'This cannot be undone',
              type: 'info',
              full: true,
              text: [
                `${booking.customer_name || 'Customer'} · ${booking.trip_name || 'Trip'} · ${booking.people} people · Total ${money(booking.amount)} · Paid ${money(booking.amount_paid)}.`,
                ' Deleted everywhere: the booking, its payments and refunds, saved invoices, WhatsApp messages',
                booking.merchant_order_id ? ' and its PhonePe payment record' : '',
                '.',
                booking.status !== 'cancelled' ? ` Its ${booking.people} seat${Number(booking.people) === 1 ? '' : 's'} go back to the trip date.` : '',
                booking.coupon_code ? ` Coupon ${booking.coupon_code} gets its use back.` : '',
                ' The customer is kept. Refund the customer first if money is owed.',
              ].join(''),
            },
            {
              name: 'confirm', label: `Type ${booking.booking_ref} to confirm`, required: true, full: true,
              placeholder: booking.booking_ref,
            },
          ]}
          onClose={() => setDeleting(false)}
          onSubmit={async (values) => {
            if (String(values.confirm).trim().toUpperCase() !== String(booking.booking_ref).toUpperCase()) {
              throw new Error(`Type ${booking.booking_ref} exactly to delete this booking`);
            }
            await api(`/bookings/${booking.id}`, { method: 'DELETE', body: { confirm: values.confirm } });
            toast(`Booking ${booking.booking_ref} deleted`);
            setDeleting(false);
            onChanged?.();
            onClose();
          }}
        />
      )}

      {editing && (
        <FormModal
          title={`Edit ${booking.booking_ref}`}
          initial={{ ...booking, price_per_person: editPerPerson, ...editStart }}
          fields={[
            // Transport: move people between with and without (same number of people)
            ...(canChangeTransport ? [
              {
                name: 'with_transport_people', label: 'People with transport', type: 'number', min: 0, max: editPeople,
                hint: (values) => {
                  const sum = editWith(values) + editWithout(values);
                  return sum !== editPeople
                    ? `⚠ With + without must be ${editPeople} (now ${sum})`
                    : `Booked: ${bookedWith} with, ${bookedWithout} without`;
                },
              },
              { name: 'without_transport_people', label: 'People without transport', type: 'number', min: 0, max: editPeople },
            ] : []),
            {
              name: 'pickup_point_id',
              label: 'Pickup point',
              type: 'select',
              required: canChangeTransport,
              // Nobody with transport: no pickup
              hidden: (values) => canChangeTransport && editWith(values) === 0,
              options: (lookups?.pickupPoints || [])
                .filter((p) => p.trip_id === booking.trip_id)
                .map((p) => ({ value: p.id, label: p.name })),
            },
            ...(canChangeTransport ? [
              {
                name: 'price_with', label: 'Price per person with transport (₹, without GST)', type: 'number', min: 0, step: '0.01',
                hidden: (values) => editWith(values) === 0,
                hint: (values) => (editWithout(values) === 0 ? editTotalLine(values) : `Trip price: ${money(listWith)}`),
              },
              {
                name: 'price_without', label: 'Price per person without transport (₹, without GST)', type: 'number', min: 0, step: '0.01',
                hidden: (values) => editWithout(values) === 0,
                hint: (values) => (editWith(values) === 0 ? editTotalLine(values) : `Trip price: ${money(listWithout)} · ${editTotalLine(values)}`),
              },
            ] : [
              {
                name: 'price_per_person', label: `Price per person (₹, without GST) · ${editPeople} people`, type: 'number', min: 0, step: '0.01',
                hint: (values) => `× ${editPeople} people = ${editTotalLine(values)}`,
              },
            ]),
            soldByField(lookups, booking),
            { name: 'notes', label: 'Notes', type: 'textarea', full: true },
          ]}
          onClose={() => setEditing(false)}
          onSubmit={async (values) => {
            await api(`/bookings/${booking.id}`, {
              method: 'PATCH',
              body: {
                pickup_point_id: canChangeTransport && editWith(values) === 0 ? '' : values.pickup_point_id,
                ...(canChangeTransport ? { with_transport_people: editWith(values), without_transport_people: editWithout(values) } : {}),
                // Only when the price or transport was changed (an unchanged rounded price would move the total by paise)
                trip_amount: editAmountChanged(values) ? editBaseOf(values) : '',
                notes: values.notes,
                sold_by: values.sold_by ?? '',
              },
            });
            toast('Booking updated');
            setEditing(false);
            changed();
          }}
        />
      )}
    </>
  );
}
