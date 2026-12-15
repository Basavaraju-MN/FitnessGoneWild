import { getTrekCategories, getTreksByCategory } from './treks';

/*
 * One shared place for the trip categories and each category's trips.
 *
 * - Every list is fetched once per visit, however many components ask
 *   (the trips section and the footer share one categories request).
 * - Lists are also kept on the device for a day, so a returning visitor
 *   sees the trips at once while a fresh copy loads in the background.
 * - After the first category is on screen, the other categories are
 *   loaded quietly one by one, in the admin's category order, so a tap
 *   on any category shows its trips straight away.
 */

const STORE_KEY = 'fgw-trips-v1';
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

export const treksCache = new Map(); // categoryId -> trips (fresh this visit)
let categoriesCache = null;
const pending = new Map(); // request key -> promise (no duplicate requests)

/* ---------- Saved on the device ---------- */

let saved = { categories: null, treks: {} };
try {
  const raw = JSON.parse(window.localStorage.getItem(STORE_KEY) || 'null');
  if (raw && Date.now() - raw.savedAt < MAX_AGE_MS) saved = raw;
} catch {
  // Private mode or bad data: start empty
}

let saveTimer = null;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      window.localStorage.setItem(STORE_KEY, JSON.stringify({ ...saved, savedAt: Date.now() }));
    } catch {
      // Storage full or blocked: the in-memory copy still works
    }
  }, 500);
}

/** Last saved lists (may be up to a day old): shown while fresh ones load. */
export const savedCategories = () => categoriesCache || saved.categories || null;
export const savedTreks = (categoryId) =>
  treksCache.get(categoryId) || saved.treks?.[categoryId] || null;

/* ---------- Fetching ---------- */

function once(key, load) {
  if (pending.has(key)) return pending.get(key);
  const promise = load().finally(() => pending.delete(key));
  pending.set(key, promise);
  return promise;
}

/** Categories, in the admin's order. */
export function loadCategories() {
  if (categoriesCache) return Promise.resolve(categoriesCache);
  return once('categories', async () => {
    const data = await getTrekCategories();
    categoriesCache = data;
    saved.categories = data;
    persist();
    return data;
  });
}

/** One category's trips (fetched once per visit). */
export function loadTreks(categoryId) {
  if (treksCache.has(categoryId)) return Promise.resolve(treksCache.get(categoryId));
  return once(`treks:${categoryId}`, async () => {
    const data = await getTreksByCategory(categoryId);
    treksCache.set(categoryId, data);
    saved.treks = { ...saved.treks, [categoryId]: data };
    persist();
    return data;
  });
}

/* ---------- Background loading of the other categories ---------- */

let prefetching = false;
const idle = () =>
  new Promise((resolve) => {
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(() => resolve(), { timeout: 1500 });
    } else {
      setTimeout(resolve, 200);
    }
  });

/** Loads every category's trips one at a time, in order, when the page is idle. */
export async function prefetchAllTreks(categories) {
  if (prefetching || !Array.isArray(categories)) return;
  prefetching = true;
  try {
    for (const category of categories) {
      if (treksCache.has(category.id)) continue;
      // Skip when the visitor saves data or is on a very slow connection
      const net = navigator.connection;
      if (net?.saveData || /(^|-)2g$/.test(net?.effectiveType || '')) break;
      await idle();
      try {
        await loadTreks(category.id);
      } catch {
        // One failed category is retried when the visitor opens it
      }
    }
  } finally {
    prefetching = false;
  }
}

// Start the categories request as soon as this file loads, before the
// trips section has even rendered.
if (typeof window !== 'undefined') {
  loadCategories().catch(() => {});
}
