// Festive effects on the website, by date (India time):
//   'christmas'  1 – 25 December   → snow, lights, Santa hat, tree + "Merry Christmas"
//   'newyear'    26 Dec – 6 Jan    → confetti, lights, countdown / fireworks
// Outside these dates: nothing (the effect's code is not even downloaded).
// Preview any time with ?festive=christmas or ?festive=newyear in the address
// (?festive=off hides it).

const SEASONS = ['christmas', 'newyear'];

// Today's month and day in India (the site's customers), whatever the device clock zone
function indiaDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'numeric', year: 'numeric' })
    .formatToParts(now)
    .reduce((acc, p) => ({ ...acc, [p.type]: Number(p.value) }), {});
  return { day: parts.day, month: parts.month, year: parts.year };
}

// ?festive=… in the address (a preview): 'christmas' / 'newyear' / null (off),
// or undefined when the address does not say
export function urlSeason() {
  if (typeof window === 'undefined') return undefined;
  // Forgiving: christmas / christma / xmas, newyear / new-year / ny
  const wanted = String(new URLSearchParams(window.location.search).get('festive') || '').toLowerCase().replace(/[^a-z]/g, '');
  if (!wanted) return undefined;
  if (wanted === 'off') return null;
  if (wanted.startsWith('chris') || wanted === 'xmas') return 'christmas';
  if (wanted.startsWith('new') || wanted === 'ny') return 'newyear';
  if (wanted.startsWith('count') || wanted.startsWith('fire')) return 'newyear';
  return SEASONS.includes(wanted) ? wanted : undefined;
}

/**
 * What to show, from the admin's switch (Settings → Festive effects):
 * 'auto' = by the dates, 'christmas' / 'newyear' = that one now, 'off' = none.
 * A ?festive=… address (preview) wins over the switch.
 */
export function festiveSeasonFor(mode = 'auto', now = new Date()) {
  const fromUrl = urlSeason();
  if (fromUrl !== undefined) return fromUrl;
  if (mode === 'off') return null;
  if (SEASONS.includes(mode)) return mode;
  return festiveSeason(now);
}

// By the dates only
export function festiveSeason(now = new Date()) {
  const { day, month } = indiaDate(now);
  if (month === 12 && day >= 1 && day <= 25) return 'christmas';
  if ((month === 12 && day >= 26) || (month === 1 && day <= 6)) return 'newyear';
  return null;
}

// Previews of the New Year midnight: ?festive=countdown (the last 15 seconds,
// then fireworks) or ?festive=fireworks (fireworks at once); otherwise null
export function festivePreview() {
  if (typeof window === 'undefined') return null;
  const wanted = String(new URLSearchParams(window.location.search).get('festive') || '').toLowerCase();
  if (wanted.startsWith('count')) return 'countdown';
  if (wanted.startsWith('fire')) return 'fireworks';
  return null;
}

// 1 January <year>, 00:00 in India (= 31 December, 18:30 UTC)
export function newYearMidnight(year) {
  return Date.UTC(year - 1, 11, 31, 18, 30);
}

// The year being welcomed: 2027 from 27 Dec 2026 to 6 Jan 2027
export function newYearNumber(now = new Date()) {
  const { month, year } = indiaDate(now);
  return month === 12 ? year + 1 : year;
}
