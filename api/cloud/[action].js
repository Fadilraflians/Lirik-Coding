// Proyek (JSON → Neon) dan file audio/MP4 (→ Vercel Blob privat) milik tiap akun.
const {Readable} = require('node:stream');
const {pipeline} = require('node:stream/promises');
const blob = require('@vercel/blob');
const {handleUploadPresigned} = require('@vercel/blob/client');
const {query, ready} = require('../../server/db.cjs');
const {sessionUser} = require('../../server/session.cjs');

const MB = 1024 * 1024;
const USER_QUOTA = 600 * MB; // paket Hobby: total 1 GB untuk semua akun
const KINDS = {
  source: {max: 60 * MB, types: ['audio/*', 'video/*', 'application/octet-stream']},
  clip: {max: 60 * MB, types: ['audio/*']},
  video: {max: 300 * MB, types: ['video/mp4']},
};

const send = (res, status, body) => {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
};
const fail = (status, message) => Object.assign(new Error(message), {status});
const projectId = (v) => {
  const id = String(v || '');
  if (!/^[a-z0-9][\w-]{0,119}$/i.test(id)) throw fail(400, 'ID proyek tidak valid');
  return id;
};
const kindOf = (v) => {
  if (!Object.hasOwn(KINDS, String(v))) throw fail(400, 'Jenis file tidak valid');
  return String(v);
};
const usedBytes = async (userId, id, kind) => {
  const r = await query(
    'SELECT COALESCE(SUM(size), 0) AS total FROM studio_files WHERE user_id = $1 AND NOT (project_id = $2 AND kind = $3)',
    [userId, id, kind],
  );
  return Number(r.rows[0].total);
};
const fileRow = async (userId, id, kind) => {
  const r = await query('SELECT pathname, name FROM studio_files WHERE user_id = $1 AND project_id = $2 AND kind = $3', [userId, id, kind]);
  if (!r.rows[0]) throw fail(404, 'File belum tersimpan di cloud');
  return r.rows[0];
};
// Gagal menghapus blob lama tidak boleh menggagalkan permintaan; cukup dicatat.
const dropBlobs = (paths) => (paths.length ? blob.del(paths).catch((e) => console.error('Gagal menghapus blob', e)) : null);

const actions = {
  'GET projects': async ({user}) => {
    const [rows, files] = await Promise.all([
      query(
        "SELECT id, data->'project' AS project, data->'timing' AS timing, deleted, updated_at FROM studio_projects WHERE user_id = $1",
        [user.id],
      ),
      query('SELECT project_id, kind, name, size, created_at FROM studio_files WHERE user_id = $1', [user.id]),
    ]);
    return {
      projects: rows.rows.map((r) => ({
        id: r.id,
        project: r.project,
        timing: r.timing,
        deleted: r.deleted,
        updatedAt: Number(r.updated_at),
      })),
      files: files.rows.map((f) => ({projectId: f.project_id, kind: f.kind, name: f.name, size: Number(f.size), at: Number(f.created_at)})),
    };
  },

  'GET project': async ({user, req}) => {
    const id = projectId(req.query.id);
    const r = await query('SELECT data, updated_at FROM studio_projects WHERE user_id = $1 AND id = $2 AND NOT deleted', [user.id, id]);
    if (!r.rows[0]) return {record: null};
    const files = await query('SELECT kind FROM studio_files WHERE user_id = $1 AND project_id = $2', [user.id, id]);
    return {record: r.rows[0].data, updatedAt: Number(r.rows[0].updated_at), kinds: files.rows.map((f) => f.kind)};
  },

  'PUT project': async ({user, req}) => {
    const id = projectId(req.query.id);
    const {project, timing = null, energy = null, vocal = null} = req.body || {};
    const updatedAt = Number(project?.updatedAt);
    if (project?.id !== id || !Number.isSafeInteger(updatedAt)) throw fail(400, 'Data proyek tidak valid');
    // Perangkat dengan salinan lebih lama tidak boleh menimpa versi yang lebih baru.
    const r = await query(
      `INSERT INTO studio_projects (user_id, id, data, updated_at, deleted) VALUES ($1, $2, $3, $4, FALSE)
       ON CONFLICT (user_id, id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at, deleted = FALSE
       WHERE studio_projects.updated_at <= EXCLUDED.updated_at
       RETURNING id`,
      [user.id, id, JSON.stringify({project, timing, energy, vocal}), updatedAt],
    );
    return {saved: r.rows.length > 0};
  },

  'DELETE project': async ({user, req}) => {
    const id = projectId(req.query.id);
    // Baris disimpan sebagai penanda agar perangkat lain ikut menghapus salinannya.
    await query("UPDATE studio_projects SET deleted = TRUE, data = '{}', updated_at = $3 WHERE user_id = $1 AND id = $2", [user.id, id, Date.now()]);
    const gone = await query('DELETE FROM studio_files WHERE user_id = $1 AND project_id = $2 RETURNING pathname', [user.id, id]);
    await dropBlobs(gone.rows.map((f) => f.pathname));
    return {ok: true};
  },

  // Izin unggah langsung browser → Blob (fungsi Vercel dibatasi 4,5 MB per permintaan).
  'POST upload': async ({user, req}) => {
    if (req.body?.type !== 'blob.generate-presigned-url') throw fail(400, 'Permintaan unggah tidak valid');
    return handleUploadPresigned({
      body: req.body,
      request: req,
      webhookPublicKey: 'unused', // callback tidak dipakai; klien memanggil "commit" setelah unggah
      getSignedToken: async (pathname, clientPayload) => {
        const payload = JSON.parse(clientPayload || '{}');
        const id = projectId(payload.id);
        const kind = kindOf(payload.kind);
        if (!pathname.startsWith(`users/${user.id}/${id}/${kind}-`) || pathname.includes('..')) throw fail(403, 'Lokasi file tidak diizinkan');
        const left = USER_QUOTA - (await usedBytes(user.id, id, kind));
        if (left <= 0 || Number(payload.size) > left) throw fail(413, 'Kuota penyimpanan akun penuh (600 MB). Hapus proyek atau MP4 lama dulu.');
        const limits = {
          allowedContentTypes: KINDS[kind].types,
          maximumSizeInBytes: Math.min(KINDS[kind].max, left),
          validUntil: Date.now() + 60 * 60 * 1000,
        };
        return {token: await blob.issueSignedToken({pathname, operations: ['put'], ...limits}), urlOptions: limits};
      },
    });
  },

  'POST commit': async ({user, req}) => {
    const id = projectId(req.body?.id);
    const kind = kindOf(req.body?.kind);
    const pathname = String(req.body?.pathname || '');
    if (!pathname.startsWith(`users/${user.id}/${id}/${kind}-`)) throw fail(403, 'Lokasi file tidak diizinkan');
    const info = await blob.head(pathname);
    const name = String(req.body?.name || `${id}.${kind === 'video' ? 'mp4' : 'audio'}`).slice(0, 200);
    const old = await query('SELECT pathname FROM studio_files WHERE user_id = $1 AND project_id = $2 AND kind = $3', [user.id, id, kind]);
    const at = Date.now();
    await query(
      `INSERT INTO studio_files (user_id, project_id, kind, pathname, name, size, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (user_id, project_id, kind) DO UPDATE
       SET pathname = EXCLUDED.pathname, name = EXCLUDED.name, size = EXCLUDED.size, created_at = EXCLUDED.created_at`,
      [user.id, id, kind, pathname, name, info.size, at],
    );
    await dropBlobs(old.rows.map((f) => f.pathname).filter((p) => p !== pathname));
    return {name, size: info.size, at};
  },

  'GET audio': async ({user, req, res}) => {
    const kind = kindOf(req.query.kind);
    if (kind === 'video') throw fail(400, 'Jenis file tidak valid');
    const row = await fileRow(user.id, projectId(req.query.id), kind);
    const found = await blob.get(row.pathname, {access: 'private'});
    if (!found?.stream) throw fail(404, 'File audio tidak ditemukan di Blob');
    res.statusCode = 200;
    res.setHeader('Content-Type', found.blob.contentType || 'application/octet-stream');
    res.setHeader('Cache-Control', 'private, no-store');
    await pipeline(Readable.fromWeb(found.stream), res);
  },

  // Tautan unduh MP4 yang hanya berlaku 10 menit.
  'GET video': async ({user, req}) => {
    const {pathname, name} = await fileRow(user.id, projectId(req.query.id), 'video');
    const validUntil = Date.now() + 10 * 60 * 1000;
    const token = await blob.issueSignedToken({pathname, operations: ['get'], validUntil});
    const {presignedUrl} = await blob.presignUrl(token, {operation: 'get', pathname, access: 'private', validUntil});
    const url = new URL(presignedUrl);
    url.searchParams.set('download', '1');
    return {url: url.href, name};
  },
};

module.exports = async function handler(req, res) {
  try {
    const run = actions[`${req.method} ${req.query.action}`];
    if (!run) throw fail(405, 'Metode atau endpoint tidak didukung');
    await ready();
    const user = await sessionUser(req);
    if (!user) throw fail(401, 'Sesi berakhir. Silakan masuk lagi.');
    const body = await run({user, req, res});
    if (body) send(res, 200, body);
  } catch (error) {
    if (!error.status) console.error(error);
    if (res.headersSent) return res.destroy(error);
    const status = error.status || (error.message?.includes('belum tersambung') ? 503 : 500);
    send(res, status, {error: status === 500 ? 'Gagal mengakses penyimpanan cloud. Pastikan Neon dan Blob tersambung ke proyek Vercel.' : error.message});
  }
};
