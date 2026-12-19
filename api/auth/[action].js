const crypto = require('node:crypto');
const {query, ready} = require('../../server/db.cjs');
const {bearer, hashToken, sessionUser} = require('../../server/session.cjs');

const publicUser = (row) => ({
  id: row.id,
  name: row.name,
  email: row.email,
  createdAt: Number(row.created_at),
});

const send = (res, status, body) => {
  res.status(status).setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
};

const fail = (status, message) => Object.assign(new Error(message), {status});
const hashPassword = (password, salt) => crypto.scryptSync(String(password), salt, 64).toString('hex');

module.exports = async function handler(req, res) {
  try {
    await ready();
    const action = String(req.query.action || '').toLowerCase();

    if (action === 'register' && req.method === 'POST') {
      const name = String(req.body?.name || '').trim();
      const email = String(req.body?.email || '').trim().toLowerCase();
      const password = String(req.body?.password || '');
      if (name.length < 2) throw fail(400, 'Nama lengkap minimal 2 karakter');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw fail(400, 'Format email tidak valid');
      if (password.length < 6) throw fail(400, 'Password minimal 6 karakter');

      const id = crypto.randomUUID();
      const salt = crypto.randomBytes(16).toString('hex');
      const createdAt = Date.now();
      let result;
      try {
        result = await query(
          'INSERT INTO studio_users (id, name, email, salt, password_hash, created_at) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, name, email, created_at',
          [id, name, email, salt, hashPassword(password, salt), createdAt],
        );
      } catch (error) {
        if (error.code === '23505') throw fail(409, 'Email ini sudah terdaftar');
        throw error;
      }
      const token = crypto.randomBytes(32).toString('hex');
      await query(
        "INSERT INTO studio_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, NOW() + INTERVAL '30 days')",
        [hashToken(token), id],
      );
      return send(res, 201, {user: publicUser(result.rows[0]), token});
    }

    if (action === 'login' && req.method === 'POST') {
      const email = String(req.body?.email || '').trim().toLowerCase();
      const password = String(req.body?.password || '');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !password) throw fail(400, 'Email dan password wajib diisi');
      const found = await query(
        'SELECT id, name, email, salt, password_hash, created_at FROM studio_users WHERE email = $1',
        [email],
      );
      const row = found.rows[0];
      if (!row) throw fail(401, 'Email atau password salah');
      const actual = Buffer.from(hashPassword(password, row.salt), 'hex');
      const expected = Buffer.from(row.password_hash, 'hex');
      if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
        throw fail(401, 'Email atau password salah');
      }
      const token = crypto.randomBytes(32).toString('hex');
      await query(
        "INSERT INTO studio_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, NOW() + INTERVAL '30 days')",
        [hashToken(token), row.id],
      );
      return send(res, 200, {user: publicUser(row), token});
    }

    if (action === 'me' && req.method === 'GET') {
      const row = await sessionUser(req);
      return send(res, 200, {user: row ? publicUser(row) : null});
    }

    if (action === 'logout' && req.method === 'POST') {
      const token = bearer(req);
      if (token) await query('DELETE FROM studio_sessions WHERE token_hash = $1', [hashToken(token)]);
      return send(res, 200, {ok: true});
    }

    return send(res, 405, {error: 'Metode atau endpoint tidak didukung'});
  } catch (error) {
    if (!error.status) console.error(error);
    const status = error.status || (error.message?.includes('belum tersambung') ? 503 : 500);
    return send(res, status, {error: status === 500 ? 'Gagal mengakses database akun' : error.message});
  }
};
