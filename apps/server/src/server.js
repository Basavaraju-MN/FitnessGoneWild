const express = require('express');
const compression = require('compression');
const cors = require('cors');
const path = require('path');
const net = require('net');
const dotenv = require('dotenv');

dotenv.config({
  path: path.join(__dirname, '../.env'),
});

const trekRoutes = require('./routes/routes');
const { cachePublicApi, clearOnAdminChange } = require('./utils/apiCache');
const { trekPage } = require('./utils/trekShare');
const { robotsTxt, sitemapXml, homePage, aboutPage, otherPage } = require('./utils/seo');
const { aboutPhoto, ensureTables: prepareAboutPage } = require('./components/about/aboutPage');
const { heroPhoto, moveHeroPhotosToDb } = require('./utils/heroPhoto');
const { tripPhoto, oldTripPhoto, prepareTripPhotos } = require('./utils/tripPhoto');
const { clientOrigins } = require('./config/config');
const { checkDatabaseConnection } = require('./db/connection');
const { db } = require('./config/database');
const { invoicePage, invoicePdfPage } = require('./components/invoice/invoice');
const whatsappCloud = require('./components/whatsapp/whatsappCloud');

const app = express();

const PORT = Number(process.env.PORT || 4000);

const CLIENT_DIST_PATH = path.resolve(
  __dirname,
  '../../client/dist'
);

// Admin portal build (apps/admin), served at /admin
const ADMIN_DIST_PATH = path.resolve(
  __dirname,
  '../../admin/dist'
);

app.set('trust proxy', 1);
app.disable('x-powered-by');

// Gzip text answers (HTML, JS, CSS, JSON): about 70% less bandwidth.
// Photos and PDFs are already compressed, so they are sent as they are.
app.use(compression());

// Data (GET /api/… for the website and the admin): the browser keeps the
// last answer and asks "has it changed?". When it has not, a short
// "304 Not Modified" is sent instead of the whole list again.
app.use('/api', (req, res, next) => {
  if (req.method === 'GET') res.setHeader('Cache-Control', 'private, no-cache');
  next();
});

// How long browsers keep the website's and the admin's files.
// Built JS/CSS have a content hash in their name, so they never change.
// index.html is checked every time, so a new deploy shows at once.
// Photos and the logo can be replaced, so they are kept for a day.
const keepFiles = (root) => (res, filePath) => {
  const relative = path.relative(root, filePath);
  if (relative.startsWith(`assets${path.sep}`)) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  } else if (relative.endsWith('.html')) {
    res.setHeader('Cache-Control', 'no-cache');
  } else {
    res.setHeader('Cache-Control', 'public, max-age=86400');
  }
};

/* =========================================================
   SECURITY HEADERS (website, admin and API)
   Scripts only from this site: no inline scripts, no eval.
   Styles may be inline (React style={...}, the rich text editor).
   ========================================================= */

const isProduction = process.env.NODE_ENV === 'production';

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  // + Meta Pixel (public/meta-pixel.js loads Facebook's fbevents.js)
  // + AiSensy website tracking (public/aisensy.js loads aisensy.min.js)
  "script-src 'self' https://connect.facebook.net https://d1fviw7lxswn81.cloudfront.net",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  // Trek photos, Unsplash heroes, Google review photos, uploads being previewed
  "img-src 'self' data: blob: https:",
  "connect-src 'self' https://connect.facebook.net https://www.facebook.com https://backend.aisensy.com https://*.aisensy.com",
  "frame-src 'self' blob:",
  "worker-src 'self' blob:",
  "form-action 'self'",
  // Live site only: on http://localhost it would break local testing
  ...(isProduction ? ['upgrade-insecure-requests'] : []),
].join('; ');

app.use((_req, res, next) => {
  res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
  // Browsers use HTTPS only for the next 2 years (the site has no HTTP pages)
  if (isProduction) {
    res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
  }
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});

/* =========================================================
   CORS CONFIGURATION
   ========================================================= */

const allowedOrigins = new Set([
  // Local development
  // 'http://localhost:3000',
  // 'http://localhost:4000',
  'http://localhost:4000',
  'http://localhost:5173',
  'http://localhost:5174',

  // Render
  'https://fitnessgonewild.onrender.com',

  // Production domain
  'https://thefitnessgonewild.in',
  'https://www.thefitnessgonewild.in',
]);

/**
 * Preserve origins from config/config.js
 */
if (Array.isArray(clientOrigins)) {
  clientOrigins.forEach((origin) => {
    if (origin) {
      allowedOrigins.add(origin.trim().replace(/\/$/, ''));
    }
  });
}

if (process.env.CLIENT_URL) {
  process.env.CLIENT_URL
    .split(',')
    .map((origin) => origin.trim().replace(/\/$/, ''))
    .filter(Boolean)
    .forEach((origin) => {
      allowedOrigins.add(origin);
    });
}

if (process.env.RENDER_EXTERNAL_URL) {
  allowedOrigins.add(
    process.env.RENDER_EXTERNAL_URL
      .trim()
      .replace(/\/$/, '')
  );
}

console.log(
  'Allowed CORS origins:',
  Array.from(allowedOrigins)
);

app.use(
  cors({
    origin(origin, callback) {

      if (!origin) {
        return callback(null, true);
      }

      const normalizedOrigin = origin
        .trim()
        .replace(/\/$/, '');

      if (allowedOrigins.has(normalizedOrigin)) {
        return callback(null, true);
      }

      console.warn(
        `[CORS] Blocked origin: ${normalizedOrigin}`
      );

      return callback(null, false);
    },

    credentials: true,

    methods: [
      'GET',
      'POST',
      'PUT',
      'PATCH',
      'DELETE',
      'OPTIONS',
    ],

    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Requested-With',
      'Accept',
      'Origin',
    ],

    // Lets the client read the brochure file name.
    exposedHeaders: ['Content-Disposition'],
  })
);

// WhatsApp delivery status (sent / delivered / read). Raw body: its
// signature is checked against WHATSAPP_APP_SECRET.
app.get('/api/whatsapp/webhook', whatsappCloud.verifyWebhook);
app.post('/api/whatsapp/webhook', express.raw({ type: '*/*', limit: '1mb' }), whatsappCloud.receiveWebhook);
// AiSensy (our WhatsApp number): customers' messages become leads. Raw body:
// its X-AiSensy-Signature is checked against AISENSY_WEBHOOK_SECRET.
app.post('/api/aisensy/webhook', express.raw({ type: '*/*', limit: '1mb' }), require('./components/whatsapp/aisensyWebhook').receiveWebhook);

const jsonParser = express.json({
  verify(req, res, buffer) {
    req.rawBody = buffer.toString('utf8');
  },
});

// The admin API reads its own JSON with a higher limit (photo and
// brochure uploads), so its requests skip this parser.
app.use((req, res, next) =>
  req.path.startsWith('/api/admin') ? next() : jsonParser(req, res, next)
);

app.use(
  express.urlencoded({
    extended: true,
  })
);

app.get('/health', (req, res) => {
  return res.status(200).json({
    success: true,
    message: 'Fitness Gone Wild server is running',
  });
});

// Network check for the hosting provider (no Shell on Render's free plan):
// this server's exact outbound IP, and a plain TCP test to the database port
// (the same as `nc -zv -w 5 <db host> 3306`)
const tcpTest = (host, port, timeoutMs = 5000) => new Promise((resolve) => {
  const socket = net.connect({ host, port, family: 4 });
  const done = (result) => {
    socket.destroy();
    resolve(result);
  };
  socket.setTimeout(timeoutMs);
  socket.once('connect', () => done('succeeded'));
  socket.once('timeout', () => done('timed out'));
  socket.once('error', (error) => done(
    error.code === 'ECONNREFUSED' ? 'refused' : `failed (${error.code})`
  ));
});

app.get('/api/health/network', async (req, res) => {
  const [outboundIp, dbPort] = await Promise.all([
    fetch('https://api.ipify.org', { signal: AbortSignal.timeout(5000) })
      .then((response) => response.text())
      .catch((error) => `unknown (${error.message})`),
    tcpTest(db.host, db.port),
  ]);

  return res.status(200).json({
    outboundIp,
    dbHost: db.host,
    dbPort: db.port,
    dbTcpTest: dbPort,
  });
});

app.get('/api/health', async (req, res) => {
  try {
    await checkDatabaseConnection();

    return res.status(200).json({
      success: true,
      message: 'Fitness Gone Wild API is healthy',
      database: 'connected',
    });
  } catch (error) {
    console.error(
      'API health check database error:',
      error?.message || error
    );

    // The error code (no passwords) says why, e.g.
    // ER_ACCESS_DENIED_ERROR = this server's IP / password not allowed,
    // ETIMEDOUT = blocked or unreachable, ENOTFOUND = wrong host name
    return res.status(503).json({
      success: false,
      message: 'API is running but database is unavailable',
      database: 'disconnected',
      error: error?.code || 'UNKNOWN',
      host: db.host,
    });
  }
});

/* =========================================================
   ADMIN PORTAL
   API at /api/admin (apps/admin-server), app at /admin.
   If the admin cannot start (e.g. ADMIN_JWT_SECRET missing),
   the website keeps running without it.
   ========================================================= */

try {
  const { createAdminRouter } = require('../../admin-server/app');
  // Brute-force protection on admin sign-in
  app.post('/api/admin/auth/login', require('./middleware/rateLimit').adminLoginLimiter);
  // A change saved in the admin clears the website's API cache
  app.use('/api/admin', clearOnAdminChange, createAdminRouter());
  console.log('Admin API mounted at /api/admin');
} catch (error) {
  console.error('Admin API not mounted:', error);

  // Say why, instead of a generic "API endpoint not found",
  // so the admin login page shows the real problem.
  const reason = String(error?.message || error).split('\n')[0];
  app.use('/api/admin', (req, res) => {
    res.status(503).json({
      success: false,
      message: `Admin portal is not available: ${reason}`,
    });
  });
}

app.use('/admin', express.static(ADMIN_DIST_PATH, { setHeaders: keepFiles(ADMIN_DIST_PATH) }));

// The admin is a single-page app: any /admin URL loads its index.html
app.get(/^\/admin(\/.*)?$/, (req, res, next) => {
  res.sendFile(path.join(ADMIN_DIST_PATH, 'index.html'), (error) => {
    if (error) next();
  });
});

// Customer invoice (link sent on WhatsApp from the admin)
// Print button of the invoice page (a file, so the CSP needs no inline script)
app.get('/invoice-print.js', (_req, res) => {
  res.type('application/javascript');
  res.set('Cache-Control', 'public, max-age=86400');
  res.send("document.getElementById('print-invoice')?.addEventListener('click', () => window.print());");
});
// Home page hero photos, kept in the database (Website Hero screen)
app.get('/hero-photo/:id', heroPhoto);
// Trip photos, kept only in the database by trip id + position
// (admin → Packages & Trips); old /images/treks/<slug>/ addresses move there
app.get('/trip-photo/:tripId/:position', tripPhoto);
app.get('/images/treks/:slug/:file', oldTripPhoto);
// About page photos (admin → About Page), kept in the database
app.get('/about-photo/:slot', aboutPhoto);

app.get('/invoice/:token', invoicePage);
app.get('/invoice/:token/pdf', invoicePdfPage);

// Where PhonePe sends a customer after paying a balance a guide collected
app.get('/balance-paid', require('./components/payment/balancePayment').returnPage);
// …and its script that takes the guide back to the trip portal
app.get('/balance-paid.js', require('./components/payment/balancePayment').returnScript);

// Public website data is cached for 2 minutes (fewer database connections)
app.use('/api', cachePublicApi, trekRoutes);

// Shareable trip link: the page with that trip's title and photo for previews.
// Treks live at /treks/<slug>, other trips at /trips/<slug>; the wrong one
// of the two moves to the right address.
app.get(['/treks/:slug', '/trips/:slug'], trekPage(CLIENT_DIST_PATH));

// Search engines: what to crawl, every page, and the home page's own tags and text
app.get('/robots.txt', robotsTxt);
app.get('/sitemap.xml', sitemapXml);
app.get('/', homePage(CLIENT_DIST_PATH));
app.get('/about', aboutPage(CLIENT_DIST_PATH));

app.use(express.static(CLIENT_DIST_PATH, { setHeaders: keepFiles(CLIENT_DIST_PATH) }));

app.use('/api', (req, res) => {
  return res.status(404).json({
    success: false,
    message: 'API endpoint not found',
  });
});

// Any other address: the website (its own pages as usual, unknown ones as
// "404 not found" so search engines drop them)
app.use(otherPage(CLIENT_DIST_PATH));

app.use((error, req, res, next) => {
  console.error(
    'Unhandled server error:',
    error
  );

  if (res.headersSent) {
    return next(error);
  }

  return res.status(500).json({
    success: false,
    message: 'Internal server error',
  });
});

app.listen(
  PORT,
  '0.0.0.0',
  () => {
    console.log(
      `Fitness Gone Wild server listening on port ${PORT}`
    );

    console.log(
      `Client build path: ${CLIENT_DIST_PATH}`
    );

    // Daily: PhonePe payment notices older than 5 days are deleted (utils/cleanup.js)
    require('./utils/cleanup').startCleanup();

    // Hero photos still in website files: move them into the database once
    moveHeroPhotosToDb(CLIENT_DIST_PATH)
      .catch((error) => console.error('Moving hero photos failed:', error?.message || error));

    // Trip photos: make sure their table is there
    prepareTripPhotos()
      .catch((error) => console.error('Trip photos table check failed:', error?.message || error));

    // About page: make sure its tables are there
    prepareAboutPage()
      .catch((error) => console.error('About page tables check failed:', error?.message || error));

    // Copy the Hostinger brochures to this server in the background
    setTimeout(() => {
      require('./components/broucher/ftpBrochure').warmUp()
        .catch((error) => console.error('Brochure warm-up failed:', error?.message || error));
    }, 5000);

    // Payments PhonePe completed that are still "processing" here: ask again and book them
    require('./components/payment/paymentRecovery').startPaymentRecovery();
  }
);
