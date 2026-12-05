// Combined bookings ("party"): a small tag next to a customer's name,
// e.g. "👥 Party of 5 · with Ravi" (bookings of one trip date travelling together)

// Plain text for CSV / Excel
export const partyText = (row) => {
  const p = row?.party;
  if (!p) return '';
  const others = p.bookings.filter((b) => Number(b.id) !== Number(row.id)).map((b) => b.customer_name);
  return `Party of ${p.people}${others.length ? ` with ${others.join(', ')}` : ''}`;
};

export default function PartyTag({ row }) {
  const p = row?.party;
  if (!p) return null;
  const isLead = Number(p.lead_id) === Number(row.id);
  return (
    <div>
      <span className="party-tag" title={p.bookings.map((b) => `${b.booking_ref} · ${b.customer_name} · ${b.people}`).join('\n')}>
        👥 {partyText(row)}{isLead ? ' · lead' : ''}
      </span>
    </div>
  );
}
