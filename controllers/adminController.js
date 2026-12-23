// Admin pages. Uses the termmaa_admin MySQL account, which can only read
// the admin views (no emails / password hashes) and change statuses.
const { adminPool: pool } = require('../config/db');
const { decrypt } = require('../utils/gameCrypto');

const ITEM_STATUSES    = ['InCart', 'Processing', 'Completed', 'Failed'];
const PAYMENT_STATUSES = ['Pending', 'Paid', 'Failed'];

// GET /api/admin/orders?item_status=Processing&payment_status=Paid
// The encrypted game password is NOT included in the list.
exports.listOrders = async (req, res) => {
  // A filter that is not given is NULL, and (? IS NULL OR ...) then matches every row.
  const item    = ITEM_STATUSES.includes(req.query.item_status) ? req.query.item_status : null;
  const payment = PAYMENT_STATUSES.includes(req.query.payment_status) ? req.query.payment_status : null;
  const [rows] = await pool.execute(
    `SELECT payment_id, ref_num, payment_status, payment_amount, ordered_at, paid_at,
            user_id, username, cart_item_id, game, package, currency_amount, currency_name,
            quantity, unit_price, item_status, method, uid, server, game_login, ingame_name
       FROM v_admin_orders
      WHERE (? IS NULL OR item_status = ?)
        AND (? IS NULL OR payment_status = ?)
      ORDER BY ordered_at DESC, cart_item_id`,
    [item, item, payment, payment]
  );
  res.json(rows);
};

// GET /api/admin/items/:itemId/credentials
// Decrypts ONE game password, only for a paid ID/PASS item still being processed.
exports.revealCredentials = async (req, res) => {
  const itemId = Number(req.params.itemId);
  const [rows] = await pool.execute(
    `SELECT cart_item_id, game, game_login, ingame_name, game_password_enc
       FROM v_admin_orders
      WHERE cart_item_id = ? AND method = 'IDPASS' AND item_status = 'Processing'`,
    [Number.isInteger(itemId) ? itemId : 0]
  );
  if (!rows.length) {
    return res.status(404).json({ error: 'No ID/PASS item waiting for processing with that id.' });
  }
  const r = rows[0];
  let password;
  try {
    password = decrypt(r.game_password_enc);
  } catch (err) {
    // Happens when the row was encrypted with a different GAME_PASS_KEY
    // (key changed in .env after it was saved) or is fake test data
    // inserted by sql/test_routines.sql.
    console.error(`[audit] could not decrypt game credentials for item ${r.cart_item_id}: ${err.message}`);
    return res.status(422).json({
      error: 'This game password cannot be decrypted. It was saved with a different GAME_PASS_KEY, '
           + 'or it is test data from test_routines.sql. Ask the customer to re-enter it.'
    });
  }
  console.log(`[audit] staff user ${req.session.userId} viewed game credentials for item ${r.cart_item_id}`);
  res.json({
    cart_item_id: r.cart_item_id, game: r.game, game_login: r.game_login,
    ingame_name: r.ingame_name, game_password: password
  });
};

// PATCH /api/admin/items/:itemId  { status: 'Completed' | 'Failed' }
// Only items that are Processing (i.e. paid) can be finished.
exports.updateItemStatus = async (req, res) => {
  const itemId = Number(req.params.itemId);
  const status = req.body.status;
  if (!['Completed', 'Failed'].includes(status)) {
    return res.status(400).json({ error: 'Status must be Completed or Failed.' });
  }
  const [r] = await pool.execute(
    "UPDATE cart_items SET status = ? WHERE cart_item_id = ? AND status = 'Processing'",
    [status, Number.isInteger(itemId) ? itemId : 0]
  );
  if (r.affectedRows === 0) return res.status(409).json({ error: 'Item not found or not in Processing.' });
  res.json({ cart_item_id: itemId, status });
};

// PATCH /api/admin/payments/:id  { status: 'Paid' | 'Failed' }
// For Pending payments (e.g. confirming a bank transfer by hand).
exports.updatePaymentStatus = async (req, res) => {
  const paymentId = Number(req.params.id);
  const status = req.body.status;
  if (!['Paid', 'Failed'].includes(status)) {
    return res.status(400).json({ error: 'Status must be Paid or Failed.' });
  }
  const [r] = await pool.execute(
    "UPDATE payments SET status = ? WHERE payment_id = ? AND status = 'Pending'",
    [status, Number.isInteger(paymentId) ? paymentId : 0]
  );
  if (r.affectedRows === 0) return res.status(409).json({ error: 'Payment not found or already finalised.' });
  res.json({ payment_id: paymentId, status });
};

// GET /api/admin/stats  -> sales per game + customer totals (no personal info)
exports.stats = async (req, res) => {
  const [sales] = await pool.execute('SELECT * FROM v_admin_sales_by_game ORDER BY revenue DESC, game');
  const [customers] = await pool.execute(
    'SELECT * FROM v_admin_customers ORDER BY total_transactions DESC, user_id'
  );
  res.json({ sales, customers });
};

// PATCH /api/admin/packages/:id  { is_active: true|false }
exports.setPackageActive = async (req, res) => {
  const packageId = Number(req.params.id);
  if (typeof req.body.is_active !== 'boolean') {
    return res.status(400).json({ error: 'is_active must be true or false.' });
  }
  const [r] = await pool.execute(
    'UPDATE packages SET is_active = ? WHERE package_id = ?',
    [req.body.is_active, Number.isInteger(packageId) ? packageId : 0]
  );
  if (r.affectedRows === 0) return res.status(404).json({ error: 'Package not found.' });
  res.json({ package_id: packageId, is_active: req.body.is_active });
};
