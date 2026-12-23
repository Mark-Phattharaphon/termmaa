// Checkout, payment, purchase history, profile.  User flow steps 9–10.
const bcrypt = require('bcryptjs');
const { appPool: pool } = require('../config/db');
const { passwordProblem, EMAIL_RE, USERNAME_RE } = require('./authController');

// POST /api/checkout  -> Pending payment; the amount is calculated in SQL
exports.checkout = async (req, res) => {
  const [results] = await pool.execute('CALL sp_checkout(?, NULL)', [req.session.userId]);
  res.status(201).json(results[0][0]);       // { payment_id, cart_id, amount, ref_num, status }
};

// POST /api/payments/:id/confirm  { accept_terms: true }
// Demo stand-in for the bank's QR confirmation. trg_payment_paid then
// updates Total Save / order count; trg_payment_guard blocks double-paying.
exports.confirmPayment = async (req, res) => {
  const paymentId = Number(req.params.id);
  if (req.body.accept_terms !== true) {
    return res.status(400).json({ error: 'Please accept the terms of service.' });
  }
  if (!Number.isInteger(paymentId)) return res.status(404).json({ error: 'Payment not found.' });

  const [r] = await pool.execute(
    "UPDATE payments SET status = 'Paid' WHERE payment_id = ? AND user_id = ? AND status = 'Pending'",
    [paymentId, req.session.userId]
  );
  if (r.affectedRows === 0) {
    return res.status(409).json({ error: 'This payment was not found or is already finalised.' });
  }
  const [rows] = await pool.execute(
    'SELECT payment_id, amount, ref_num, status, paid_at FROM payments WHERE payment_id = ?',
    [paymentId]
  );
  res.json(rows[0]);
};

// GET /api/orders  -> purchase history, newest first, with items
// amount   = what was charged (locked by trg_payment_guard, never changes)
// refunded = items staff marked Failed on a Paid order (top-up not delivered)
// total    = amount - refunded, the order's real price after refunds
exports.history = async (req, res) => {
  const [payments] = await pool.execute(
    `SELECT p.payment_id, p.cart_id, p.amount, p.ref_num, p.status, p.created_at, p.paid_at,
            COALESCE(SUM(CASE WHEN p.status = 'Paid' AND ci.status = 'Failed'
                              THEN ci.quantity * ci.unit_price END), 0) AS refunded
       FROM payments p
       LEFT JOIN cart_items ci ON ci.cart_id = p.cart_id
      WHERE p.user_id = ?
      GROUP BY p.payment_id
      ORDER BY p.created_at DESC, p.payment_id DESC`,
    [req.session.userId]
  );
  if (!payments.length) return res.json([]);

  const [items] = await pool.execute(
    `SELECT ci.cart_id, ci.cart_item_id, ci.quantity, ci.unit_price, ci.full_price_snapshot, ci.status,
            p.name AS package_name, p.currency_amount, p.currency_name, g.name AS game_name,
            CASE WHEN ci.user_uid_id IS NOT NULL THEN 'UID' ELSE 'IDPASS' END AS method
       FROM carts c
       JOIN cart_items ci ON ci.cart_id = c.cart_id
       JOIN packages   p  ON p.package_id = ci.package_id
       JOIN games      g  ON g.game_id = p.game_id
      WHERE c.user_id = ? AND c.status = 'checked_out'
      ORDER BY ci.cart_item_id`,
    [req.session.userId]
  );
  const byCart = {};
  for (const it of items) (byCart[it.cart_id] ||= []).push(it);
  res.json(payments.map(p => ({
    ...p,
    total: Math.round((p.amount - p.refunded) * 100) / 100,
    items: byCart[p.cart_id] || []
  })));
};

// GET /api/profile
exports.getProfile = async (req, res) => {
  const [rows] = await pool.execute(
    `SELECT user_id, username, email, role, register_date, total_saving, total_transactions
       FROM users WHERE user_id = ?`,
    [req.session.userId]
  );
  res.json(rows[0]);
};

// PATCH /api/profile  { current_password, username?, email?, new_password? }
// Any change needs the current password (stops someone at an unlocked PC).
exports.updateProfile = async (req, res) => {
  const { current_password, new_password } = req.body;
  const username = req.body.username !== undefined ? String(req.body.username).trim() : undefined;
  const email    = req.body.email    !== undefined ? String(req.body.email).trim().toLowerCase() : undefined;

  const [rows] = await pool.execute(
    'SELECT username, email, password_hash FROM users WHERE user_id = ?', [req.session.userId]
  );
  if (!rows.length || !(await bcrypt.compare(String(current_password || ''), rows[0].password_hash))) {
    return res.status(403).json({ error: 'Current password is incorrect.' });   // 403, not 401: still logged in
  }

  // Start from the current values and replace only what was sent.
  const current = rows[0];
  let newUsername = current.username, newEmail = current.email, newHash = current.password_hash;
  let changed = false;
  if (username !== undefined) {
    if (!USERNAME_RE.test(username)) return res.status(400).json({ error: 'Username must be 3–50 letters, numbers or _.' });
    newUsername = username; changed = true;
  }
  if (email !== undefined) {
    if (!EMAIL_RE.test(email) || email.length > 100) return res.status(400).json({ error: 'Please enter a valid email.' });
    newEmail = email; changed = true;
  }
  if (new_password !== undefined && new_password !== '') {
    const pwErr = passwordProblem(new_password);
    if (pwErr) return res.status(400).json({ error: pwErr });
    newHash = await bcrypt.hash(new_password, 10); changed = true;
  }
  if (!changed) return res.status(400).json({ error: 'Nothing to update.' });

  try {
    await pool.execute(
      'UPDATE users SET username = ?, email = ?, password_hash = ? WHERE user_id = ?',
      [newUsername, newEmail, newHash, req.session.userId]
    );
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      const field = err.message.includes('uq_users_email') ? 'Email' : 'Username';
      return res.status(409).json({ error: `${field} is already registered.` });
    }
    throw err;
  }
  if (username !== undefined) req.session.username = username;
  res.json({ message: 'Profile saved.' });
};
