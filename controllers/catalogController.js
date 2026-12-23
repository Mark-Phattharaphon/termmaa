// Games and packages (public, read-only).  User flow steps 3–5.
const { appPool: pool } = require('../config/db');

// GET /api/games?search=val
// Matches the start of the name (uses the uq_games_name index) or any of the
// game's search tags, so "lol", "hsr" or "ff" also work.
exports.listGames = async (req, res) => {
  const search = String(req.query.search || '').trim().slice(0, 100);
  if (!search) {
    const [rows] = await pool.execute(
      'SELECT game_id, name, genre, cover, uid_label, server_options FROM games ORDER BY game_id'
    );
    return res.json(rows);
  }
  const escaped = search.replace(/[\\%_]/g, ch => '\\' + ch);   // treat % and _ literally
  const [rows] = await pool.execute(
    `SELECT game_id, name, genre, cover, uid_label, server_options FROM games
      WHERE name LIKE CONCAT(?, '%') OR search_tags LIKE CONCAT('%', ?, '%')
      ORDER BY game_id`,
    [escaped, escaped]
  );
  res.json(rows);
};

// GET /api/games/:id  -> game + its packages that are on sale
exports.getGame = async (req, res) => {
  const gameId = Number(req.params.id);
  if (!Number.isInteger(gameId)) return res.status(404).json({ error: 'Game not found.' });

  const [games] = await pool.execute(
    'SELECT game_id, name, genre, cover, uid_label, server_options FROM games WHERE game_id = ?', [gameId]
  );
  if (!games.length) return res.status(404).json({ error: 'Game not found.' });

  const [packages] = await pool.execute(
    `SELECT package_id, name, currency_amount, currency_name, image, details,
            full_price, price_uid, price_game_pass
       FROM packages
      WHERE game_id = ? AND is_active = TRUE
      ORDER BY COALESCE(price_uid, price_game_pass), package_id`,
    [gameId]
  );
  const g = games[0];
  res.json({ ...g, server_options: g.server_options ? g.server_options.split(',') : null, packages });
};
