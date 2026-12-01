// Search-friendly title and quick answers for a trip page, with the words
// people type into Google:
//   "Netravati Peak Trek from Bangalore · 2 Days · ₹1,999 | The Fitness Gone Wild"
// The server uses the same rules (apps/server/src/utils/tripSeo.js) for the
// page it sends; keep both the same, or the title changes once the page loads
// and Google sees FAQ data that is not on the page.
const SITE_NAME = 'The Fitness Gone Wild';
const TREK_CATEGORY_IDS = [1, 2];

const clean = (text) => String(text || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/\s+/g, ' ').trim();

// "2" -> "2 Days", "2 days" -> "2 Days"; empty when the name already says it ("(1D)", "3D 2N")
export function daysText(trip) {
  const label = clean(trip.duration_label);
  if (!label || /\(\s*\d+\s*D\s*\)|\b\d+\s*D\b|\bdays?\b/i.test(clean(trip.name))) return '';
  if (/^\d+$/.test(label)) return `${label} ${Number(label) === 1 ? 'Day' : 'Days'}`;
  return label.replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

// "from Bangalore" (the city most people search for), else the first departure city
export function fromText(trip) {
  if (/\bfrom\b/i.test(clean(trip.name))) return '';
  const cities = (trip.departure_cities || []).map((c) => clean(c.name)).filter(Boolean);
  if (!cities.length) return '';
  const city = (cities.find((c) => /bangalore|bengaluru/i.test(c)) || cities[0]).replace(/bengaluru/i, 'Bangalore');
  // The name already says it ("… Hyderabad to Hyderabad")
  const name = clean(trip.name).toLowerCase();
  if (name.includes(city.toLowerCase()) || (city === 'Bangalore' && name.includes('bengaluru'))) return '';
  return `from ${city}`;
}

// Lowest price shown (without transport when there is one)
function lowestPrice(trip) {
  const prices = [trip.without_transport_price, trip.price, trip.with_transport_price].map(Number).filter((p) => p > 0);
  return prices.length ? Math.min(...prices) : null;
}
const rupees = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

const isTrek = (trip) => TREK_CATEGORY_IDS.includes(Number(trip.category_id));

// Other names people search for it (admin: "Other names people search")
export const otherNames = (trip) => clean(trip.search_names).split(/[,\n]/).map((s) => s.trim()).filter(Boolean).slice(0, 6);

export function seoTitle(trip) {
  const price = lowestPrice(trip);
  const parts = [
    [clean(trip.name), fromText(trip)].filter(Boolean).join(' '),
    daysText(trip),
    price ? rupees(price) : '',
  ].filter(Boolean);
  return `${parts.join(' · ')} | ${SITE_NAME}`;
}

/** [[question, answer], …] from the trip's data; includes: what is included */
export function quickAnswers(trip, { includes = [] } = {}) {
  const name = clean(trip.name);
  const word = isTrek(trip) ? 'trek' : 'trip';
  const price = lowestPrice(trip);
  const cities = (trip.departure_cities || []).map((c) => clean(c.name)).filter(Boolean);
  const list = [];
  const days = daysText(trip) || clean(trip.duration_label);
  if (days) list.push([`How many days is the ${name}?`, `${days}${trip.distance_label ? `, covering about ${clean(trip.distance_label)}` : ''}.`]);
  if (isTrek(trip) && trip.difficulty) list.push([`How difficult is the ${name}?`, `It is a ${clean(trip.difficulty).toLowerCase()} ${word}.`]);
  if (price) list.push([`What is the price of the ${name}?`, `From ${rupees(price)} per person${trip.price_note ? ` (${clean(trip.price_note)})` : ''}.`]);
  if (cities.length) list.push([`Where does the ${name} start from?`, `Departs from ${cities.join(', ')}.`]);
  if (includes.length) list.push([`What is included in the ${name}?`, `${includes.slice(0, 8).map(clean).join(', ')}.`]);
  const names = otherNames(trip);
  if (names.length) list.push([`Is the ${name} the same as ${names[0]}?`, `Yes. It is also called ${names.join(', ')}.`]);
  return list;
}
