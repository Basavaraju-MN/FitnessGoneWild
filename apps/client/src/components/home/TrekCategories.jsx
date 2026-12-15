import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Search, X } from 'lucide-react';
import SectionHeader from '../common/SectionHeader';
import CityPicker, { RegionPicker } from '../common/CityPicker';
import TrekCard from './TrekCard';
import { usePlaces } from '../../context/PlacesContext';
import { trackContact } from '../../utils/metaPixel';
import { whatsappUrl } from '../../utils/whatsapp';
import '../../styles/places.css';

import {
  loadCategories,
  loadTreks,
  prefetchAllTreks,
  savedCategories,
  savedTreks,
  treksCache,
} from '../../api/tripStore';

// 3 cards per row x 3 rows
const TREKS_PER_PAGE = 9;

// Kept outside the component so the list comes back as it was
// (same tab, same "View more" state) after returning from a trek's
// details page. Resets on a full page reload.
const listMemory = {
  categoryId: null,
  visibleCount: TREKS_PER_PAGE,
};


// Text a trek can be found by: name, short description, duration, region, cities
const plain = (html) => String(html || '').replace(/<[^>]*>/g, ' ');
const searchText = (trek) => [
  trek.name,
  plain(trek.blurb),
  trek.duration_label,
  trek.difficulty,
  trek.region?.name,
  ...(trek.departure_cities || []).map((c) => c.name),
].filter(Boolean).join(' ').toLowerCase();

// "View more …" in one word for the open tab: treks, tours, or trips (anything else)
const moreLabel = (category) => {
  const name = String(category?.name || '').toLowerCase();
  if (!name || name.includes('trek')) return 'treks';
  if (name.includes('tour')) return 'tours';
  return 'trips';
};

// Section text: which city the transport leaves from
const describe = (city) =>
  `Every trip below has confirmed dates, transport from ${city ? city.name : 'your departure city'} and a leader assigned.`;

export default function TrekCategories({ onTrekSelect, children }) {
  // Featured trips, Why us and Reviews are passed in as children and drawn
  // inside this section, so the category row stays pinned under the header
  // until halfway through the reviews (places.css). The section box ends at
  // the middle of the reviews: --reviews-half is half their height.
  useEffect(() => {
    const trips = document.getElementById('trips');
    const reviews = document.getElementById('reviews');
    if (!children || !trips || !reviews || typeof ResizeObserver === 'undefined') return undefined;
    const measure = () => trips.style.setProperty('--reviews-half', `${Math.round(reviews.offsetHeight / 2)}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(reviews);
    return () => observer.disconnect();
  });

  const { city, region, setRegionId, setCityId, matches, countTreks, hasPlaces } = usePlaces();

  // Lists saved on this device (up to a day old) show at once; fresh ones follow
  const [categories, setCategories] = useState(savedCategories() || []);
  const [activeCategoryId, setActiveCategoryId] = useState(
    listMemory.categoryId ?? savedCategories()?.[0]?.id ?? null
  );

  const [treks, setTreks] = useState(
    savedTreks(listMemory.categoryId ?? savedCategories()?.[0]?.id) || []
  );
  const [visibleCount, setVisibleCount] = useState(
    listMemory.visibleCount
  );

  useEffect(() => {
    listMemory.categoryId = activeCategoryId;
    listMemory.visibleCount = visibleCount;
  }, [activeCategoryId, visibleCount]);

  const handleCategoryChange = (categoryId) => {
    if (categoryId === activeCategoryId) return;

    setVisibleCount(TREKS_PER_PAGE);
    setActiveCategoryId(categoryId);

    // The category row is pinned under the header (places.css): when the
    // visitor is already down in the trips, show the new ones from the start
    const row = document.querySelector('#trips .tabs-carousel');
    const grid = document.querySelector('#trips .content-grid');
    if (!row || !grid) return;
    const pinnedBottom = row.getBoundingClientRect().bottom;
    const gridTop = grid.getBoundingClientRect().top;
    if (gridTop < pinnedBottom) {
      window.scrollTo({ top: window.scrollY + gridTop - pinnedBottom - 16, behavior: 'smooth' });
    }
  };

  // Keeps the View more / View less buttons at the same spot on
  // screen when the list shrinks, so the page does not jump.
  const buttonsRef = useRef(null);
  const buttonsTopRef = useRef(null);

  useLayoutEffect(() => {
    if (buttonsTopRef.current === null || !buttonsRef.current) {
      return;
    }

    const newTop = buttonsRef.current.getBoundingClientRect().top;
    window.scrollBy({
      top: newTop - buttonsTopRef.current,
      behavior: 'instant',
    });

    buttonsTopRef.current = null;
  }, [visibleCount]);

  const [categoryLoading, setCategoryLoading] = useState(!savedCategories());
  const [trekLoading, setTrekLoading] = useState(false);

  const [error, setError] = useState('');

  // Load trek categories
  useEffect(() => {
    const controller = new AbortController();

    const fetchCategories = async () => {
      try {
        if (!savedCategories()) setCategoryLoading(true);
        setError('');

        const data = await loadCategories();
        if (controller.signal.aborted) return;

        setCategories(data);

        // Keep the remembered tab; otherwise start on the first one
        setActiveCategoryId((current) =>
          data.some((category) => category.id === current)
            ? current
            : data[0]?.id ?? null
        );
      } catch (err) {
        if (controller.signal.aborted) {
          return;
        }

        console.error(
          'Failed to load trek categories:',
          err
        );

        setError(
          'Unable to load trip categories. Please try again.'
        );
      } finally {
        if (!controller.signal.aborted) {
          setCategoryLoading(false);
        }
      }
    };

    fetchCategories();

    return () => controller.abort();
  }, []);

  // Load treks when category changes
  useEffect(() => {
    if (!activeCategoryId) {
      return;
    }

    // Abort the previous request so a slow response for an old
    // category cannot overwrite the treks of the selected one.
    const controller = new AbortController();

    // Show what is already loaded (or saved on this device) straight away,
    // with no loading text; fresh trips replace it when they arrive
    const cached = savedTreks(activeCategoryId);

    const fetchTreks = async () => {
      try {
        if (cached) {
          setTreks(cached);
        } else {
          setTrekLoading(true);
        }
        setError('');

        const data = await loadTreks(activeCategoryId);
        // A newer tab was picked meanwhile: its own request shows its trips
        if (controller.signal.aborted) return;

        setTreks(data);
        // First trips are on screen: load the other categories in the background
        prefetchAllTreks(savedCategories());
      } catch (err) {
        if (controller.signal.aborted) {
          return;
        }

        console.error(
          'Failed to load treks:',
          err
        );

        // A failed background refresh keeps the cached treks on screen
        if (cached) {
          return;
        }

        setTreks([]);
        setError(
          'Unable to load trips. Please try again.'
        );
      } finally {
        if (!controller.signal.aborted) {
          setTrekLoading(false);
        }
      }
    };

    fetchTreks();

    return () => controller.abort();
  }, [activeCategoryId]);

  // Search: looks through the treks of every tab
  const [query, setQuery] = useState('');
  const [allTreks, setAllTreks] = useState([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const searching = query.trim().length > 0;

  useEffect(() => {
    if (!searching || categories.length === 0) return undefined;
    const controller = new AbortController();
    const load = async () => {
      setSearchLoading(categories.some((c) => !treksCache.has(c.id)));
      try {
        const lists = await Promise.all(categories.map(async (category) => {
          return loadTreks(category.id);
        }));
        if (controller.signal.aborted) return;
        const seen = new Set();
        setAllTreks(lists.flat().filter((trek) => !seen.has(trek.id) && seen.add(trek.id)));
      } catch {
        // Keep whatever was found so far
      } finally {
        if (!controller.signal.aborted) setSearchLoading(false);
      }
    };
    load();
    return () => controller.abort();
  }, [searching, categories]);

  useEffect(() => {
    setVisibleCount(TREKS_PER_PAGE);
  }, [query]);

  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const searchResults = allTreks
    .filter((trek) => matches(trek))
    .filter((trek) => {
      const text = searchText(trek);
      return words.every((word) => text.includes(word));
    });

  // Treks for the chosen city / region, and how many each tab has
  const shownTreks = searching ? searchResults : treks.filter((trek) => matches(trek));
  const tabCount = (categoryId) =>
    // Featured trips count only when they are also shown in their category
    countTreks((t) => (!Number(t.is_featured) || Number(t.featured_in_category) === 1) && t.category_id === categoryId);
  const filtering = hasPlaces && Boolean(city || region);

  // Tabs: a region can be set to show only some categories (in its order);
  // a region without that setting, or "All regions", shows every category
  const regionCategoryIds = region?.category_ids || [];
  const tabs = regionCategoryIds.length > 0
    ? regionCategoryIds
      .map((id) => categories.find((category) => category.id === id))
      .filter(Boolean)
    : categories;

  // The open tab is not shown for this region, or has nothing for this
  // city / region: move to one that has treks
  useEffect(() => {
    if (!activeCategoryId || tabs.length === 0) return;
    const shown = tabs.some((category) => category.id === activeCategoryId);
    if (shown && (!filtering || tabCount(activeCategoryId) > 0)) return;
    const next = tabs.find((category) => !filtering || tabCount(category.id) > 0) || tabs[0];
    if (next && next.id !== activeCategoryId) {
      setVisibleCount(TREKS_PER_PAGE);
      setActiveCategoryId(next.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtering, city?.id, region?.id, categories, activeCategoryId]);

  const nothingAnywhere = filtering && tabs.every((category) => tabCount(category.id) === 0);

  // Category tabs: one row between a ‹ arrow (left end) and a › arrow (right
  // end), as wide as the search bar. The row is a slider: › moves it along by
  // one category (the next one slides in on the right, the first slides out
  // on the left), ‹ moves it back; a swipe does the same on phones. The
  // window between the arrows always ends on a whole category, so none is
  // ever cut in half, and there is never a second row. All fit: no arrows.
  const tabsBoxRef = useRef(null);
  const tabsTrackRef = useRef(null);
  const tabsArrowRef = useRef(null);
  const [tabsLayout, setTabsLayout] = useState(null); // { edges: [[left, right], …], space, fits }
  const [tabStart, setTabStart] = useState(0); // first category in the window
  const tabsKey = tabs.map((category) => `${category.id}:${category.name}:${hasPlaces ? tabCount(category.id) : ''}`).join('|');

  const layoutTabs = () => {
    const box = tabsBoxRef.current;
    const track = tabsTrackRef.current;
    if (!box || !track || !box.clientWidth) return;
    // Half-pixel steps, so tiny screen rounding does not count as a change
    const half = (value) => Math.round(value * 2) / 2;
    const base = track.getBoundingClientRect().left;
    const edges = [...track.children].map((item) => {
      const rect = item.getBoundingClientRect();
      return [half(rect.left - base), half(rect.right - base)];
    });
    if (!edges.length) return;
    const boxGap = parseFloat(getComputedStyle(box).columnGap) || 0;
    const arrow = tabsArrowRef.current?.getBoundingClientRect().width || 42;
    const fits = edges[edges.length - 1][1] - edges[0][0] <= box.clientWidth - 4;
    const space = half(fits ? box.clientWidth : box.clientWidth - 2 * arrow - 2 * boxGap - 4);
    const next = { edges, space, fits };
    setTabsLayout((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
  };

  useLayoutEffect(() => {
    layoutTabs();
    const box = tabsBoxRef.current;
    if (!box) return undefined;
    // Web fonts change the widths once they have loaded
    document.fonts?.ready?.then(layoutTabs).catch(() => {});
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(layoutTabs);
    observer.observe(box);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabsKey, searching, nothingAnywhere, activeCategoryId]);

  // How many whole categories fit from a start, and where that start is
  const fitFrom = (start) => {
    const { edges, space } = tabsLayout;
    let end = start + 1; // always at least one
    while (end < edges.length && edges[end][1] - edges[start][0] <= space) end += 1;
    return { count: end - start, width: edges[end - 1][1] - edges[start][0] };
  };
  const offsetOf = (start) => (tabsLayout ? tabsLayout.edges[start][0] - tabsLayout.edges[0][0] : 0);
  // Furthest start: the last categories fill the window
  const lastStart = (() => {
    if (!tabsLayout || tabsLayout.fits) return 0;
    let start = tabs.length - 1;
    while (start > 0 && fitFrom(start - 1).count >= tabs.length - (start - 1)) start -= 1;
    return start;
  })();
  const startAt = Math.max(0, Math.min(tabStart, lastStart));
  const view = tabsLayout && !tabsLayout.fits ? fitFrom(startAt) : null;

  // The chosen category is brought into view when it changes (e.g. after a
  // region filter) and once the row is first measured; the arrows can then
  // move away from it freely
  const tabsReady = Boolean(tabsLayout) && !tabsLayout.fits;
  useLayoutEffect(() => {
    if (!tabsLayout || tabsLayout.fits) return;
    const index = tabs.findIndex((category) => category.id === activeCategoryId);
    if (index < 0) return;
    setTabStart((now) => {
      const from = Math.max(0, Math.min(now, lastStart));
      if (index < from) return index;
      let start = from;
      while (start < lastStart && index >= start + fitFrom(start).count) start += 1;
      return start;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCategoryId, tabsReady]);

  const slideTabs = (step) => setTabStart(Math.max(0, Math.min(lastStart, startAt + step)));
  // Phones: swipe left / right on the row
  const swipeStart = useRef(null);
  const onTabsTouchStart = (event) => { swipeStart.current = event.touches[0]?.clientX ?? null; };
  const onTabsTouchEnd = (event) => {
    const start = swipeStart.current;
    swipeStart.current = null;
    const end = event.changedTouches[0]?.clientX;
    if (start == null || end == null || Math.abs(end - start) < 40) return;
    slideTabs(end < start ? 1 : -1);
  };

  const tabCountOf = (category) => (hasPlaces ? tabCount(category.id) : null);

  const notifyMe = () => {
    trackContact('whatsapp_notify');
    const what = region ? `${region.name} trips` : 'treks';
    const from = city ? ` from ${city.name}` : '';
    const message = `Hi, please let me know when ${what}${from} open for booking.`;
    window.open(whatsappUrl(message), '_blank', 'noopener,noreferrer');
  };

  if (categoryLoading) {
    return (
      <section className={`section${children ? " has-extras" : ""}`} id="trips">
        <SectionHeader
          eyebrow="Pick your weekend"
          title="Upcoming departures"
          description={describe(city)}
        />

        <p>Loading trip categories...</p>
        {children}
      </section>
    );
  }

  return (
    <section className={`section${children ? " has-extras" : ""}`} id="trips">

      <SectionHeader
        eyebrow="Pick your weekend"
        title="Upcoming departures"
        description={describe(city)}
      />

      {/* Search + region + departure city */}
      <div className="trek-filter-bar">
        <label className="trek-search">
          <Search size={18} aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search trips, places or duration…"
            aria-label="Search trips"
          />
          {query && (
            <button type="button" className="trek-search-clear" aria-label="Clear search" onClick={() => setQuery('')}>
              <X size={16} aria-hidden="true" />
            </button>
          )}
        </label>

        {hasPlaces && <RegionPicker />}

        {hasPlaces && <CityPicker />}
      </div>

      {error && <p>{error}</p>}

      {searching && (
        <p className="trek-search-summary">
          {searchLoading
            ? 'Searching…'
            : `${shownTreks.length} trip${shownTreks.length === 1 ? '' : 's'} found for “${query.trim()}”${city ? ` from ${city.name}` : ''}${region ? ` in ${region.name}` : ''}`}
          <button type="button" className="outline btn-sm" onClick={() => setQuery('')}>Clear search</button>
        </p>
      )}

      {/* Categories */}
      {!nothingAnywhere && !searching && (
        <div
          className={`tabs-carousel ${view ? 'has-arrows' : ''}`}
          ref={tabsBoxRef}
          onTouchStart={onTabsTouchStart}
          onTouchEnd={onTabsTouchEnd}
        >
          {view && (
            <button type="button" className="tabs-nav tabs-nav-prev" aria-label="Previous categories" disabled={startAt === 0} onClick={() => slideTabs(-1)}>
              <ChevronLeft size={20} aria-hidden="true" />
            </button>
          )}

          {/* The window: exactly as wide as the whole categories in it; the
              row inside slides left / right */}
          <div className="tabs-window">
            <div className="tabs-viewport" style={view ? { width: `${Math.ceil(view.width)}px` } : undefined}>
              <div
                className="tabs tabs-track"
                ref={tabsTrackRef}
                style={view ? { transform: `translateX(-${offsetOf(startAt)}px)` } : undefined}
              >
                {tabs.map((category, index) => {
                  const n = tabCountOf(category);
                  const outside = Boolean(view) && (index < startAt || index >= startAt + view.count);
                  return (
                    <button
                      key={category.id}
                      tabIndex={outside ? -1 : undefined}
                      aria-hidden={outside || undefined}
                      className={[
                        'tab',
                        activeCategoryId === category.id ? 'active' : '',
                        filtering && n === 0 ? 'tab-empty' : '',
                      ].filter(Boolean).join(' ')}
                      onClick={() =>
                        handleCategoryChange(category.id)
                      }
                    >
                      {category.name}
                      {n !== null && <em>{n}</em>}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {view && (
            <button type="button" className="tabs-nav tabs-nav-next" aria-label="Next categories" disabled={startAt >= lastStart} onClick={() => slideTabs(1)}>
              <ChevronRight size={20} aria-hidden="true" />
            </button>
          )}

          {/* Hidden arrow, only to know an arrow's width before arrows show */}
          <span className="tabs-measure" aria-hidden="true">
            <span className="tabs-nav" ref={tabsArrowRef} />
          </span>
        </div>
      )}

      {/* Treks */}
      {(searching ? searchLoading && allTreks.length === 0 : trekLoading) && (
        <p>Loading trips...</p>
      )}

      {!(searching ? searchLoading && allTreks.length === 0 : trekLoading) && !error && (
        <div className="content-grid">

          {searching && !searchLoading && shownTreks.length === 0 ? (
            <div className="trek-empty">
              <h3>No treks match “{query.trim()}”</h3>
              <p>Try another name or place{city || region ? ', or show all cities and regions' : ''}.</p>
              <div className="trek-empty-actions">
                <button type="button" onClick={() => setQuery('')}>Clear search</button>
                {(city || region) && (
                  <button
                    type="button"
                    className="outline"
                    onClick={() => {
                      setRegionId(null);
                      setCityId(null);
                    }}
                  >
                    All cities and regions
                  </button>
                )}
              </div>
            </div>
          ) : !searching && (nothingAnywhere || (filtering && shownTreks.length === 0)) ? (
            <div className="trek-empty">
              <h3>
                {region ? `${region.name} is coming soon` : 'No trips here yet'}
              </h3>
              <p>
                {region && city
                  ? `We are planning ${region.name} departures from ${city.name}. Get a WhatsApp message the day bookings open.`
                  : region
                    ? `We are planning our first ${region.name} departures. Get a WhatsApp message the day bookings open.`
                    : `No departures from ${city?.name || 'this city'} in this list yet. Try another tab or city.`}
              </p>
              <div className="trek-empty-actions">
                <button type="button" onClick={notifyMe}>Notify me on WhatsApp</button>
                <button
                  type="button"
                  className="outline"
                  onClick={() => {
                    setRegionId(null);
                    if (!region) setCityId(null);
                  }}
                >
                  {region ? 'See all regions' : 'Show all cities'}
                </button>
              </div>
            </div>
          ) : shownTreks.length > 0 ? (
            shownTreks.slice(0, visibleCount).map((trek) => (
              <TrekCard
                key={trek.id}
                trek={trek}
                onClick={() => {
                  if (onTrekSelect) {
                    onTrekSelect(trek);
                  }
                }}
              />
            ))
          ) : (
            <p>
              No treks available for this category.
            </p>
          )}

        </div>
      )}

      {!trekLoading && !error && shownTreks.length > TREKS_PER_PAGE && (
        <div className="load-more-wrap" ref={buttonsRef}>
          {shownTreks.length > visibleCount && (
            <button
              type="button"
              className="load-more-btn"
              onClick={() =>
                setVisibleCount((count) => count + TREKS_PER_PAGE)
              }
            >
              View more {searching ? 'results' : moreLabel(categories.find((c) => c.id === activeCategoryId))} ({shownTreks.length - visibleCount} more)
            </button>
          )}

          {visibleCount > TREKS_PER_PAGE && (
            <button
              type="button"
              className="load-more-btn"
              onClick={() => {
                buttonsTopRef.current =
                  buttonsRef.current?.getBoundingClientRect().top ?? null;
                setVisibleCount(TREKS_PER_PAGE);
              }}
            >
              View less
            </button>
          )}
        </div>
      )}

      {children}
    </section>
  );
}