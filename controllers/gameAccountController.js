// A player's saved game accounts: UIDs and ID/PASS logins.  User flow step 7.
const { appPool: pool } = require('../config/db');
const { encrypt } = require('../utils/gameCrypto');

function gameIdFrom(req) {
  const id = Number(req.params.id);
  return Number.isInteger(id) && id > 0 ? id : null;
}

// GET /api/games/:id/accounts  -> this user's saved UIDs + logins for the game
// (the encrypted password is never selected — the app account can't read it)
exports.list = async (req, res) => {
  const gameId = gameIdFrom(req);
  if (!gameId) return res.status(404).json({ error: 'Game not found.' });

  const [uids] = await pool.execute(
    'SELECT id, uid, server FROM user_uids WHERE user_id = ? AND game_id = ? ORDER BY id',
    [req.session.userId, gameId]
  );
  const [logins] = await pool.execute(
    'SELECT id, username_email, ingame_name FROM game_id_pass WHERE user_id = ? AND game_id = ? ORDER BY id',
    [req.session.userId, gameId]
  );
  res.json({ uids, logins });
};

// POST /api/games/:id/uids  { uid, server }
// Returns the id to pass to POST /api/cart/items. Saving the same UID twice
// just returns the existing id.
exports.addUid = async (req, res) => {
  const gameId = gameIdFrom(req);
  const uid    = String(req.body.uid || '').trim();
  const server = String(req.body.server || '').trim() || null;

  if (!gameId) return res.status(404).json({ error: 'Game not found.' });

  // Each game names its ID differently and some need a server.
  const [games] = await pool.execute(
    'SELECT uid_label, server_options FROM games WHERE game_id = ?', [gameId]
  );
  if (!games.length) return res.status(404).json({ error: 'Game not found.' });
  const { uid_label: label, server_options } = games[0];

  if (!uid || uid.length > 100) return res.status(400).json({ error: `Please enter your ${label} (max 100 characters).` });
  if (label.startsWith('Riot ID') && !/^[^#]{3,16}#[A-Za-z0-9]{3,5}$/.test(uid)) {
    return res.status(400).json({ error: 'Riot ID must look like Name#TAG (for example Player#TH1).' });
  }
  if (server_options) {
    if (!server_options.split(',').includes(server)) {
      return res.status(400).json({ error: 'Please choose your server.' });
    }
  } else if (server && server.length > 50) {
    return res.status(400).json({ error: 'Server / Zone is too long (max 50 characters).' });
  }

  try {
    const [r] = await pool.execute(
      'INSERT INTO user_uids (user_id, game_id, uid, server) VALUES (?, ?, ?, ?)',
      [req.session.userId, gameId, uid, server]
    );
    res.status(201).json({ id: r.insertId });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      const [rows] = await pool.execute(
        'SELECT id FROM user_uids WHERE user_id = ? AND game_id = ? AND uid = ?',
        [req.session.userId, gameId, uid]
      );
      return res.json({ id: rows[0].id, already_saved: true });
    }
    if (err.code === 'ER_NO_REFERENCED_ROW_2') return res.status(404).json({ error: 'Game not found.' });
    throw err;
  }
};

// POST /api/games/:id/idpass  { login, password, ingame_name }
// The game password is AES-encrypted here, before it reaches MySQL.
exports.addIdPass = async (req, res) => {
  const gameId     = gameIdFrom(req);
  const login      = String(req.body.login || '').trim();
  const password   = String(req.body.password || '');
  const ingameName = String(req.body.ingame_name || '').trim() || null;

  if (!gameId) return res.status(404).json({ error: 'Game not found.' });
  if (!login || login.length > 100)      return res.status(400).json({ error: 'Please enter your game ID / email (max 100 characters).' });
  if (!password || password.length > 200) return res.status(400).json({ error: 'Please enter your game password.' });
  if (ingameName && ingameName.length > 100) return res.status(400).json({ error: 'In-game name is too long.' });

  try {
    const [r] = await pool.execute(
      `INSERT INTO game_id_pass (user_id, game_id, username_email, password_enc, ingame_name)
       VALUES (?, ?, ?, ?, ?)`,
      [req.session.userId, gameId, login, encrypt(password), ingameName]
    );
    res.status(201).json({ id: r.insertId });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      // Already saved: reuse it. The stored password is NOT replaced.
      const [rows] = await pool.execute(
        'SELECT id FROM game_id_pass WHERE user_id = ? AND game_id = ? AND username_email = ?',
        [req.session.userId, gameId, login]
      );
      return res.json({ id: rows[0].id, already_saved: true });
    }
    if (err.code === 'ER_NO_REFERENCED_ROW_2') return res.status(404).json({ error: 'Game not found.' });
    throw err;
  }
};
