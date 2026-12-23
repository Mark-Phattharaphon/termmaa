// AES-256-GCM for players' in-game passwords (game_id_pass.password_enc).
// Unlike the website password (bcrypt, one-way), staff need the original
// game password to perform an ID/PASS top-up, so it must be reversible —
// but only with the key in .env, which never goes in the database.
// Stored format: base64(iv) : base64(authTag) : base64(ciphertext)
const crypto = require('crypto');

function getKey() {
  const hex = process.env.GAME_PASS_KEY || '';
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error('GAME_PASS_KEY must be 64 hex characters (run: npm run genkey)');
  }
  return Buffer.from(hex, 'hex');
}

function encrypt(plain) {
  const iv = crypto.randomBytes(12);                       // new random IV every time
  const cipher = crypto.createCipheriv('aes-256-gcm', getKey(), iv);
  const ct = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();                         // detects tampering
  return [iv, tag, ct].map(b => b.toString('base64')).join(':');
}

function decrypt(stored) {
  const [iv, tag, ct] = String(stored).split(':').map(s => Buffer.from(s, 'base64'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', getKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
}

module.exports = { encrypt, decrypt, getKey };
