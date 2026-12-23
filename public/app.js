// =====================================================================
//  TermMaa front-end — talks to the Express API (server/), no fake data.
//  The original localStorage prototype is kept as app.prototype.js.
//
//  Security rule for this file: every value that came from the server or
//  the user goes through esc() before it is put into HTML. Inline
//  onclick handlers only ever receive numbers or fixed strings.
// =====================================================================

// ---------- helpers ----------
const esc = v => String(v ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function money(n) {
  return '฿' + Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
}
function fmtDate(d) { return d ? new Date(d).toLocaleDateString('en-GB') : '—'; }
function fmtDateTime(d) {
  return d ? new Date(d).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
}
function initials(name) {
  return String(name).split(/\s+/).filter(w => /[A-Z0-9]/.test(w[0] || ''))
    .slice(0, 2).map(w => w[0]).join('').toUpperCase();
}
function statusClass(s) {
  if (s === 'Paid' || s === 'Completed') return 'complete';
  if (s === 'Failed') return 'failed';
  return 'pending';
}
// Game icon from games.cover. If the file is missing it removes itself and
// the initials underneath show instead.
function coverImg(g) {
  return g.cover ? `<img class="cover-img" src="${esc(g.cover)}" alt="${esc(g.name)}" loading="lazy" onerror="this.remove()">` : '';
}
// Currency picture from packages.image, falling back to a built-in placeholder.
function currencyKind(name) {
  const n = String(name).toLowerCase();
  if (n.includes('diamond')) return 'gem';
  if (n.includes('crystal') || n.includes('shard') || n.includes('core')) return 'crystal';
  if (n.includes('silver') || n.includes('coin')) return 'coins';
  return 'token';
}
function currencyImg(p) {
  const fallback = `images/currency/_${currencyKind(p.currency_name)}.svg`;
  return `<div class="pack-img"><img src="${esc(p.image || fallback)}" alt="${esc(p.currency_name)}" loading="lazy" onerror="this.onerror=null;this.src='${fallback}'"></div>`;
}
function statusLabel(s) { return s === 'InCart' ? 'Awaiting payment' : s; }
function isStaff() { return state.user && ['admin', 'developer'].includes(state.user.role); }
function val(sel) { const el = document.querySelector(sel); return el ? el.value : ''; }

let toastTimer;
function toast(msg) {
  const t = document.querySelector('.toast');
  if (!t) return;
  t.textContent = msg;                       // textContent: never interpreted as HTML
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

// All requests go through here. Errors become exceptions with the
// server's message, e.g. "That game account does not belong to you".
async function api(method, path, body) {
  const opts = { method, credentials: 'same-origin', headers: {} };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  let res;
  try { res = await fetch('/api' + path, opts); }
  catch { throw new Error('Cannot reach the server. Is it running?'); }
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    if (res.status === 401 && state.user && !path.startsWith('/auth/')) {
      state.user = null;                     // session expired
    }
    const err = new Error((data && data.error) || 'Something went wrong.');
    err.status = res.status;
    throw err;
  }
  return data;
}

// ---------- state & routing ----------
const state = {
  user: null,                // { user_id, username, role }
  cartCount: 0,
  search: '',
  game: null,                // current game + packages
  accounts: { uids: [], logins: [] },
  method: 'UID',
  selectedAccount: null,     // id to pre-select after saving a new account
  packQty: {},
  lastPayment: null,
  profile: null,
  adminTab: 'orders',
  adminFilter: 'Processing',
  revealed: {}               // cart_item_id -> decrypted game password (admin)
};

let route = 'home', routeId = null, renderSeq = 0;

function go(r, id = null) {
  const h = '#' + r + (id ? '/' + id : '');
  if (location.hash === h) render(); else location.hash = h;
}
function readHash() {
  const [r, id] = location.hash.replace(/^#/, '').split('/');
  route = r || 'home';
  routeId = id ? Number(id) : null;
}
window.addEventListener('hashchange', () => {
  readHash(); window.scrollTo({ top: 0, behavior: 'smooth' }); render();
});

async function refreshCartCount() {
  if (!state.user) { state.cartCount = 0; return; }
  try { state.cartCount = (await api('GET', '/cart')).count; } catch { /* ignore */ }
  const fab = document.querySelector('.fab-cart');
  if (fab) fab.outerHTML = cartFabButton();
}

// ---------- shared layout ----------
function header() {
  const nav = state.user
    ? `${isStaff() ? `<button class="nav-btn" onclick="go('admin')">Admin</button>` : ''}
       <button class="nav-btn" onclick="go('profile')">Account</button>
       <button class="nav-btn" onclick="logout()">Log out</button>`
    : `<button class="nav-btn" onclick="go('register')">Register</button>
       <button class="gold-btn" onclick="go('login')">Login</button>`;
  return `<header class="topbar"><div class="container topbar-inner">
    <a class="brand" href="#home"><img src="logo.svg" alt="TermMaa logo"/><span class="brand-name">TermMaa</span><span class="brand-mark">888</span></a>
    <div class="search-wrap"><input id="searchBox" class="search" placeholder="Search games..." value="${esc(state.search)}" oninput="onSearch(event)"/></div>
    <nav class="nav">${nav}</nav>
  </div></header>`;
}
function cartFabButton() {
  return `<button class="fab-cart" onclick="go('cart')" aria-label="Open cart"><span>🛒</span>${state.cartCount ? `<b class="cart-count">${state.cartCount}</b>` : ''}</button>`;
}
function shell(body, { auth = false } = {}) {
  const main = auth ? `<main class="auth-wrap">${body}</main>` : `<main class="container page-wrap">${body}</main>`;
  return `<div class="site-shell">${header()}${main}${cartFabButton()}<div class="toast"></div></div>`;
}
function loading() { return shell(`<div class="loading">Loading…</div>`); }
function errorPage(msg) {
  return shell(`<div class="panel empty">${esc(msg)}<div style="margin-top:12px"><button class="gold-btn" onclick="go('home')">Back to Home Page</button></div></div>`);
}

// ---------- render ----------
async function render() {
  const seq = ++renderSeq;
  const app = document.getElementById('app');
  const needsLogin = ['cart', 'payment', 'profile', 'admin'];
  if (needsLogin.includes(route) && !state.user) {
    go('login'); setTimeout(() => toast('Please log in first.'), 50); return;
  }
  if (route === 'admin' && !isStaff()) { go('home'); return; }

  const pages = {
    home: homePage, login: loginPage, register: registerPage, game: gamePage,
    cart: cartPage, payment: paymentPage, completed: completedPage,
    profile: profilePage, admin: adminPage
  };
  const page = pages[route] || homePage;
  if (page.constructor.name === 'AsyncFunction') app.innerHTML = loading();

  let html;
  try { html = await page(); }
  catch (e) {
    if (e.status === 401) { state.user = null; go('login'); return; }
    html = errorPage(e.message);
  }
  if (seq !== renderSeq || html === null) return;   // a newer navigation won
  app.innerHTML = html;

  // The game page's method fields and pack grid depend on state.method.
  if (route === 'game') paintGameParts();
  // Keep typing focus when a search jumped here from another page.
  const sb = document.getElementById('searchBox');
  if (sb && route === 'home' && state.search) {
    sb.focus(); sb.setSelectionRange(sb.value.length, sb.value.length);
  }
}

// ---------- home & search ----------
function gameCards(games) {
  if (!games.length) return `<div class="panel empty" style="grid-column:1/-1">No games start with “${esc(state.search)}”.</div>`;
  return games.map(g => `<article class="game-card">
    <div class="game-art">${coverImg(g)}<span>${esc(initials(g.name))}</span></div>
    <div class="game-name">${esc(g.name)}</div>
    <div class="game-meta">${esc(g.genre)}</div>
    <div class="game-card-actions"><button class="ghost-btn" onclick="go('game',${Number(g.game_id)})">View</button><button class="primary-btn" onclick="go('game',${Number(g.game_id)})">Top up</button></div>
  </article>`).join('');
}
async function homePage() {
  const games = await api('GET', '/games' + (state.search ? '?search=' + encodeURIComponent(state.search) : ''));
  const heroActions = state.user
    ? `<button class="gold-btn" onclick="go('cart')">Open cart</button>`
    : `<button class="gold-btn" onclick="go('login')">Log in to top up</button><button class="ghost-btn" onclick="go('register')">Create account</button>`;
  return shell(`
    <section class="hero"><div class="hero-card"><div class="eyebrow">Fast game top-up</div>
      <h1>Power up your games with <span style="color:var(--gold)">TermMaa 888</span></h1>
      <p>Browse games, compare the regular price with the discounted TermMaa price, top up by UID or game ID, and pay for several games in one cart.</p>
      <div class="hero-actions">${heroActions}</div></div></section>
    <section class="section" style="padding-top:12px"><div class="section-head"><div><h2 class="section-title">GAMES</h2><div class="subtle">Choose a game to see its packs</div></div></div>
      <div class="game-grid" id="gameGrid">${gameCards(games)}</div></section>`);
}
let searchTimer;
function onSearch(e) {
  state.search = e.target.value.trim();
  clearTimeout(searchTimer);
  searchTimer = setTimeout(async () => {
    if (route !== 'home') { go('home'); return; }
    try {
      const games = await api('GET', '/games' + (state.search ? '?search=' + encodeURIComponent(state.search) : ''));
      const grid = document.getElementById('gameGrid');
      if (grid) grid.innerHTML = gameCards(games);
    } catch (err) { toast(err.message); }
  }, 250);
}

// ---------- auth ----------
function loginPage() {
  return shell(`<section class="panel auth-card"><a class="back-link" href="#home">← Back</a>
    <h2>Login</h2><p class="subtle">Access your cart, profile, history, and game top-ups.</p>
    <form class="form-grid" onsubmit="login(event)">
      <div class="field"><label for="loginEmail">Email</label><input id="loginEmail" type="email" autocomplete="email" required placeholder="you@example.com" value="${esc(state.prefillEmail || '')}"/></div>
      <div class="field"><label for="loginPass">Password</label><input id="loginPass" type="password" autocomplete="current-password" required placeholder="Password"/></div>
      <div class="auth-actions"><button class="gold-btn" type="submit">Login</button><button class="ghost-btn" type="button" onclick="go('register')">Register</button></div>
    </form>
    <div class="demo-note">Demo accounts: <b>demo@termmaa.test / user1234</b> · admin: <b>admin@termmaa.test / admin1234</b></div>
  </section>`, { auth: true });
}
async function login(e) {
  e.preventDefault();
  const btn = e.submitter; if (btn) btn.disabled = true;
  try {
    state.user = await api('POST', '/auth/login', { email: val('#loginEmail'), password: val('#loginPass') });
    state.prefillEmail = '';
    await refreshCartCount();
    go(isStaff() ? 'admin' : 'home');
    setTimeout(() => toast(`Welcome back, ${state.user.username}`), 50);
  } catch (err) { toast(err.message); if (btn) btn.disabled = false; }
}
function registerPage() {
  return shell(`<section class="panel auth-card"><a class="back-link" href="#login">← Back</a>
    <h2>Register</h2><p class="subtle">Create your TermMaa account.</p>
    <form class="form-grid" onsubmit="registerUser(event)">
      <div class="field"><label for="regUser">Username</label><input id="regUser" autocomplete="username" required maxlength="50" placeholder="3–50 letters, numbers or _"/></div>
      <div class="field"><label for="regEmail">Email</label><input id="regEmail" type="email" autocomplete="email" required maxlength="100" placeholder="you@example.com"/></div>
      <div class="field"><label for="regPass">Password</label><input id="regPass" type="password" autocomplete="new-password" required placeholder="At least 8 characters, a letter and a number"/></div>
      <div class="field"><label for="regPass2">Confirm password</label><input id="regPass2" type="password" autocomplete="new-password" required placeholder="Type it again"/></div>
      <button class="primary-btn" type="submit">Register</button>
    </form>
    <div class="auth-footer">Have an account? <button class="text-btn" onclick="go('login')">Login</button></div>
  </section>`, { auth: true });
}
async function registerUser(e) {
  e.preventDefault();
  if (val('#regPass') !== val('#regPass2')) { toast('Passwords do not match.'); return; }
  const btn = e.submitter; if (btn) btn.disabled = true;
  try {
    const r = await api('POST', '/auth/register', { username: val('#regUser'), email: val('#regEmail'), password: val('#regPass') });
    state.prefillEmail = val('#regEmail');
    go('login'); setTimeout(() => toast(r.message), 50);
  } catch (err) { toast(err.message); if (btn) btn.disabled = false; }
}
async function logout() {
  try { await api('POST', '/auth/logout'); } catch { /* ignore */ }
  state.user = null; state.cartCount = 0; state.revealed = {};
  go('home'); setTimeout(() => toast('Logged out'), 50);
}

// ---------- game / packs ----------
function priceFor(p) { return state.method === 'UID' ? p.price_uid : p.price_game_pass; }

async function gamePage() {
  const game = await api('GET', '/games/' + routeId);
  state.game = game;
  state.packQty = {};
  state.accounts = state.user ? await api('GET', `/games/${game.game_id}/accounts`) : { uids: [], logins: [] };
  // default to UID unless no package offers it
  state.method = game.packages.some(p => p.price_uid != null) ? 'UID' : 'IDPASS';
  state.selectedAccount = null;

  return shell(`<a class="back-link" href="#home">← Back</a>
    <section class="panel game-detail">
      <div class="detail-art">${coverImg(game)}<span>${esc(initials(game.name))}</span></div>
      <div>
        <div class="detail-top"><div><h1 class="detail-title">${esc(game.name)}</h1><div class="subtle">${esc(game.genre)}</div></div><span class="status complete">${game.packages.length} packs</span></div>
        <div class="detail-controls">
          <div class="method-heading"><span class="eyebrow">Top-up method</span><strong>Choose how you will top up ${esc(game.name)}</strong></div>
          <div class="method-switch">
            <button type="button" class="method-btn" data-method="UID" onclick="setMethod('UID')">UID</button>
            <button type="button" class="method-btn" data-method="IDPASS" onclick="setMethod('IDPASS')">ID-PASS</button>
          </div>
          <div id="topupMethodFields"></div>
          <div class="demo-note">${state.user
            ? 'Pick a saved game account or enter a new one, then add a pack. Prices depend on the top-up method.'
            : 'You must be logged in before topping up.'} Your game password is encrypted before it is stored.</div>
        </div>
        <div class="pack-grid" id="packGrid"></div>
      </div>
    </section>`);
}
// gamePage returns HTML first; these fill the method-dependent parts after it is on screen.
function paintGameParts() {
  document.querySelectorAll('.method-btn').forEach(b => b.classList.toggle('active', b.dataset.method === state.method));
  const f = document.getElementById('topupMethodFields');
  const g = document.getElementById('packGrid');
  if (f) f.innerHTML = methodFields();
  if (g) g.innerHTML = packCards();
}
function setMethod(m) { state.method = m; state.selectedAccount = null; paintGameParts(); }

function methodFields() {
  const isUid = state.method === 'UID';
  const saved = isUid ? state.accounts.uids : state.accounts.logins;
  const idLabel = state.game.uid_label || 'UID';            // e.g. "Riot ID (Name#TAG)", "Open ID"
  const servers = state.game.server_options;                 // e.g. ["Asia","America",...] or null
  const label = a => isUid ? `${a.uid}${a.server ? ' (' + a.server + ')' : ''}` : `${a.username_email}${a.ingame_name ? ' — ' + a.ingame_name : ''}`;
  const sel = state.selectedAccount ?? (saved[0] && saved[0].id);
  const select = saved.length ? `<div class="field"><label for="accountSelect">${isUid ? 'Saved ' + esc(idLabel) : 'Saved game login'}</label>
      <select id="accountSelect" onchange="toggleNewAccount()">
        ${saved.map(a => `<option value="${Number(a.id)}" ${a.id === sel ? 'selected' : ''}>${esc(label(a))}</option>`).join('')}
        <option value="new">+ Enter a new ${isUid ? esc(idLabel.replace(/ \(.*\)$/, '')) : 'login'}</option>
      </select></div>` : '';
  const serverField = servers
    ? `<div class="field"><label for="topupServer">Server</label><select id="topupServer"><option value="">Choose server</option>${servers.map(s => `<option>${esc(s)}</option>`).join('')}</select></div>`
    : '';
  const newFields = isUid
    ? `<div class="form-row"><div class="field"><label for="topupUid">${esc(idLabel)}</label><input id="topupUid" maxlength="100" autocomplete="off" placeholder="Enter your ${esc(idLabel.replace(/ \(.*\)$/, ''))}"/></div>${serverField}</div>`
    : `<div class="form-row"><div class="field"><label for="topupLogin">Game ID / email</label><input id="topupLogin" maxlength="100" autocomplete="off" placeholder="Enter game ID or email"/></div>
         <div class="field"><label for="topupPass">Game password</label><input id="topupPass" type="password" autocomplete="off" placeholder="Enter game password"/></div></div>
       <div class="field"><label for="topupIgn">In-game name</label><input id="topupIgn" maxlength="100" placeholder="Optional"/></div>`;
  return `${select}<div id="newAccountFields" style="display:${saved.length ? 'none' : 'grid'};gap:10px">${newFields}</div>`;
}
function toggleNewAccount() {
  const box = document.getElementById('newAccountFields');
  if (box) box.style.display = val('#accountSelect') === 'new' ? 'grid' : 'none';
}
function packCards() {
  return state.game.packages.map(p => {
    const price = priceFor(p);
    const id = Number(p.package_id);
    const qty = state.packQty[id] || 1;
    const pic = currencyImg(p);
    if (price == null) {
      return `<article class="pack-card pack-unavailable">${pic}<div class="pack-name">${esc(p.name)}</div>
        <div class="subtle" style="margin-top:12px;font-size:13px">Not available with ${state.method === 'UID' ? 'UID' : 'ID-PASS'}</div></article>`;
    }
    const off = Math.round((1 - price / p.full_price) * 100);
    // Layout follows the reference: picture, "520 FC Points", big price, then the discount.
    return `<article class="pack-card">${pic}
      <div class="pack-name">${esc(p.name)}</div>
      ${p.currency_amount !== parseInt(p.name, 10) ? `<div class="currency">= ${Number(p.currency_amount).toLocaleString()} ${esc(p.currency_name)} total</div>` : ''}
      <div class="pack-price">${money(price)}</div>
      <div class="price-row"><span class="old-price">${money(p.full_price)}</span>${off > 0 ? `<span class="discount">${off}% OFF</span>` : ''}</div>
      <div class="quantity-row"><span class="subtle">Qty</span><div class="stepper"><button type="button" onclick="changePackQty(${id},-1)" aria-label="Decrease">−</button><span id="qty-${id}">${qty}</span><button type="button" onclick="changePackQty(${id},1)" aria-label="Increase">+</button></div></div>
      <button class="primary-btn pack-add" onclick="addToCart(${id}, this)">Add to cart</button></article>`;
  }).join('');
}
function changePackQty(id, d) {
  const q = Math.min(99, Math.max(1, (state.packQty[id] || 1) + d));
  state.packQty[id] = q;
  const s = document.getElementById('qty-' + id); if (s) s.textContent = q;
}

// Returns the id of the saved UID / login to use, saving a new one first if needed.
async function resolveAccountId() {
  const gid = state.game.game_id;
  const chosen = val('#accountSelect');
  if (chosen && chosen !== 'new') return Number(chosen);

  let r;
  if (state.method === 'UID') {
    const uid = val('#topupUid').trim();
    const idName = (state.game.uid_label || 'UID').replace(/ \(.*\)$/, '');
    if (!uid) throw new Error(`Please enter your ${idName}.`);
    if (state.game.server_options && !val('#topupServer')) throw new Error('Please choose your server.');
    r = await api('POST', `/games/${gid}/uids`, { uid, server: val('#topupServer').trim() });
  } else {
    const login = val('#topupLogin').trim(), password = val('#topupPass');
    if (!login || !password) throw new Error('Please enter your game ID and password.');
    r = await api('POST', `/games/${gid}/idpass`, { login, password, ingame_name: val('#topupIgn').trim() });
  }
  state.accounts = await api('GET', `/games/${gid}/accounts`);
  state.selectedAccount = r.id;
  paintGameParts();                                   // now shows it as a saved account
  if (r.already_saved && state.method === 'IDPASS') {
    setTimeout(() => toast('That login was already saved, so the saved password is used.'), 2700);
  }
  return r.id;
}
async function addToCart(packageId, btn) {
  if (!state.user) { go('login'); setTimeout(() => toast('Please log in before topping up a game.'), 50); return; }
  btn.disabled = true;
  try {
    const accountId = await resolveAccountId();
    const pack = state.game.packages.find(p => p.package_id === packageId);
    await api('POST', '/cart/items', {
      package_id: packageId, method: state.method, account_id: accountId, quantity: state.packQty[packageId] || 1
    });
    await refreshCartCount();
    toast(`${pack.name} added to cart`);
  } catch (err) { toast(err.message); }
  btn.disabled = false;   // (if the grid was repainted, the new buttons are already enabled)
}

// ---------- cart ----------
function accountLine(i) {
  return i.method === 'UID'
    ? `UID ${esc(i.uid)}${i.server ? ' (' + esc(i.server) + ')' : ''}`
    : `ID-PASS ${esc(i.game_login)}`;
}
async function cartPage() {
  const cart = await api('GET', '/cart');
  state.cartCount = cart.count;
  const body = cart.items.length ? `<div class="cart-list">${cart.items.map(i => {
      const id = Number(i.cart_item_id);
      return `<article class="cart-item">
        <div><div class="cart-item-title">${esc(i.game_name)}</div>
          <small>${esc(i.package_name)} • ${Number(i.currency_amount).toLocaleString()} ${esc(i.currency_name)}</small>
          <small>${accountLine(i)}</small>
          ${i.is_active ? '' : '<small class="cart-warning">No longer available. Please remove it.</small>'}</div>
        <div><div class="subtle" style="font-size:12px">Price</div><b class="new-price">${money(i.unit_price)}</b> <span class="old-price" style="font-size:12px">${money(i.full_price_snapshot)}</span></div>
        <div><div class="subtle" style="font-size:12px">Qty</div><div class="stepper"><button onclick="setCartQty(${id},${i.quantity - 1})" aria-label="Decrease">−</button><span>${Number(i.quantity)}</span><button onclick="setCartQty(${id},${i.quantity + 1})" aria-label="Increase">+</button></div></div>
        <div style="text-align:right"><div class="subtle" style="font-size:12px">Subtotal</div><b>${money(i.subtotal)}</b></div>
        <button class="remove-btn" onclick="removeCart(${id})" title="Delete item" aria-label="Delete item">✕</button>
      </article>`; }).join('')}</div>
    <div class="cart-summary"><div class="total-box"><div class="total-label">You save</div><div class="total-value" style="font-size:18px">${money(cart.saving)}</div></div>
      <div class="total-box"><div class="total-label">Total Price</div><div class="total-value">${money(cart.total)}</div></div>
      <button class="gold-btn" onclick="go('payment')">Purchase</button></div>`
    : `<div class="panel empty">Your cart is empty.<div style="margin-top:12px"><button class="gold-btn" onclick="go('home')">Browse games</button></div></div>`;
  return shell(`<a class="back-link" href="#home">← Back</a>
    <div class="section-head"><div><h2 class="section-title">Cart</h2><div class="subtle">Increase, decrease, or delete any item.</div></div></div>${body}`);
}
async function setCartQty(id, q) {
  if (q < 1) return removeCart(id);
  if (q > 99) { toast('Quantity must be between 1 and 99.'); return; }
  try { await api('PATCH', `/cart/items/${id}`, { quantity: q }); render(); }
  catch (err) { toast(err.message); }
}
async function removeCart(id) {
  try { await api('DELETE', `/cart/items/${id}`); await render(); toast('Item removed'); }
  catch (err) { toast(err.message); }
}

// ---------- payment ----------
async function paymentPage() {
  const cart = await api('GET', '/cart');
  if (!cart.items.length) { go('cart'); return null; }
  return shell(`<a class="back-link" href="#cart">← Back</a>
    <div class="payment-grid"><section class="panel" style="padding:24px">
      <h2 class="section-title">Payment</h2><div class="subtle" style="margin-top:4px">Method of payment: QR PromptPay (demo)</div>
      <div style="margin-top:22px"><div class="total-label">Total price · ${cart.count} item(s)</div><div class="total-value">${money(cart.total)}</div>
        <div class="subtle" style="margin-top:4px">You save ${money(cart.saving)}</div></div>
      <div class="terms"><input id="terms" type="checkbox"/> <label for="terms">Accept term of service</label></div>
      <div style="margin-top:18px"><button class="gold-btn" onclick="payNow(this)">Confirm</button></div>
      <div class="demo-note">Demo: pressing Confirm stands in for the bank confirming the QR payment.</div>
    </section>
    <aside class="panel" style="padding:18px"><div class="qr-box"><div class="fake-qr" aria-label="Demo QR code"></div></div></aside></div>`);
}
async function payNow(btn) {
  if (!document.getElementById('terms').checked) { toast('Please accept the terms of service.'); return; }
  btn.disabled = true;
  let payment;
  try {
    payment = await api('POST', '/checkout');                       // sp_checkout
  } catch (err) { toast(err.message); btn.disabled = false; return; }
  try {
    state.lastPayment = await api('POST', `/payments/${payment.payment_id}/confirm`, { accept_terms: true });
  } catch (err) {
    go('profile'); setTimeout(() => toast('Order created but not confirmed: ' + err.message), 50); return;
  }
  state.cartCount = 0;
  go('completed');
}
function completedPage() {
  const p = state.lastPayment;
  return shell(`<section class="panel completed"><div class="check">✓</div><h2>Payment Completed</h2>
    ${p ? `<p class="subtle">Reference <b>${esc(p.ref_num)}</b> · ${money(p.amount)}</p>` : ''}
    <p class="subtle">Thank you. The process may take 5–10 minutes. You can follow it in your purchase history.</p>
    <div class="hero-actions" style="justify-content:center"><button class="gold-btn" onclick="go('home')">Back to Home Page</button><button class="ghost-btn" onclick="go('profile')">View history</button></div></section>`);
}

// ---------- profile & history ----------
async function profilePage() {
  const [profile, orders] = await Promise.all([api('GET', '/profile'), api('GET', '/orders')]);
  state.profile = profile;
  const history = orders.length ? orders.map(o => {
    const games = [...new Set(o.items.map(i => i.game_name))].join(', ');
    // failed top-ups were not delivered, so they don't count as savings (matches trg_item_failed)
    const saved = o.items.filter(i => i.status !== 'Failed')
                         .reduce((s, i) => s + (i.full_price_snapshot - i.unit_price) * i.quantity, 0);
    return `<article class="history-item">
      <div class="history-head"><div><b>${esc(games)}</b><small style="display:block;color:var(--muted)">${fmtDateTime(o.created_at)} • ${esc(o.ref_num)}</small></div>
        <span class="status ${statusClass(o.status)}">${esc(o.status)}</span></div>
      <div style="margin-top:11px;display:grid;gap:6px">${o.items.map(i => `
        <div style="display:flex;justify-content:space-between;gap:10px;color:#decfbf;align-items:center">
          <span>${esc(i.package_name)} × ${Number(i.quantity)} <span class="status ${statusClass(i.status)}" style="margin-left:6px">${esc(statusLabel(i.status))}</span></span>
          <span class="${i.status === 'Failed' && o.status === 'Paid' ? 'refunded-price' : ''}">${money(i.unit_price * i.quantity)}</span></div>`).join('')}</div>
      <div style="margin-top:12px;display:flex;justify-content:space-between;gap:10px;align-items:flex-end"><span class="subtle">Saved ${money(saved)}</span>
        <span style="text-align:right"><span style="color:var(--gold);font-weight:900">Total: ${money(o.total ?? o.amount)}</span>
        ${o.refunded > 0 ? `<small class="refund-note">Paid ${money(o.amount)} · ${money(o.refunded)} refunded (failed top-up)</small>` : ''}</span></div>
    </article>`; }).join('') : `<div class="panel empty">No purchase history yet.</div>`;

  return shell(`<div class="account-grid">
    <section class="panel" style="padding:22px">
      <div class="section-head"><div><h2 class="section-title">Profile</h2><div class="subtle">Account created: ${fmtDate(profile.register_date)}</div></div><button class="ghost-btn" onclick="logout()">Log out</button></div>
      <div class="save-card"><div><div class="save-label">Total Save</div><div class="save-value">${money(profile.total_saving)}</div>
        <div class="save-help">All-time money saved through TermMaa discounts · ${Number(profile.total_transactions)} order(s) paid</div></div><div class="save-icon">$</div></div>
      <form class="profile-form" onsubmit="saveProfile(event)">
        <div class="field"><label for="pfUser">Username</label><input id="pfUser" maxlength="50" value="${esc(profile.username)}"/></div>
        <div class="field"><label for="pfEmail">Email</label><input id="pfEmail" type="email" maxlength="100" value="${esc(profile.email)}"/></div>
        <div class="field"><label for="pfNew">New password</label><input id="pfNew" type="password" autocomplete="new-password" placeholder="Leave blank to keep"/></div>
        <div class="field"><label for="pfNew2">Confirm new password</label><input id="pfNew2" type="password" autocomplete="new-password" placeholder="Leave blank to keep"/></div>
        <div class="field full"><label for="pfCur">Current password (required to save)</label><input id="pfCur" type="password" autocomplete="current-password" required/></div>
        <div class="full"><button class="gold-btn" type="submit">Save</button></div>
      </form>
    </section>
    <section><div class="section-head"><div><h2 class="section-title">Purchase History</h2><div class="subtle">Newest first</div></div></div>
      <div class="history-list">${history}</div></section>
  </div>`);
}
async function saveProfile(e) {
  e.preventDefault();
  const p = state.profile, body = { current_password: val('#pfCur') };
  if (val('#pfUser').trim() !== p.username) body.username = val('#pfUser').trim();
  if (val('#pfEmail').trim().toLowerCase() !== p.email) body.email = val('#pfEmail').trim();
  if (val('#pfNew')) {
    if (val('#pfNew') !== val('#pfNew2')) { toast('New passwords do not match.'); return; }
    body.new_password = val('#pfNew');
  }
  if (Object.keys(body).length === 1) { toast('Nothing to change.'); return; }
  try {
    const r = await api('PATCH', '/profile', body);
    if (body.username) state.user.username = body.username;
    await render(); toast(r.message);
  } catch (err) { toast(err.message); }
}

// ---------- admin ----------
async function adminPage() {
  const isDev = state.user.role === 'developer';
  if (!isDev && ['database', 'packages'].includes(state.adminTab)) state.adminTab = 'orders';
  const tab = (id, label, dev) => `<button class="method-btn ${state.adminTab === id ? 'active' : ''} ${dev ? 'dev-tab' : ''}" onclick="setAdminTab('${id}')">${label}</button>`;
  const tabs = `<div class="method-switch admin-tabs" style="margin-bottom:16px">
    ${tab('orders', 'Orders')}${tab('stats', 'Statistics')}
    ${isDev ? tab('database', 'Database', true) + tab('packages', 'Packages', true) : ''}</div>`;
  const pages = { orders: adminOrders, stats: adminStats, database: devDatabase, packages: devPackages };
  const body = await (pages[state.adminTab] || adminOrders)();
  const title = isDev ? 'Admin &amp; Developer' : 'Admin';
  return shell(`<div class="section-head"><div><h2 class="section-title">${title}</h2><div class="subtle">Signed in as ${esc(state.user.username)} (${esc(state.user.role)}). Customer emails and passwords are not shown here.${isDev ? ' Database and Packages are developer-only.' : ''}</div></div></div>${tabs}${body}`);
}
function setAdminTab(t) { state.adminTab = t; render(); }
function setAdminFilter(f) { state.adminFilter = f; render(); }

async function adminOrders() {
  const q = state.adminFilter === 'All' ? '' : '?item_status=' + encodeURIComponent(state.adminFilter);
  const rows = await api('GET', '/admin/orders' + q);
  const filters = ['Processing', 'InCart', 'Completed', 'Failed', 'All'];
  const filterBar = `<div class="admin-filters"><span class="subtle">Show items:</span>${filters.map(f =>
    `<button class="nav-btn small-btn ${state.adminFilter === f ? 'active-filter' : ''}" onclick="setAdminFilter('${f}')">${f === 'InCart' ? 'Awaiting payment' : f}</button>`).join('')}</div>`;
  if (!rows.length) return filterBar + `<div class="panel empty">No items here.</div>`;

  const tr = rows.map(r => {
    const id = Number(r.cart_item_id), pid = Number(r.payment_id);
    const acct = r.method === 'UID'
      ? `UID <b>${esc(r.uid)}</b>${r.server ? '<br><span class="subtle">' + esc(r.server) + '</span>' : ''}`
      : `ID-PASS <b>${esc(r.game_login)}</b>${r.ingame_name ? '<br><span class="subtle">' + esc(r.ingame_name) + '</span>' : ''}
         ${r.item_status === 'Processing'
           ? (state.revealed[id] !== undefined
               ? `<br><code class="secret">${esc(state.revealed[id])}</code> <button class="text-btn" onclick="hidePassword(${id})">Hide</button>`
               : `<br><button class="text-btn" onclick="revealPassword(${id})">Show password</button>`)
           : ''}`;
    const actions = [];
    if (r.item_status === 'Processing') {
      actions.push(`<button class="gold-btn small-btn" onclick="setItemStatus(${id},'Completed')">Complete</button>`,
                   `<button class="ghost-btn small-btn" onclick="setItemStatus(${id},'Failed')">Fail</button>`);
    }
    if (r.payment_status === 'Pending') {
      actions.push(`<button class="gold-btn small-btn" onclick="setPaymentStatus(${pid},'Paid')">Mark paid</button>`,
                   `<button class="ghost-btn small-btn" onclick="setPaymentStatus(${pid},'Failed')">Mark failed</button>`);
    }
    return `<tr>
      <td><b>${esc(r.ref_num)}</b><br><span class="subtle">${fmtDateTime(r.ordered_at)}</span></td>
      <td>${esc(r.username)}</td>
      <td>${esc(r.game)}<br><span class="subtle">${esc(r.package)} × ${Number(r.quantity)} · ${money(r.unit_price * r.quantity)}</span></td>
      <td>${acct}</td>
      <td><span class="status ${statusClass(r.payment_status)}">${esc(r.payment_status)}</span></td>
      <td><span class="status ${statusClass(r.item_status)}">${esc(statusLabel(r.item_status))}</span></td>
      <td><div class="row-actions">${actions.join('') || '<span class="subtle">—</span>'}</div></td></tr>`;
  }).join('');
  return filterBar + `<div class="admin-table-wrap"><table class="admin-table">
    <thead><tr><th>Order</th><th>Customer</th><th>Item</th><th>Top-up account</th><th>Payment</th><th>Item status</th><th>Actions</th></tr></thead>
    <tbody>${tr}</tbody></table></div>`;
}
async function revealPassword(id) {
  try { state.revealed[id] = (await api('GET', `/admin/items/${id}/credentials`)).game_password; render(); }
  catch (err) { toast(err.message); }
}
function hidePassword(id) { delete state.revealed[id]; render(); }
async function setItemStatus(id, status) {
  try { await api('PATCH', `/admin/items/${id}`, { status }); delete state.revealed[id]; await render(); toast(`Item marked ${status}`); }
  catch (err) { toast(err.message); }
}
async function setPaymentStatus(id, status) {
  try { await api('PATCH', `/admin/payments/${id}`, { status }); await render(); toast(`Payment marked ${status}`); }
  catch (err) { toast(err.message); }
}
async function adminStats() {
  const { sales, customers } = await api('GET', '/admin/stats');
  const sum = k => sales.reduce((s, r) => s + Number(r[k]), 0);
  const cards = `<div class="stat-cards">
    <div class="total-box"><div class="total-label">Revenue</div><div class="total-value">${money(sum('revenue'))}</div></div>
    <div class="total-box"><div class="total-label">Discount given</div><div class="total-value">${money(sum('discount_given'))}</div></div>
    <div class="total-box"><div class="total-label">Packages sold</div><div class="total-value">${sum('packages_sold').toLocaleString()}</div></div></div>`;
  const salesTable = `<h3>Sales by game</h3><div class="admin-table-wrap"><table class="admin-table narrow">
    <thead><tr><th>Game</th><th>Paid orders</th><th>Packages sold</th><th>Revenue</th><th>Discount given</th></tr></thead>
    <tbody>${sales.map(s => `<tr><td>${esc(s.game)}</td><td>${Number(s.paid_orders)}</td><td>${Number(s.packages_sold)}</td><td>${money(s.revenue)}</td><td>${money(s.discount_given)}</td></tr>`).join('')}</tbody></table></div>`;
  const custTable = `<h3>Customers</h3><div class="admin-table-wrap"><table class="admin-table narrow">
    <thead><tr><th>Username</th><th>Role</th><th>Registered</th><th>Orders paid</th><th>Total saved</th></tr></thead>
    <tbody>${customers.map(c => `<tr><td>${esc(c.username)}</td><td>${esc(c.role)}</td><td>${fmtDate(c.register_date)}</td><td>${Number(c.total_transactions)}</td><td>${money(c.total_saving)}</td></tr>`).join('')}</tbody></table></div>`;
  return cards + salesTable + custTable;
}

// ---------- developer (role 'developer' only) ----------
async function devDatabase() {
  const d = await api('GET', '/dev/overview');
  const total = d.tables.reduce((s, t) => s + Number(t.rows || 0), 0);
  const list = (rows, cols) => rows.length
    ? `<tbody>${rows.map(r => `<tr>${cols.map(c => `<td>${c(r)}</td>`).join('')}</tr>`).join('')}</tbody>`
    : `<tbody><tr><td colspan="${cols.length}" class="subtle">None found</td></tr></tbody>`;
  return `<div class="stat-cards">
      <div class="total-box"><div class="total-label">Database</div><div class="total-value" style="font-size:18px">${esc(d.db)}</div></div>
      <div class="total-box"><div class="total-label">Connected as (MySQL account)</div><div class="total-value" style="font-size:18px">${esc(d.mysql_user)}</div></div>
      <div class="total-box"><div class="total-label">MySQL version</div><div class="total-value" style="font-size:18px">${esc(d.version)}</div></div></div>
    <div class="admin-filters"><span class="subtle">Live from information_schema · ${d.tables.length} tables, ${total.toLocaleString()} rows</span>
      <button class="nav-btn small-btn" onclick="render()">Refresh</button></div>
    <div class="dev-grid">
      <div><h3>Tables</h3><div class="admin-table-wrap"><table class="admin-table narrow">
        <thead><tr><th>Table</th><th>Rows</th></tr></thead>
        ${list(d.tables, [t => `<code>${esc(t.name)}</code>`, t => Number(t.rows).toLocaleString()])}</table></div></div>
      <div>
        <h3>Triggers</h3><div class="admin-table-wrap"><table class="admin-table narrow">
          <thead><tr><th>Trigger</th><th>Runs</th></tr></thead>
          ${list(d.triggers, [t => `<code>${esc(t.name)}</code>`, t => `${esc(t.timing)} ${esc(t.event)} ON <code>${esc(t.on_table)}</code>`])}</table></div>
        <h3>Stored procedures</h3><div class="admin-table-wrap"><table class="admin-table narrow">
          <thead><tr><th>Name</th><th>Type</th></tr></thead>
          ${list(d.routines, [r => `<code>${esc(r.name)}</code>`, r => esc(r.type)])}</table></div>
        <h3>Views</h3><div class="admin-table-wrap"><table class="admin-table narrow">
          <thead><tr><th>View</th></tr></thead>
          ${list(d.views, [v => `<code>${esc(v.name)}</code>`])}</table></div>
      </div></div>`;
}

async function devPackages() {
  const games = state.devGames || (state.devGames = await api('GET', '/games'));
  if (!state.devGameId) state.devGameId = games[0].game_id;
  const rows = await api('GET', '/dev/packages?game_id=' + Number(state.devGameId));
  const num = v => (v == null ? '' : Number(v));
  const tr = rows.map(p => {
    const id = Number(p.package_id);
    return `<tr class="${p.is_active ? '' : 'row-hidden'}">
      <td><b>${esc(p.name)}</b><br><span class="subtle">#${id} · ${Number(p.currency_amount).toLocaleString()} ${esc(p.currency_name)}</span></td>
      <td><input class="price-input" id="full-${id}" type="number" min="1" step="1" value="${num(p.full_price)}"></td>
      <td><input class="price-input" id="uid-${id}" type="number" min="1" step="1" value="${num(p.price_uid)}" placeholder="off"></td>
      <td><input class="price-input" id="pass-${id}" type="number" min="1" step="1" value="${num(p.price_game_pass)}" placeholder="off"></td>
      <td><label class="toggle"><input type="checkbox" id="active-${id}" ${p.is_active ? 'checked' : ''}> On sale</label></td>
      <td><button class="gold-btn small-btn" onclick="savePackage(${id}, this)">Save</button></td></tr>`;
  }).join('');
  return `<div class="admin-filters"><label class="subtle" for="devGame">Game:</label>
      <select id="devGame" class="dev-select" onchange="state.devGameId = Number(this.value); render()">
        ${games.map(g => `<option value="${Number(g.game_id)}" ${g.game_id === state.devGameId ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}
      </select></div>
    <div class="demo-note" style="margin:0 0 14px">Prices in ฿. Leave a method price empty to stop selling by that method. Items already in carts keep the price they were added at. The database still enforces its CHECK rules (discount ≤ full price).</div>
    <div class="admin-table-wrap"><table class="admin-table">
      <thead><tr><th>Package</th><th>Full price</th><th>UID price</th><th>ID-PASS price</th><th>Status</th><th></th></tr></thead>
      <tbody>${tr}</tbody></table></div>`;
}
async function savePackage(id, btn) {
  const v = sel => { const x = document.getElementById(sel).value.trim(); return x === '' ? null : Number(x); };
  const body = {
    full_price: v('full-' + id), price_uid: v('uid-' + id), price_game_pass: v('pass-' + id),
    is_active: document.getElementById('active-' + id).checked
  };
  if (body.full_price == null) { toast('Full price is required.'); return; }
  btn.disabled = true;
  try { await api('PATCH', '/dev/packages/' + id, body); await render(); toast('Package saved'); }
  catch (err) { toast(err.message); btn.disabled = false; }
}

// ---------- start ----------
(async function init() {
  try { state.user = (await api('GET', '/auth/me')).user; } catch { state.user = null; }
  await refreshCartCount();
  readHash();
  await render();
})();
