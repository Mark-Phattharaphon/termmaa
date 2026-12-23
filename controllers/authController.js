// Register / login / logout / current user.  (Password hashing handout §6)
const bcrypt = require('bcryptjs');
const { appPool: pool } = require('../config/db');

const EMAIL_RE    = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_RE = /^[A-Za-z0-9_]{3,50}$/;

// Password policy: 8–72 characters (bcrypt ignores bytes after 72),
// at least one letter and one digit.
function passwordProblem(pw) {
  if (typeof pw !== 'string' || pw.length < 8)  return 'Password must be at least 8 characters.';
  if (Buffer.byteLength(pw, 'utf8') > 72)       return 'Password is too long (max 72 characters).';
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return 'Password needs at least one letter and one number.';
  return null;
}

// Used so a login for an unknown email takes as long as a wrong password
// (otherwise response time would reveal which emails are registered).
const DUMMY_HASH = bcrypt.hashSync('timing-equaliser-not-a-password', 10);

exports.passwordProblem = passwordProblem;
exports.EMAIL_RE = EMAIL_RE;
exports.USERNAME_RE = USERNAME_RE;

exports.register = async (req, res) => {
  const username = String(req.body.username || '').trim();
  const email    = String(req.body.email || '').trim().toLowerCase();
  const password = req.body.password;

  if (!USERNAME_RE.test(username)) {
    return res.status(400).json({ error: 'Username must be 3–50 letters, numbers or _.' });
  }
  if (!EMAIL_RE.test(email) || email.length > 100) {
    return res.status(400).json({ error: 'Please enter a valid email.' });
  }
  const pwErr = passwordProblem(password);
  if (pwErr) return res.status(400).json({ error: pwErr });

  try {
    const hash = await bcrypt.hash(password, 10);           // hash BEFORE the INSERT
    await pool.execute(
      'INSERT INTO users (username, email, password_hash) VALUES (?, ?, ?)',
      [username, email, hash]
    );
    res.status(201).json({ message: 'Account created. You can log in now.' });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      const field = err.message.includes('uq_users_email') ? 'Email' : 'Username';
      return res.status(409).json({ error: `${field} is already registered.` });
    }
    throw err;
  }
};

exports.login = async (req, res) => {
  const email    = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');

  const [rows] = await pool.execute(
    'SELECT user_id, username, password_hash, role FROM users WHERE email = ?',
    [email]
  );
  const user = rows[0];
  const ok = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);
  if (!user || !ok) {
    // same message for "no such email" and "wrong password"
    return res.status(401).json({ error: 'Invalid email or password.' });
  }

  // New session id on login (prevents session fixation)
  req.session.regenerate(err => {
    if (err) return res.status(500).json({ error: 'Something went wrong.' });
    req.session.userId   = user.user_id;
    req.session.role     = user.role;
    req.session.username = user.username;
    res.json({ user_id: user.user_id, username: user.username, role: user.role }); // never the hash
  });
};

exports.logout = (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('termmaa.sid');
    res.json({ message: 'Logged out.' });
  });
};

exports.me = (req, res) => {
  if (!req.session.userId) return res.json({ user: null });
  res.json({
    user: { user_id: req.session.userId, username: req.session.username, role: req.session.role }
  });
};
