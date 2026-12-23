// Access control. The user id ALWAYS comes from the server-side session,
// never from the request body, so a player can only reach their own rows.

function requireLogin(req, res, next) {
  if (!req.session.userId) {
    return res.status(401).json({ error: 'Please log in first.' });
  }
  next();
}

// requireRole('admin', 'developer')
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.session.userId) {
      return res.status(401).json({ error: 'Please log in first.' });
    }
    if (!roles.includes(req.session.role)) {
      return res.status(403).json({ error: 'You do not have access to this page.' });
    }
    next();
  };
}

// Express 4 does not catch errors thrown in async handlers; this does.
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

module.exports = { requireLogin, requireRole, wrap };
