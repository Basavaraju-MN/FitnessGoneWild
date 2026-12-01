import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Menu, X } from 'lucide-react';

// Scroll to a home-page section ("top" = page top); the sticky header is
// allowed for by scroll-padding-top in global.css
export const scrollToSection = (id) => {
  if (id === 'top') {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
};

// [section id, label] for home-page sections; [id, label, page] for own pages
const LINKS = [
  ['top', 'Home'],
  ['about', 'About', '/about'],
  ['trips', 'Trips'],
  ['featured', 'Featured'],
  ['why', 'Why us'],
  ['reviews', 'Reviews'],
  ['faq', 'FAQ'],
];

/**
 * onNavigate(id): set by the home page so a link can first close an open
 * trek page (its sections are hidden while a trek is shown).
 */
export default function Header({ onNavigate }) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();

  const go = (event, id) => {
    event.preventDefault();
    setOpen(false);

    if (onNavigate) onNavigate(id);
    else if (location.pathname !== '/') navigate(`/#${id}`);
    else scrollToSection(id);
  };

  // Its height as --site-header-h, so bars can stay pinned right under it
  // (home page categories, trek page tabs) on every screen size
  const headerRef = useRef(null);
  useEffect(() => {
    const header = headerRef.current;
    if (!header) return undefined;
    const measure = () => document.documentElement.style.setProperty('--site-header-h', `${Math.round(header.getBoundingClientRect().height)}px`);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);

  return (
    <header className="site-header" ref={headerRef}>
      <nav className="nav" aria-label="Main navigation">
        <a className="brand" href="/#top" onClick={(event) => go(event, 'top')}>
          <img className="brand-logo" src="/images/logo-330.webp" alt="The Fitness Gone Wild" />
        </a>

        <button
          type="button"
          className="mobile-menu"
          aria-label="Toggle menu"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? <X size={24} /> : <Menu size={24} />}
        </button>

        <div className={`nav-links ${open ? 'open' : ''}`}>
          {LINKS.map(([id, label, page]) => (page ? (
            <a
              key={id}
              href={page}
              aria-current={location.pathname === page ? 'page' : undefined}
              onClick={(event) => {
                event.preventDefault();
                setOpen(false);
                navigate(page);
              }}
            >
              {label}
            </a>
          ) : (
            <a key={id} href={`/#${id}`} onClick={(event) => go(event, id)}>
              {label}
            </a>
          )))}
          <a className="btn btn-sm" href="/#contact" onClick={(event) => go(event, 'contact')}>
            Talk to us
          </a>
        </div>
      </nav>
    </header>
  );
}
