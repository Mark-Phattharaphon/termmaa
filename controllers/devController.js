// Developer tools (role 'developer' only). Uses the termmaa_dev MySQL
// account, which has full access to the database ("building and fixing").
// The app and admin accounts cannot do any of this:
//   * termmaa_app / termmaa_admin cannot change package prices
//   * only the developer sees the database's own structure
const { devPool: pool } = require('../config/db');

function needPool(res) {
  if (pool) return true;
  res.status(503).json({
    error: 'Developer tools are off: add DB_DEV_PASSWORD (the termmaa_dev password from sql/security.sql) to server/.env and restart.'
  });
  return false;
}

// GET /api/dev/overview -> the database's tables (live row counts), triggers,
// stored procedures and views, read from information_schema.
exports.overview = async (req, res) => {
  if (!needPool(res)) return;
  const [[info]] = await pool.query(
    'SELECT DATABASE() AS db, CURRENT_USER() AS mysql_user, VERSION() AS version'
  );
  // Exact row counts in one fixed query (information_schema's TABLE_ROWS is only an estimate).
  const [tables] = await pool.query(
    `SELECT 'cart_items' AS name, COUNT(*) AS \`rows\` FROM cart_items
     UNION ALL SELECT 'carts',        COUNT(*) FROM carts
     UNION ALL SELECT 'game_id_pass', COUNT(*) FROM game_id_pass
     UNION ALL SELECT 'games',        COUNT(*) FROM games
     UNION ALL SELECT 'packages',     COUNT(*) FROM packages
     UNION ALL SELECT 'payments',     COUNT(*) FROM payments
     UNION ALL SELECT 'user_uids',    COUNT(*) FROM user_uids
     UNION ALL SELECT 'users',        COUNT(*) FROM users`
  );
  const [triggers] = await pool.query(
    `SELECT TRIGGER_NAME AS name, ACTION_TIMING AS timing, EVENT_MANIPULATION AS event,
            EVENT_OBJECT_TABLE AS on_table
       FROM information_schema.triggers WHERE trigger_schema = DATABASE() ORDER BY EVENT_OBJECT_TABLE, ACTION_TIMING`
  );
  const [routines] = await pool.query(
    `SELECT ROUTINE_NAME AS name, ROUTINE_TYPE AS type
       FROM information_schema.routines WHERE routine_schema = DATABASE() ORDER BY ROUTINE_NAME`
  );
  const [views] = await pool.query(
    `SELECT TABLE_NAME AS name FROM information_schema.views WHERE table_schema = DATABASE() ORDER BY TABLE_NAME`
  );
  res.json({ ...info, tables, triggers, routines, views });
};

// GET /api/dev/packages?game_id=3 -> every package, including hidden ones
exports.listPackages = async (req, res) => {
  if (!needPool(res)) return;
  const gameId = Number(req.query.game_id);
  const [rows] = await pool.execute(
    `SELECT p.package_id, p.game_id, g.name AS game, p.name, p.currency_amount, p.currency_name,
            p.full_price, p.price_uid, p.price_game_pass, p.is_active
       FROM packages p JOIN games g ON g.game_id = p.game_id
      WHERE (? = 0 OR p.game_id = ?)       -- 0 = all games
      ORDER BY p.game_id, p.package_id`,   // stable order: rows do not jump after a price edit
    [Number.isInteger(gameId) && gameId > 0 ? gameId : 0, Number.isInteger(gameId) && gameId > 0 ? gameId : 0]
  );
  res.json(rows.map(r => ({ ...r, is_active: Boolean(r.is_active) })));
};

// PATCH /api/dev/packages/:id  { full_price?, price_uid?, price_game_pass?, is_active? }
// Prices: a number > 0, or null for "this method is not offered".
// The CHECK constraints in schema.sql still apply (price <= full price, at
// least one method). Orders already in carts keep their snapshot prices.
exports.updatePackage = async (req, res) => {
  if (!needPool(res)) return;
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(404).json({ error: 'Package not found.' });

  const [found] = await pool.execute(
    'SELECT full_price, price_uid, price_game_pass, is_active FROM packages WHERE package_id = ?', [id]
  );
  if (!found.length) return res.status(404).json({ error: 'Package not found.' });

  // Start from the current values and replace only what was sent.
  const next = { ...found[0], is_active: Boolean(found[0].is_active) };
  const price = (key, nullable) => {
    if (!(key in req.body)) return true;
    const v = req.body[key];
    if (v === null && nullable) { next[key] = null; return true; }
    const n = Number(v);
    if (v === '' || v === null || !Number.isFinite(n) || n <= 0 || n > 99999999) return false;
    next[key] = Math.round(n * 100) / 100;
    return true;
  };
  if (!price('full_price', false) || !price('price_uid', true) || !price('price_game_pass', true)) {
    return res.status(400).json({ error: 'Prices must be numbers above 0 (leave a method price empty to turn that method off).' });
  }
  if ('is_active' in req.body) {
    if (typeof req.body.is_active !== 'boolean') return res.status(400).json({ error: 'is_active must be true or false.' });
    next.is_active = req.body.is_active;
  }

  try {
    await pool.execute(
      'UPDATE packages SET full_price = ?, price_uid = ?, price_game_pass = ?, is_active = ? WHERE package_id = ?',
      [next.full_price, next.price_uid, next.price_game_pass, next.is_active, id]
    );
  } catch (err) {
    if (err.code === 'ER_CHECK_CONSTRAINT_VIOLATED') {
      return res.status(400).json({
        error: 'Not saved: a discounted price cannot be above the full price, and at least one top-up method must have a price.'
      });
    }
    throw err;
  }
  const [[row]] = await pool.execute(
    'SELECT package_id, full_price, price_uid, price_game_pass, is_active FROM packages WHERE package_id = ?', [id]
  );
  console.log(`[audit] developer ${req.session.userId} updated package ${id}: ${JSON.stringify(req.body)}`);
  res.json({ ...row, is_active: Boolean(row.is_active) });
};
