import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { BrowserRouter, Route, Routes, useLocation } from 'react-router-dom';

import Home from './pages/Home';
// Loaded only when visited, so the home page starts faster
const About = lazy(() => import('./pages/About'));
const PaymentOptions = lazy(() => import('./pages/PaymentOptions'));
const PaymentResult = lazy(() => import('./pages/PaymentResult'));
// Christmas / New Year effect: downloaded only in the festive weeks
const Festive = lazy(() => import('./components/common/Festive'));
import { festiveSeasonFor } from './utils/festiveSeason';
import { API_BASE_URL } from './api/treks';
import { trackContact } from './utils/metaPixel';
import Placeholder from './pages/Placeholder';
import { PlacesProvider } from './context/PlacesContext';
import { WHATSAPP_CHAT_URL, isOurWhatsApp } from './utils/whatsapp';

import './styles/global.css';

function FloatingSocialDock() {
  return (
    <div className="floating-socials" aria-label="Contact us">
      {/* Each in its own brand colour; WhatsApp (most used) at the bottom,
          larger, with a soft pulsing ring */}
      <a
        className="floating-social-link instagram"
        href="https://instagram.com/thefitnessgonewild"
        target="_blank"
        rel="noreferrer"
        aria-label="Instagram"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M7 2h10a5 5 0 0 1 5 5v10a5 5 0 0 1-5 5H7a5 5 0 0 1-5-5V7a5 5 0 0 1 5-5Zm0 2a3 3 0 0 0-3 3v10a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3V7a3 3 0 0 0-3-3H7Zm5 3.5A5.5 5.5 0 1 1 6.5 13 5.5 5.5 0 0 1 12 7.5Zm0 2A3.5 3.5 0 1 0 15.5 13 3.5 3.5 0 0 0 12 9.5Zm5.25-3.25a1.25 1.25 0 1 1-1.25 1.25 1.25 1.25 0 0 1 1.25-1.25Z"/>
        </svg>
      </a>

      <a
        className="floating-social-link phone"
        href="tel:+918762350551"
        aria-label="Call us"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true" className="outline-icon">
          <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92Z" />
        </svg>
      </a>

      <a
        className="floating-social-link whatsapp"
        href={WHATSAPP_CHAT_URL}
        target="_blank"
        rel="noreferrer"
        aria-label="WhatsApp"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M19.05 4.95A9.9 9.9 0 0 0 12.02 2a9.91 9.91 0 0 0-8.48 15.06L2 22l5.13-1.35a9.9 9.9 0 0 0 4.89 1.35h.01a9.9 9.9 0 0 0 6.99-3.02 9.9 9.9 0 0 0 2.07-7.03Zm-7.03 15.3a8.18 8.18 0 0 1-4.18-1.14l-.3-.18-3.04.8.81-2.96-.2-.3A8.2 8.2 0 1 1 12.02 20.25Zm4.49-6.12c-.25-.12-1.48-.73-1.71-.81-.23-.08-.4-.12-.57.12-.17.25-.66.81-.81 1-.15.17-.3.19-.55.06-.25-.12-1.05-.39-2-1.24-.74-.66-1.24-1.48-1.38-1.73-.15-.25-.02-.38.11-.5.11-.11.25-.3.37-.45.12-.15.17-.25.25-.42.08-.17.04-.31-.02-.43-.06-.12-.57-1.37-.78-1.88-.21-.5-.42-.43-.57-.44h-.48c-.17 0-.43.06-.66.31-.23.25-.88.86-.88 2.09 0 1.23.9 2.42 1.03 2.59.13.17 1.76 2.68 4.26 3.76.6.26 1.07.42 1.44.54.6.19 1.15.16 1.58.1.48-.07 1.48-.6 1.69-1.18.21-.58.21-1.08.15-1.18-.07-.1-.22-.17-.46-.29Z"/>
        </svg>
      </a>
    </div>
  );
}

// The Meta Pixel in index.html sends a PageView on the first load. This app
// changes pages without reloading, so send one on every later route change.
function MetaPixelPageViews() {
  const { pathname, search } = useLocation();
  const isFirstLoad = useRef(true);

  useEffect(() => {
    if (isFirstLoad.current) {
      isFirstLoad.current = false;
      return;
    }
    if (typeof window.fbq === 'function') {
      window.fbq('track', 'PageView');
    }
  }, [pathname, search]);

  // Any WhatsApp or phone link to us counts as a Contact
  useEffect(() => {
    const onClick = (event) => {
      const link = event.target.closest?.('a[href]');
      if (!link) return;
      const href = link.getAttribute('href') || '';
      if (isOurWhatsApp(href)) trackContact('whatsapp');
      else if (href.startsWith('tel:')) trackContact('phone');
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);

  return null;
}

// Christmas / New Year decorations: on, off or by the dates as set in the
// admin (Settings → Festive effects). Starts a moment after the page has
// loaded, so it never slows the first view (photos, text) down
function FestiveTouch() {
  const [season, setSeason] = useState(null);
  // Christmas music allowed (admin → Settings → Christmas music On / Off)
  const [musicAllowed, setMusicAllowed] = useState(true);
  useEffect(() => {
    let cancelled = false;
    let timer;
    // After the page has loaded: ask the admin's switch (Settings → Festive
    // effects), then show the season it says (or the dates, on Auto)
    const start = () => {
      timer = window.setTimeout(async () => {
        let mode = 'auto';
        let music = 'on';
        try {
          const response = await fetch(`${API_BASE_URL}/festive`);
          if (response.ok) {
            const data = (await response.json())?.data || {};
            mode = data.mode || 'auto';
            music = data.music || 'on';
          }
        } catch { /* no answer: by the dates */ }
        if (!cancelled) {
          setMusicAllowed(music !== 'off');
          setSeason(festiveSeasonFor(mode));
        }
      }, 200);
    };
    if (document.readyState === 'complete') start();
    else window.addEventListener('load', start, { once: true });
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.removeEventListener('load', start);
    };
  }, []);
  if (!season) return null;
  return <Suspense fallback={null}><Festive season={season} musicAllowed={musicAllowed} /></Suspense>;
}

export default function App() {
  return (
    <BrowserRouter>
     <PlacesProvider>
      <MetaPixelPageViews />
      <FloatingSocialDock />
      <FestiveTouch />
      <Suspense fallback={null}>
      <Routes>

        {/* Client website */}
        <Route path="/" element={<Home />} />

        {/* Shareable trip page: /treks/netravati for treks, /trips/goa for
            other trips (the wrong one of the two is corrected on the page) */}
        <Route path="/treks/:slug" element={<Home />} />
        <Route path="/trips/:slug" element={<Home />} />

        <Route
          path="/treks"
          element={<Placeholder title="Treks" />}
        />

        <Route
          path="/about"
          element={<About />}
        />

        <Route
          path="/reviews"
          element={<Placeholder title="Reviews" />}
        />

        <Route
          path="/faq"
          element={<Placeholder title="FAQ" />}
        />

        <Route
          path="/contact"
          element={<Placeholder title="Contact" />}
        />

        <Route
          path="/payment"
          element={<PaymentOptions />}
        />

        <Route
          path="/payment-result"
          element={<PaymentResult />}
        />

      </Routes>
      </Suspense>
     </PlacesProvider>
    </BrowserRouter>
  );
}
