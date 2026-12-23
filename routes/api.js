// All REST routes. One line per route; CRUD noted on the right.
const router = require('express').Router();
const { requireLogin, requireRole, wrap } = require('../middleware/auth');

const auth    = require('../controllers/authController');
const catalog = require('../controllers/catalogController');
const account = require('../controllers/gameAccountController');
const cart    = require('../controllers/cartController');
const order   = require('../controllers/orderController');
const admin   = require('../controllers/adminController');
const dev     = require('../controllers/devController');

// --- Auth ----------------------------------------------------------------
router.post('/auth/register', wrap(auth.register));                 // CREATE users
router.post('/auth/login',    wrap(auth.login));                    // READ users
router.post('/auth/logout',   auth.logout);
router.get ('/auth/me',       auth.me);

// --- Catalogue (public) ----------------------------------------------------
router.get('/games',     wrap(catalog.listGames));                  // READ games (+search)
router.get('/games/:id', wrap(catalog.getGame));                    // READ packages

// --- Saved game accounts (login) ---------------------------------------------
router.get ('/games/:id/accounts', requireLogin, wrap(account.list));
router.post('/games/:id/uids',     requireLogin, wrap(account.addUid));     // CREATE user_uids
router.post('/games/:id/idpass',   requireLogin, wrap(account.addIdPass));  // CREATE game_id_pass

// --- Cart (login) ------------------------------------------------------------
router.get   ('/cart',               requireLogin, wrap(cart.getCart));        // READ
router.post  ('/cart/items',         requireLogin, wrap(cart.addItem));        // CREATE via sp_add_to_cart
router.patch ('/cart/items/:itemId', requireLogin, wrap(cart.updateQuantity)); // UPDATE
router.delete('/cart/items/:itemId', requireLogin, wrap(cart.removeItem));     // DELETE

// --- Checkout / payment / history / profile (login) ----------------------------
router.post ('/checkout',             requireLogin, wrap(order.checkout));       // CREATE via sp_checkout
router.post ('/payments/:id/confirm', requireLogin, wrap(order.confirmPayment)); // UPDATE -> triggers
router.get  ('/orders',               requireLogin, wrap(order.history));        // READ payments
router.get  ('/profile',              requireLogin, wrap(order.getProfile));
router.patch('/profile',              requireLogin, wrap(order.updateProfile));  // UPDATE users

// --- Admin (role admin or developer) ---------------------------------------------
const staff = requireRole('admin', 'developer');
router.get  ('/admin/orders',                    staff, wrap(admin.listOrders));
router.get  ('/admin/items/:itemId/credentials', staff, wrap(admin.revealCredentials));
router.patch('/admin/items/:itemId',             staff, wrap(admin.updateItemStatus));
router.patch('/admin/payments/:id',              staff, wrap(admin.updatePaymentStatus));
router.patch('/admin/packages/:id',              staff, wrap(admin.setPackageActive));
router.get  ('/admin/stats',                     staff, wrap(admin.stats));

// --- Developer (role developer only; uses the termmaa_dev MySQL account) -------
const developer = requireRole('developer');
router.get  ('/dev/overview',     developer, wrap(dev.overview));
router.get  ('/dev/packages',     developer, wrap(dev.listPackages));
router.patch('/dev/packages/:id', developer, wrap(dev.updatePackage));   // UPDATE packages (prices)

module.exports = router;
