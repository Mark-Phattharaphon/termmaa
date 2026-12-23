// TermMaa server: JSON API under /api + the front-end files in ./public.
//   cd server
//   npm install
//   copy .env.example .env   (then fill it in)
//   npm start                -> http://localhost:3000
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const express = require('express');
const session = require('express-session');
const { getKey } = require('./utils/gameCrypto');
const { appPool, adminPool, devPool, hosted } = require('./config/db');

// ---- Refuse to start with a missing or placeholder config ------------------
// Host, port and database name have laptop defaults (config/db.js). Passwords
// and secrets never have defaults.
const REQUIRED = ['SESSION_SECRET', 'GAME_PASS_KEY',
  ...(hosted ? [] : ['DB_APP_PASSWORD', 'DB_ADMIN_PASSWORD'])];
const missing = REQUIRED.filter(k => !process.env[k]);
if (missing.length) {
  console.error('Missing setting(s): ' + missing.join(', ') + ' (environment variables or server/.env)');
  process.exit(1);
}
if (process.env.SESSION_SECRET.length < 32 || process.env.SESSION_SECRET.startsWith('replace_')) {
  console.error('SESSION_SECRET must be a random string of at least 32 characters (npm run genkey).');
  process.exit(1);
}
getKey(); // throws with a clear message if GAME_PASS_KEY is not 64 hex chars

const app = express();
app.disable('x-powered-by');
// The hub serves the site over HTTPS through a proxy. Trust its
// X-Forwarded-Proto header so secure cookies work there.
app.set('trust proxy', 1);

// Basic security headers
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('X-Frame-Options', 'DENY');
  res.set('Referrer-Policy', 'same-origin');
  next();
});

app.use(express.json({ limit: '10kb' }));

app.use(session({
  name: 'termmaa.sid',
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,           // JavaScript in the page cannot read the cookie
    sameSite: 'lax',          // not sent on cross-site POSTs (CSRF protection)
    secure: 'auto',           // Secure cookie on HTTPS (hub), plain on http://localhost
    maxAge: 2 * 60 * 60 * 1000
  }
}));

// ---- API -----------------------------------------------------------------------
app.use('/api', require('./routes/api'));
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

// ---- Front-end -----------------------------------------------------------------
// Everything in server/public is public (index.html, app.js, styles.css,
// logo.svg, images/). Nothing outside that folder — .env, source code —
// can be reached from the browser. A missing picture gives a plain 404 and
// the page shows its placeholder.
app.use(express.static(path.join(__dirname, 'public'), { dotfiles: 'ignore', index: 'index.html' }));

// ---- Errors --------------------------------------------------------------------
// Messages we raised on purpose in the procedures/triggers (SQLSTATE 45000)
// are safe to show. Everything else gets a generic message; details stay
// in the server console.
app.use((err, req, res, next) => {
  if (err.sqlState === '45000') {
    return res.status(400).json({ error: err.sqlMessage });
  }
  if (err.code === 'ER_CHECK_CONSTRAINT_VIOLATED') {
    return res.status(400).json({ error: 'Invalid value.' });
  }
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON.' });
  }
  console.error(err);
  res.status(500).json({ error: 'Something went wrong.' });
});

const PORT = Number(process.env.PORT || 3000);
(async () => {
  try {
    await appPool.query('SELECT 1');
    await adminPool.query('SELECT 1 FROM v_admin_customers LIMIT 1');
  } catch (err) {
    console.error(hosted
      ? 'Cannot connect to MySQL: check the DB_* settings and that sql/hosted_import.sql was imported.'
      : 'Cannot connect to MySQL: check server/.env and that schema.sql, routines.sql and security.sql were run.');
    console.error(err.message);
    process.exit(1);
  }
  if (devPool) {
    try { await devPool.query('SELECT 1'); }
    catch (err) { console.warn('WARNING: developer account cannot connect (' + err.message + '). Developer tools will fail.'); }
  } else {
    console.warn('Note: DB_DEV_PASSWORD is not set, so the developer Database/Packages tabs are off.');
  }
  // The triggers keep Total Save / order counts right and block double payment.
  // Some hosts refuse to create triggers, so say so loudly instead of failing silently.
  // (Hosted mode only: the hub account owns the triggers and can see them; the
  // laptop's termmaa_app account is not allowed to list them.)
  const [trig] = hosted ? await appPool.query(
    "SELECT COUNT(*) AS n FROM information_schema.triggers WHERE trigger_schema = DATABASE()"
  ) : [[{ n: 3 }]];
  if (trig[0].n < 3) {
    console.warn(`WARNING: only ${trig[0].n} of 3 triggers exist in this database. Payments will be recorded, but ` +
                 'Total Save, order counts and item statuses may NOT update. Re-run the TRIGGERS part of the SQL import.');
  }
  // 0.0.0.0 = accept connections from outside the machine (needed on the hub)
  app.listen(PORT, '0.0.0.0', () => console.log(
    `TermMaa running on port ${PORT} (${hosted ? 'hosted: one DB account' : 'local: app, admin and developer DB accounts'}). Local URL: http://localhost:${PORT}`));
})();
