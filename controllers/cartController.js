// Cart.  User flow steps 6–8.
// Adding goes through sp_add_to_cart. Editing/removing is plain SQL but
// ALWAYS joined to carts with  user_id = <session user> AND status = 'open',
// so a player can never touch another user's cart or an order already paid.
const { appPool: pool } = require('../config/db');

function itemIdFrom(req) {
  const id = Number(req.params.itemId);
  return Number.isInteger(id) && id > 0 ? id : null;
}

// GET /api/cart
exports.getCart = async (req, res) => {
  const [items] = await pool.execute(
    `SELECT ci.cart_item_id, ci.quantity, ci.unit_price, ci.full_price_snapshot,
            ci.quantity * ci.unit_price AS subtotal,
            p.package_id, p.name AS package_name, p.currency_amount, p.currency_name, p.is_active,
            g.game_id, g.name AS game_name,
            CASE WHEN ci.user_uid_id IS NOT NULL THEN 'UID' ELSE 'IDPASS' END AS method,
            uu.uid, uu.server, gp.username_email AS game_login
       FROM carts c
       JOIN cart_items ci ON ci.cart_id = c.cart_id
       JOIN packages   p  ON p.package_id = ci.package_id
       JOIN games      g  ON g.game_id = p.game_id
       LEFT JOIN user_uids    uu ON uu.id = ci.user_uid_id
       LEFT JOIN game_id_pass gp ON gp.id = ci.game_id_pass_id
      WHERE c.user_id = ? AND c.status = 'open'
      ORDER BY ci.cart_item_id`,
    [req.session.userId]
  );
  const total  = items.reduce((s, i) => s + Number(i.subtotal), 0);
  const saving = items.reduce((s, i) => s + (i.full_price_snapshot - i.unit_price) * i.quantity, 0);
  const count  = items.reduce((s, i) => s + i.quantity, 0);
  res.json({ items, total, saving, count });
};

// POST /api/cart/items  { package_id, method: 'UID'|'IDPASS', account_id, quantity }
exports.addItem = async (req, res) => {
  const packageId = Number(req.body.package_id);
  const accountId = Number(req.body.account_id);
  const method    = String(req.body.method || '').toUpperCase();
  const quantity  = req.body.quantity === undefined ? 1 : Number(req.body.quantity);

  if (!Number.isInteger(packageId) || !Number.isInteger(accountId) || !Number.isInteger(quantity)) {
    return res.status(400).json({ error: 'Please choose a package and a game account.' });
  }
  const [results] = await pool.execute(
    'CALL sp_add_to_cart(?, ?, ?, ?, ?)',
    [req.session.userId, packageId, method, accountId, quantity]
  );
  res.status(201).json(results[0][0]);       // { cart_id, cart_item_id, quantity }
};

// PATCH /api/cart/items/:itemId  { quantity }
exports.updateQuantity = async (req, res) => {
  const itemId   = itemIdFrom(req);
  const quantity = Number(req.body.quantity);
  if (!itemId) return res.status(404).json({ error: 'Item not found in your cart.' });
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
    return res.status(400).json({ error: 'Quantity must be between 1 and 99.' });
  }
  const [r] = await pool.execute(
    `UPDATE cart_items ci
       JOIN carts c ON c.cart_id = ci.cart_id
        SET ci.quantity = ?
      WHERE ci.cart_item_id = ? AND c.user_id = ? AND c.status = 'open'`,
    [quantity, itemId, req.session.userId]
  );
  if (r.affectedRows === 0) return res.status(404).json({ error: 'Item not found in your cart.' });
  res.json({ cart_item_id: itemId, quantity });
};

// DELETE /api/cart/items/:itemId
exports.removeItem = async (req, res) => {
  const itemId = itemIdFrom(req);
  if (!itemId) return res.status(404).json({ error: 'Item not found in your cart.' });
  const [r] = await pool.execute(
    `DELETE ci FROM cart_items ci
       JOIN carts c ON c.cart_id = ci.cart_id
      WHERE ci.cart_item_id = ? AND c.user_id = ? AND c.status = 'open'`,
    [itemId, req.session.userId]
  );
  if (r.affectedRows === 0) return res.status(404).json({ error: 'Item not found in your cart.' });
  res.json({ message: 'Item removed.' });
};
