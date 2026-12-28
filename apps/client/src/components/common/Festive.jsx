import { useCallback, useEffect, useRef, useState } from 'react';

import { festivePreview, newYearMidnight, newYearNumber } from '../../utils/festiveSeason';
import { createJingleMusic } from './festiveMusic';
import '../../styles/festive.css';

/*
 * Christmas / New Year touch on the website (see utils/festiveSeason.js):
 * a light snowfall (Christmas) or slow falling confetti (New Year) drawn on
 * one canvas over the page — it never blocks a click — and a small greeting
 * card at the bottom left that the visitor can close.
 *
 * Kept light for speed: loaded only in the festive weeks and after the page
 * has loaded, few particles (fewer on phones), and paused when the tab is
 * hidden. Visitors who ask their device
 * for less motion get the greeting only.
 */

// Snow / confetti keep falling while the visitor is on the page (paused when
// the tab is in the background). A number here (ms) would make it stop after that time.
const RUN_MS = Infinity;
const CONFETTI_COLOURS = ['#f28c28', '#ffad4d', '#4E8C3F', '#ffffff', '#e94f64', '#3fa7d6'];

// Snow on a mostly white website: icy-blue crystals (✻) and white dots with a
// thin blue edge, so they show on white sections as well as on the photos
const SNOW_EDGE = 'rgba(96, 156, 184, 0.75)';
const SNOW_CRYSTAL = 'rgba(120, 178, 204, 0.9)';

// New Year: snow and confetti fall together (about 55 % snow)
function makeParticle(season, width, height, fromTop) {
  const confetti = season === 'newyear' && Math.random() < 0.45;
  return {
    x: Math.random() * width,
    y: fromTop ? -20 - Math.random() * 60 : Math.random() * height,
    r: confetti ? 3 + Math.random() * 3 : 2.2 + Math.random() * 3.3,
    crystal: !confetti && Math.random() < 0.5,
    speed: confetti ? 0.6 + Math.random() * 0.9 : 0.35 + Math.random() * 0.8,
    sway: Math.random() * Math.PI * 2,
    swaySpeed: 0.008 + Math.random() * 0.012,
    spin: Math.random() * Math.PI,
    spinSpeed: (Math.random() - 0.5) * (confetti ? 0.12 : 0.02),
    colour: confetti ? CONFETTI_COLOURS[Math.floor(Math.random() * CONFETTI_COLOURS.length)] : '#ffffff',
    alpha: confetti ? 0.85 : 0.7 + Math.random() * 0.3,
    confetti,
  };
}

function FallingCanvas({ season }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!ctx) return undefined;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let width = 0;
    let height = 0;
    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const phone = width < 700;
    const count = season === 'newyear' ? (phone ? 40 : 75) : (phone ? 35 : 70);
    let particles = Array.from({ length: count }, () => makeParticle(season, width, height, false));
    const startedAt = performance.now();
    let frame = 0;
    let running = true;

    const draw = (now) => {
      if (!running) return;
      const spawning = now - startedAt < RUN_MS;
      ctx.clearRect(0, 0, width, height);

      particles = particles.filter((p) => {
        p.y += p.speed;
        p.sway += p.swaySpeed;
        p.x += Math.sin(p.sway) * 0.5;
        p.spin += p.spinSpeed;
        if (p.y > height + 20) {
          if (!spawning) return false; // easing off: no new ones
          Object.assign(p, makeParticle(season, width, height, true));
        }
        ctx.globalAlpha = p.alpha;
        ctx.fillStyle = p.colour;
        if (p.confetti) {
          // a small paper strip turning as it falls
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.spin);
          ctx.fillRect(-p.r, -p.r / 2.4, p.r * 2, p.r / 1.2);
          ctx.restore();
        } else if (p.crystal) {
          // a six-armed snowflake, turning slowly
          const arm = p.r * 1.7;
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.spin);
          ctx.strokeStyle = SNOW_CRYSTAL;
          ctx.lineWidth = 1.3;
          ctx.lineCap = 'round';
          ctx.beginPath();
          for (let i = 0; i < 3; i += 1) {
            const a = (i * Math.PI) / 3;
            ctx.moveTo(-Math.cos(a) * arm, -Math.sin(a) * arm);
            ctx.lineTo(Math.cos(a) * arm, Math.sin(a) * arm);
          }
          ctx.stroke();
          ctx.restore();
        } else {
          // a round flake: white with a thin icy edge (visible on white too)
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = SNOW_EDGE;
          ctx.lineWidth = 1;
          ctx.stroke();
        }
        return true;
      });
      ctx.globalAlpha = 1;

      if (particles.length) frame = requestAnimationFrame(draw);
      else canvas.style.display = 'none';
    };

    // Not while the tab is in the background (saves battery)
    const onVisibility = () => {
      cancelAnimationFrame(frame);
      if (!document.hidden && particles.length) frame = requestAnimationFrame(draw);
    };

    frame = requestAnimationFrame(draw);
    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      running = false;
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [season]);

  return <canvas ref={canvasRef} className={`festive-canvas ${season}`} aria-hidden="true" />;
}

/* ---------------- Fireworks (New Year midnight) ---------------- */

const FIREWORK_COLOURS = ['#ffad4d', '#f28c28', '#ffd166', '#ff6b6b', '#4cc9f0', '#80ed99', '#ffffff'];

// Rockets rise from the bottom and burst into sparks, for a few seconds
function Fireworks({ onDone }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!ctx) return undefined;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = window.innerWidth;
    const height = window.innerHeight;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const phone = width < 700;
    const LAUNCH_MS = 12000;
    const rockets = [];
    const sparks = [];
    const start = performance.now();
    let nextLaunch = 0;
    let frame = 0;

    const launch = () => {
      rockets.push({
        x: width * (0.15 + Math.random() * 0.7),
        y: height,
        vy: -(height / 75) * (0.75 + Math.random() * 0.35),
        top: height * (0.15 + Math.random() * 0.3),
        colour: FIREWORK_COLOURS[Math.floor(Math.random() * FIREWORK_COLOURS.length)],
      });
    };
    const burst = (r) => {
      const n = phone ? 34 : 56;
      for (let i = 0; i < n; i += 1) {
        const angle = (Math.PI * 2 * i) / n + Math.random() * 0.2;
        const speed = 1.6 + Math.random() * 2.6;
        sparks.push({ x: r.x, y: r.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life: 1, colour: r.colour });
      }
    };

    const draw = (now) => {
      const t = now - start;
      // a soft trail: the old frame fades instead of being cleared
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
      ctx.fillRect(0, 0, width, height);
      ctx.globalCompositeOperation = 'lighter';

      if (t < LAUNCH_MS && now > nextLaunch) {
        launch();
        if (Math.random() < 0.35) launch();
        nextLaunch = now + 380 + Math.random() * 520;
      }
      for (let i = rockets.length - 1; i >= 0; i -= 1) {
        const r = rockets[i];
        r.y += r.vy;
        ctx.fillStyle = r.colour;
        ctx.fillRect(r.x - 1, r.y, 2, 7);
        if (r.y <= r.top) {
          burst(r);
          rockets.splice(i, 1);
        }
      }
      for (let i = sparks.length - 1; i >= 0; i -= 1) {
        const s = sparks[i];
        s.x += s.vx;
        s.y += s.vy;
        s.vy += 0.045; // gravity
        s.vx *= 0.985;
        s.life -= 0.013;
        if (s.life <= 0) {
          sparks.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = s.life;
        ctx.fillStyle = s.colour;
        ctx.beginPath();
        ctx.arc(s.x, s.y, 1.9, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      if (t < LAUNCH_MS || rockets.length || sparks.length) frame = requestAnimationFrame(draw);
      else onDone?.();
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [onDone]);

  return <canvas ref={canvasRef} className="festive-canvas fireworks" aria-hidden="true" />;
}

/* ---------------- Party poppers (New Year) ---------------- */

const POPPER_COLOURS = ['#f28c28', '#ffad4d', '#ffd166', '#4E8C3F', '#80ed99', '#e94f64', '#3fa7d6', '#b388ff', '#ffffff'];
const POP_MS = 1700; // how long the popper cone shows

// Each change of `shot` fires both poppers: paper strips, dots and curly
// streamers blast up and in from the left and right edges, then flutter down
function PartyPoppers({ shot }) {
  const canvasRef = useRef(null);
  const pieces = useRef([]);
  const flashes = useRef([]);
  const frame = useRef(0);
  const [cones, setCones] = useState(0);

  useEffect(() => {
    if (!shot) return undefined;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!ctx) return undefined;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = window.innerWidth;
    const height = window.innerHeight;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const phone = width < 700;
    const perSide = phone ? 70 : 130;
    // strong enough to reach the top third and the middle of the screen
    const power = Math.min(height, 1000) / 32;
    const originY = height * 0.72;
    const startedAt = performance.now();
    [1, -1].forEach((dir) => {
      const originX = dir === 1 ? 14 : width - 14;
      flashes.current.push({ x: originX, y: originY, dir, at: startedAt });
      for (let i = 0; i < perSide; i += 1) {
        // aimed up and towards the middle, a wide cone
        const angle = (-Math.PI / 2) + dir * (0.3 + Math.random() * 0.85);
        const speed = power * (0.6 + Math.random() * 0.65);
        const r = Math.random();
        pieces.current.push({
          x: originX + (Math.random() - 0.5) * 8,
          y: originY + (Math.random() - 0.5) * 8,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          kind: r < 0.55 ? 'strip' : r < 0.8 ? 'dot' : 'streamer',
          size: 4 + Math.random() * 5,
          spin: Math.random() * Math.PI,
          spinSpeed: (Math.random() - 0.5) * 0.3,
          wobble: Math.random() * Math.PI * 2,
          colour: POPPER_COLOURS[Math.floor(Math.random() * POPPER_COLOURS.length)],
          life: 1,
        });
      }
    });
    setCones((n) => n + 1);

    let last = startedAt;
    const draw = (now) => {
      // in 60 fps frames, so a slow phone gets the same blast
      const k = Math.min(3, Math.max(0.2, (now - last) / 16.67));
      last = now;
      ctx.clearRect(0, 0, width, height);

      // the bang: a bright flash and sparks at each popper for a moment
      const fl = flashes.current;
      for (let i = fl.length - 1; i >= 0; i -= 1) {
        const f = fl[i];
        const t = (now - f.at) / 320;
        if (t >= 1) { fl.splice(i, 1); continue; }
        const radius = 18 + t * 70;
        const glow = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, radius);
        glow.addColorStop(0, `rgba(255, 246, 200, ${0.95 * (1 - t)})`);
        glow.addColorStop(0.4, `rgba(255, 190, 80, ${0.6 * (1 - t)})`);
        glow.addColorStop(1, 'rgba(255, 140, 40, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(f.x, f.y, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = `rgba(255, 220, 120, ${1 - t})`;
        ctx.lineWidth = 2.5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        for (let s = 0; s < 9; s += 1) {
          const a = (-Math.PI / 2) + f.dir * (0.2 + (s / 8) * 1.1);
          const r1 = 20 + t * 60;
          const r2 = r1 + 26 * (1 - t);
          ctx.moveTo(f.x + Math.cos(a) * r1, f.y + Math.sin(a) * r1);
          ctx.lineTo(f.x + Math.cos(a) * r2, f.y + Math.sin(a) * r2);
        }
        ctx.stroke();
      }

      const list = pieces.current;
      const drag = Math.pow(0.96, k);
      for (let i = list.length - 1; i >= 0; i -= 1) {
        const p = list[i];
        p.vx *= drag; // air drag: a fast blast, then it floats
        p.vy = p.vy * drag + 0.2 * k; // gravity
        if (p.vy > 2.4) p.vy = 2.4; // paper falls slowly
        p.wobble += 0.12 * k;
        p.x += (p.vx + (p.vy > 0 ? Math.sin(p.wobble) * 0.9 : 0)) * k;
        p.y += p.vy * k;
        p.spin += p.spinSpeed * k;
        if (p.y > height - 60) p.life -= 0.02 * k; // fade near the bottom
        if (p.life <= 0 || p.y > height + 30) { list.splice(i, 1); continue; }

        ctx.globalAlpha = Math.max(0, p.life);
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.spin);
        if (p.kind === 'strip') {
          // turning in 3D: its width shrinks and grows
          ctx.fillStyle = p.colour;
          const w = p.size * Math.abs(Math.cos(p.wobble));
          ctx.fillRect(-w / 2, -p.size, w + 0.6, p.size * 2);
        } else if (p.kind === 'dot') {
          ctx.fillStyle = p.colour;
          ctx.beginPath();
          ctx.arc(0, 0, p.size / 2.2, 0, Math.PI * 2);
          ctx.fill();
        } else {
          // a curly paper streamer
          ctx.strokeStyle = p.colour;
          ctx.lineWidth = 2;
          ctx.lineCap = 'round';
          ctx.beginPath();
          for (let s = 0; s <= 14; s += 1) {
            const yy = -p.size * 2 + (s / 14) * p.size * 4;
            const xx = Math.sin(s * 0.9 + p.wobble) * p.size * 0.5;
            if (s === 0) ctx.moveTo(xx, yy); else ctx.lineTo(xx, yy);
          }
          ctx.stroke();
        }
        ctx.restore();
      }
      ctx.globalAlpha = 1;
      frame.current = list.length || fl.length ? requestAnimationFrame(draw) : 0;
    };
    // a new shot while one is still flying: restart the loop with this size
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(draw);
    return undefined;
  }, [shot]);

  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  // The cones show for a moment, then go
  useEffect(() => {
    if (!cones) return undefined;
    const timer = window.setTimeout(() => setCones(0), POP_MS);
    return () => window.clearTimeout(timer);
  }, [cones]);

  return (
    <>
      <canvas ref={canvasRef} className="festive-canvas poppers" aria-hidden="true" />
      {cones > 0 && (
        <div key={cones} aria-hidden="true">
          <span className="festive-popper left">🎉</span>
          <span className="festive-popper right">🎉</span>
        </div>
      )}
    </>
  );
}

/* ---------------- Lights under the header ---------------- */

const BULB_COLOURS = ['red', 'gold', 'green', 'blue'];

// A string of small bulbs along the bottom of the header, twinkling
function HeaderLights() {
  const [count, setCount] = useState(() => Math.ceil(window.innerWidth / 46) + 1);
  useEffect(() => {
    const onResize = () => setCount(Math.ceil(window.innerWidth / 46) + 1);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return (
    <div className="festive-lights" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <i key={i} className={`bulb ${BULB_COLOURS[i % BULB_COLOURS.length]}`} style={{ animationDelay: `${(i % 7) * 0.31}s` }} />
      ))}
    </div>
  );
}

/* ---------------- Christmas tree (next to the greeting) ---------------- */

const TREE_LIGHTS = [
  [50, 30, 'gold'], [42, 46, 'red'], [60, 50, 'blue'], [36, 64, 'green'], [52, 68, 'gold'],
  [66, 72, 'red'], [30, 84, 'blue'], [46, 88, 'red'], [62, 90, 'gold'], [74, 92, 'green'],
];

function ChristmasTree() {
  return (
    <svg className="festive-tree" viewBox="0 0 100 120" aria-hidden="true">
      <path className="tree-body" d="M50 20L30 46h10L22 70h12L12 100h76L66 70h12L60 46h10z" />
      <rect className="tree-trunk" x="43" y="100" width="14" height="14" rx="2" />
      <path className="tree-garland" d="M36 52q14 8 28 -2M28 76q22 12 44 -2M20 96q30 10 60 -4" />
      {TREE_LIGHTS.map(([x, y, colour], i) => (
        <circle key={i} className={`tree-light ${colour}`} cx={x} cy={y} r="3.2" style={{ animationDelay: `${(i % 5) * 0.4}s` }} />
      ))}
      <path className="tree-star" d="M50 2l4.4 9 9.9 1.4-7.2 7 1.7 9.8L50 24.6l-8.8 4.6 1.7-9.8-7.2-7 9.9-1.4z" />
    </svg>
  );
}

/* ---------------- Christmas music (Jingle Bells) ---------------- */


function MusicToggle({ music, round = false }) {
  if (!music) return null;
  const label = music.playing ? 'Pause Christmas music' : 'Play Christmas music';
  return (
    <button
      type="button"
      className={`festive-music ${round ? 'round' : ''} ${music.playing ? 'on' : ''}`}
      onClick={music.toggle}
      aria-pressed={music.playing}
      aria-label={label}
      title={label}
    >
      <span aria-hidden="true">{music.playing ? '⏸' : '🎵'}</span>
      {!round && (music.playing ? ' Pause music' : ' Play music')}
      {music.playing && <i className="festive-eq" aria-hidden="true"><b /><b /><b /></i>}
    </button>
  );
}

/* ---------------- Greeting card (with countdown on 31 Dec) ---------------- */

// Closed once: not shown again this season on this device
const closedKey = (season) => `fgw-festive-closed-${season}-${newYearNumber()}`;
function wasClosed(season) {
  try { return window.localStorage.getItem(closedKey(season)) === '1'; } catch { return false; }
}

const two = (n) => String(n).padStart(2, '0');
const countdownText = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${two(Math.floor(s / 3600))}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}`;
};

function PopButton({ onPop, round = false }) {
  if (!onPop) return null;
  return (
    <button type="button" className={`festive-pop ${round ? 'round' : ''}`} onClick={onPop} aria-label="Pop a party popper" title="Pop!">
      <span aria-hidden="true">🎉</span>{!round && ' Pop!'}
    </button>
  );
}

function Greeting({ season, clock, onMidnight, music, onPop }) {
  const [open, setOpen] = useState(() => !wasClosed(season));
  const [, tick] = useState(0);
  const year = newYearNumber();
  const midnight = newYearMidnight(year);
  const left = midnight - clock();
  const counting = season === 'newyear' && left > 0 && left <= 24 * 3600 * 1000;

  // Countdown: every second; at 00:00 the fireworks start
  useEffect(() => {
    if (season !== 'newyear') return undefined;
    let fired = clock() >= midnight;
    const timer = window.setInterval(() => {
      tick((n) => n + 1);
      if (!fired && clock() >= midnight) {
        fired = true;
        onMidnight();
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [season, clock, midnight, onMidnight]);

  // Card closed: the Christmas tree stays (it is decoration, not a message)
  if (!open) {
    if (season === 'christmas') {
      return <div className="festive-corner christmas only-tree"><ChristmasTree /><MusicToggle music={music} round /></div>;
    }
    // New Year: a small round 🎉 stays, to pop again
    return onPop ? <div className="festive-corner newyear only-pop"><PopButton onPop={onPop} round /></div> : null;
  }
  const close = () => {
    setOpen(false);
    try { window.localStorage.setItem(closedKey(season), '1'); } catch { /* private mode */ }
  };
  // The trips list on the home page (or the home page from other pages)
  const goToTrips = (event) => {
    const trips = document.getElementById('trips');
    if (trips) {
      event.preventDefault();
      trips.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const g = season === 'christmas'
    ? { icon: '🎄', title: 'Merry Christmas!', text: 'Celebrate the holidays in the hills with us.', cta: 'See December treks' }
    : counting
      ? { icon: '⏳', title: `Countdown to ${year}`, text: null, cta: 'Plan your first trek' }
      : { icon: '🥳', title: 'Happy New Year', text: 'Start the year on a summit.', cta: 'Plan your first trek' };

  return (
    <div className={`festive-corner ${season}`}>
      {season === 'christmas' && <ChristmasTree />}
      <aside className={`festive-greeting ${season}`} role="status">
        <span className="festive-icon" aria-hidden="true">{g.icon}</span>
        <div>
          <strong>{g.title}</strong>
          {season === 'newyear' && !counting && <span className="festive-year">{year}</span>}
          {counting
            ? <p className="festive-countdown">{countdownText(left)}</p>
            : <p>{g.text}</p>}
          <div className="festive-actions">
            <a href="/#trips" onClick={goToTrips}>{g.cta} →</a>
            {season === 'christmas' && <MusicToggle music={music} />}
            {season === 'newyear' && <PopButton onPop={onPop} />}
          </div>
        </div>
        <button type="button" className="festive-close" onClick={close} aria-label="Close greeting">×</button>
      </aside>
    </div>
  );
}

/* ---------------- All together ---------------- */

export default function Festive({ season, musicAllowed = true }) {
  const calm = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  // ?festive=countdown: the clock is set to 15 s before midnight (to preview)
  const [clock] = useState(() => {
    if (festivePreview() === 'countdown') {
      const offset = newYearMidnight(newYearNumber()) - 15000 - Date.now();
      return () => Date.now() + offset;
    }
    return () => Date.now();
  });
  // Fireworks: at midnight while on the site, in the first 10 minutes of the
  // year when the site is opened, or with ?festive=fireworks
  const [fireworks, setFireworks] = useState(() => {
    if (season !== 'newyear' || calm) return false;
    if (festivePreview() === 'fireworks') return true;
    const since = clock() - newYearMidnight(newYearNumber());
    return since >= 0 && since < 10 * 60 * 1000;
  });
  // Party poppers (New Year): a second after the visitor arrives, at
  // midnight with the fireworks, and from the 🎉 Pop button
  const poppers = season === 'newyear' && !calm;
  const [shot, setShot] = useState(0);
  const pop = useCallback(() => setShot((n) => n + 1), []);
  // ...and again every 30 seconds while the visitor is on the page (not
  // while the tab is in the background)
  useEffect(() => {
    if (!poppers) return undefined;
    const first = window.setTimeout(pop, 1100);
    const again = window.setInterval(() => { if (!document.hidden) pop(); }, 30000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(again);
    };
  }, [poppers, pop]);

  const startFireworks = useCallback(() => {
    if (calm) return;
    setFireworks(true);
    pop();
  }, [calm, pop]);
  const stopFireworks = useCallback(() => setFireworks(false), []);

  // Christmas music: off until the visitor presses the music button.
  const canPlay = musicAllowed && season === 'christmas' && typeof window !== 'undefined' && Boolean(window.AudioContext || window.webkitAudioContext);
  const player = useRef(null);
  const [playing, setPlaying] = useState(false);
  const getPlayer = () => {
    if (!player.current) player.current = createJingleMusic();
    return player.current;
  };
  const toggleMusic = useCallback(async () => {
    const p = getPlayer();
    if (!p) return;
    if (p.playing) {
      p.pause();
    } else {
      await p.play();
    }
    setPlaying(p.playing);
  }, []);
  // Music never starts by itself: sound on a visitor's first tap or scroll
  // (often on a phone, in public) makes people leave. It plays only from
  // the music button.
  useEffect(() => {
    const onVisibility = () => player.current?.background(document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      player.current?.close();
      player.current = null;
    };
  }, []);
  const music = canPlay ? { playing, toggle: toggleMusic } : null;

  // Santa hat on the logo (CSS, by a class on the page)
  useEffect(() => {
    const cls = `festive-${season}`;
    document.documentElement.classList.add(cls);
    return () => document.documentElement.classList.remove(cls);
  }, [season]);

  return (
    <>
      <HeaderLights />
      {!calm && <FallingCanvas season={season} />}
      {fireworks && <Fireworks onDone={stopFireworks} />}
      {poppers && <PartyPoppers shot={shot} />}
      <Greeting season={season} clock={clock} onMidnight={startFireworks} music={music} onPop={poppers ? pop : null} />
    </>
  );
}
