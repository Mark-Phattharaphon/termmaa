// Database connection pools. Settings come from environment variables
// (the hub's Database tab, or server/.env on a laptop) with laptop defaults.
//
// Two modes:
//   LOCAL  (no DB_USER set) — the three accounts from sql/security.sql
//            appPool   -> termmaa_app   : every player-facing route
//            adminPool -> termmaa_admin : /api/admin/* routes only
//            devPool   -> termmaa_dev   : /api/dev/* routes only (optional:
//                                         needs DB_DEV_PASSWORD, else null)
//   HOSTED (DB_USER set)    — the hub gives one account, used by all pools.
//            Admin/developer access is still limited by users.role in Node.
//
// Every query in this project uses ? placeholders — never string-building.
const mysql = require('mysql2/promise');

const hosted = Boolean(process.env.DB_USER);

const common = {
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 3306),
  database: process.env.DB_NAME || 'termmaa',
  connectionLimit: 10,
  charset: 'utf8mb4_0900_ai_ci',  // match the database (the driver's default is utf8mb4_unicode_ci)
  decimalNumbers: true,      // DECIMAL columns come back as numbers, not strings
  multipleStatements: false  // one statement per query (blocks stacked-query injection)
};

const appPool = mysql.createPool({
  ...common,
  user:     hosted ? process.env.DB_USER     : (process.env.DB_APP_USER || 'termmaa_app'),
  password: hosted ? process.env.DB_PASSWORD : process.env.DB_APP_PASSWORD
});

const adminPool = mysql.createPool({
  ...common,
  user:     hosted ? process.env.DB_USER     : (process.env.DB_ADMIN_USER || 'termmaa_admin'),
  password: hosted ? process.env.DB_PASSWORD : process.env.DB_ADMIN_PASSWORD
});

// Developer pool: full access to this database (sql/security.sql grants
// termmaa_dev ALL on termmaa.*). Only created when its password is set.
const devPool = (hosted || process.env.DB_DEV_PASSWORD) ? mysql.createPool({
  ...common,
  connectionLimit: 3,
  user:     hosted ? process.env.DB_USER     : (process.env.DB_DEV_USER || 'termmaa_dev'),
  password: hosted ? process.env.DB_PASSWORD : process.env.DB_DEV_PASSWORD
}) : null;

module.exports = { appPool, adminPool, devPool, hosted };
