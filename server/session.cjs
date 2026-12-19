const crypto = require('node:crypto');
const {query} = require('./db.cjs');

const bearer = (req) => String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

// Baris user pemilik token sesi yang masih berlaku, atau null.
const sessionUser = async (req) => {
  const token = bearer(req);
  if (!token) return null;
  const found = await query(
    'SELECT u.id, u.name, u.email, u.created_at FROM studio_sessions s JOIN studio_users u ON u.id = s.user_id WHERE s.token_hash = $1 AND s.expires_at > NOW()',
    [hashToken(token)],
  );
  return found.rows[0] || null;
};

module.exports = {bearer, hashToken, sessionUser};
