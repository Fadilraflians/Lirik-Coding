import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import * as core from './studio/core.mjs';

// ---------------------------------------------------------------- helper HTTP
const readRaw = (req, limit = 300 * 1024 * 1024) =>
  new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(core.httpError(413, 'File terlalu besar (maks 300 MB)'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
const readJson = async (req) => {
  const b = await readRaw(req, 5 * 1024 * 1024);
  return b.length ? JSON.parse(b.toString('utf8')) : {};
};
const send = (res, code, obj) => {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(obj));
};

// ---------------------------------------------------------------- rute
const reqUser = (req) => core.getSessionUser(req.headers.authorization).user;
const routes = [
  ['GET', /^\/api\/env$/, () => core.checkEnv()],
  ['GET', /^\/api\/projects$/, (req) => core.listProjects(reqUser(req))],
  ['POST', /^\/api\/projects$/, async (req) => core.createProject(await readJson(req), reqUser(req))],
  ['GET', /^\/api\/projects\/([\w-]+)$/, (req, id) => core.getProject(id, reqUser(req))],
  ['PATCH', /^\/api\/projects\/([\w-]+)$/, async (req, id) => core.updateProject(id, await readJson(req))],
  ['DELETE', /^\/api\/projects\/([\w-]+)$/, (req, id) => core.trashProject(id)],
  ['POST', /^\/api\/projects\/([\w-]+)\/duplicate$/, (req, id) => core.duplicateProject(id, reqUser(req))],
  [
    'PUT',
    /^\/api\/projects\/([\w-]+)\/audio$/,
    async (req, id) => core.setSource(id, { buffer: await readRaw(req), name: decodeURIComponent(req.headers['x-filename'] || 'audio.mp3') }),
  ],
  [
    'POST',
    /^\/api\/projects\/([\w-]+)\/analyze$/,
    async (req, id) => {
      const b = await readJson(req);
      core.startAnalysis(id, b); // berjalan di latar; status lewat /job
      return core.jobState(id);
    },
  ],
  ['GET', /^\/api\/projects\/([\w-]+)\/job$/, (req, id) => core.jobState(id) || { state: 'idle' }],
  ['POST', /^\/api\/projects\/([\w-]+)\/job\/cancel$/, (req, id) => core.cancelJob(id)],
  ['GET', /^\/api\/projects\/([\w-]+)\/timing$/, (req, id) => core.getTiming(id)],
  ['POST', /^\/api\/projects\/([\w-]+)\/timing$/, async (req, id) => core.saveTiming(id, (await readJson(req)).timing)],
  ['POST', /^\/api\/projects\/([\w-]+)\/still$/, async (req, id) => core.renderStill(id, (await readJson(req)).frame)],
  ['GET', /^\/api\/renders$/, () => core.renders.filter((r) => !r.cloud)],
  [
    'POST',
    /^\/api\/renders$/,
    async (req) => {
      const b = await readJson(req);
      return core.queueRender(b.id, b);
    },
  ],
  ['POST', /^\/api\/renders\/clear$/, () => core.clearRenders()],
  ['POST', /^\/api\/renders\/(\w+)\/cancel$/, (req, rid) => core.cancelRender(rid)],
  ['POST', /^\/api\/open$/, async (req) => core.openPath((await readJson(req)).file)],
  // ambil audio dari link (YouTube/TikTok/…) → MP3
  ['POST', /^\/api\/fetch$/, async (req) => core.fetchState(core.startFetch((await readJson(req)).url).token)],
  ['GET', /^\/api\/fetch\/(\w+)$/, (req, t) => core.fetchState(t)],
  ['POST', /^\/api\/fetch\/(\w+)\/cancel$/, (req, t) => core.cancelFetch(t)],
  // penyelarasan lirik (Whisper) untuk proyek di situs Vercel
  ['POST', /^\/api\/align$/, async (req) => core.createAlign(await readJson(req))],
  ['PUT', /^\/api\/align\/(\w+)\/audio$/, async (req, t) => core.runAlign(t, await readRaw(req))],
  ['GET', /^\/api\/align\/(\w+)$/, (req, t) => core.alignState(t)],
  ['POST', /^\/api\/align\/(\w+)\/cancel$/, (req, t) => core.cancelAlign(t)],
  // render MP4 untuk proyek di situs Vercel
  ['POST', /^\/api\/cloud-render$/, async (req) => core.createCloudRender(await readJson(req))],
  ['PUT', /^\/api\/cloud-render\/(\w+)\/audio$/, async (req, t) => core.runCloudRender(t, await readRaw(req))],
  ['GET', /^\/api\/cloud-render\/(\w+)$/, (req, t) => core.cloudRenderState(t)],
  ['POST', /^\/api\/cloud-render\/(\w+)\/cancel$/, (req, t) => core.cancelRender(t)],
  // analisis gaya & palet warna dari link video TikTok atau upload contoh
  ['POST', /^\/api\/style-analyze$/, async (req) => core.styleAnalysisState(core.startStyleAnalysis((await readJson(req)).url).token)],
  [
    'PUT',
    /^\/api\/style-analyze\/upload$/,
    async (req) =>
      core.styleAnalysisState(
        core.startStyleUpload(await readRaw(req), decodeURIComponent(req.headers['x-filename'] || 'sample.mp4')).token,
      ),
  ],
  ['GET', /^\/api\/style-analyze\/(\w+)$/, (req, t) => core.styleAnalysisState(t)],
  ['POST', /^\/api\/style-analyze\/(\w+)\/cancel$/, (req, t) => core.cancelStyleAnalysis(t)],
  // autentikasi akun (register / login / sesi)
  ['POST', /^\/api\/auth\/register$/, async (req) => core.registerUser(await readJson(req))],
  ['POST', /^\/api\/auth\/login$/, async (req) => core.loginUser(await readJson(req))],
  ['GET', /^\/api\/auth\/me$/, (req) => core.getSessionUser(req.headers.authorization)],
  ['POST', /^\/api\/auth\/logout$/, (req) => core.logoutUser(req.headers.authorization)],
];

// ---------------------------------------------------------------- file proyek
// Vite hanya mengenal file public/ yang ada saat server dinyalakan, jadi file proyek
// (yang dibuat belakangan oleh analisis) dilayani sendiri di sini — termasuk Range untuk audio.
const MIME = { '.json': 'application/json', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.png': 'image/png', '.jpg': 'image/jpeg' };
const serveProjectFile = (req, res) => {
  const rel = decodeURIComponent(req.url.split('?')[0].replace(/^\/projects\//, ''));
  const file = path.join(core.PUB_DIR, rel);
  if (!file.startsWith(core.PUB_DIR + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.statusCode = 404;
    return res.end('Not found');
  }
  const size = fs.statSync(file).size;
  res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Accept-Ranges', 'bytes');
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
  if (m) {
    const start = m[1] ? +m[1] : Math.max(0, size - +m[2]);
    const end = m[1] && m[2] ? Math.min(+m[2], size - 1) : size - 1;
    if (start >= size) {
      res.statusCode = 416;
      res.setHeader('Content-Range', `bytes */${size}`);
      return res.end();
    }
    res.statusCode = 206;
    res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
    res.setHeader('Content-Length', end - start + 1);
    if (req.method === 'HEAD') return res.end();
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.setHeader('Content-Length', size);
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
};

// Situs publik boleh memakai studio ini hanya untuk mengambil audio, menyelaraskan lirik & merender MP4.
const SITE = 'https://lirik-coding-one.vercel.app';
const allowSite = (req, res) => {
  if (req.headers.origin !== SITE || !/^\/api\/(fetch|align|cloud-render)(\/|$)/.test(req.url)) return false;
  res.setHeader('Access-Control-Allow-Origin', SITE);
  res.setHeader('Vary', 'Origin');
  if (req.method !== 'OPTIONS') return false;
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
  res.statusCode = 204;
  res.end();
  return true;
};

const studioApi = () => ({
  name: 'lyric-studio-api',
  configureServer(server) {
    core.writeIndex();
    setTimeout(() => core.warmMissingRenders(), 1500);
    server.middlewares.use((req, res, next) => (req.url.startsWith('/projects/') ? serveProjectFile(req, res) : next()));
    server.middlewares.use(async (req, res, next) => {
      if (!req.url.startsWith('/api/')) return next();
      if (allowSite(req, res)) return;
      const url = req.url.split('?')[0];
      const dl = url.match(/^\/api\/fetch\/(\w+)\/file$/);
      if (dl && req.method === 'GET') {
        try {
          const file = core.fetchFile(dl[1]);
          res.setHeader('Content-Type', 'audio/mpeg');
          res.setHeader('Content-Length', fs.statSync(file).size);
          res.setHeader('Cache-Control', 'no-store');
          return fs.createReadStream(file).pipe(res);
        } catch (e) {
          return send(res, e.code || 500, { error: String(e.message || e) });
        }
      }
      const clip = url.match(/^\/api\/(align|cloud-render)\/(\w+)\/(?:clip|file)$/);
      if (clip && req.method === 'GET') {
        try {
          const isClip = clip[1] === 'align';
          const body = isClip ? core.takeAlignClip(clip[2]) : core.takeCloudRender(clip[2]);
          res.setHeader('Content-Type', isClip ? 'audio/mpeg' : 'video/mp4');
          res.setHeader('Cache-Control', 'no-store');
          return res.end(body);
        } catch (e) {
          return send(res, e.code || 500, { error: String(e.message || e) });
        }
      }
      const outDl = url.match(/^\/api\/out\/(.+)$/);
      if (outDl && req.method === 'GET') {
        const fname = path.basename(decodeURIComponent(outDl[1]));
        const file = path.join(core.OUT_DIR, fname);
        if (!file.startsWith(core.OUT_DIR + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
          return send(res, 404, { error: 'File video belum tersedia' });
        }
        res.setHeader('Content-Type', 'video/mp4');
        res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
        res.setHeader('Content-Length', fs.statSync(file).size);
        res.setHeader('Cache-Control', 'no-store');
        return fs.createReadStream(file).pipe(res);
      }
      const hit = routes.find(([m, re]) => m === req.method && re.test(url));
      if (!hit) return send(res, 404, { error: 'Tidak ditemukan' });
      try {
        const [, ...params] = url.match(hit[1]);
        send(res, 200, await hit[2](req, ...params));
      } catch (e) {
        send(res, e.code && Number.isInteger(e.code) ? e.code : 500, { error: String(e.message || e) });
      }
    });
  },
});

export default defineConfig({
  root: 'editor',
  publicDir: path.resolve('public'),
  plugins: [react(), studioApi()],
  build: {
    outDir: path.resolve('dist'),
    emptyOutDir: true,
  },
  server: {
    port: 5180,
    strictPort: true,
    fs: { allow: [path.resolve('.')] },
    // jangan reload halaman setiap kali file proyek/indeks ditulis
    watch: { ignored: ['**/public/projects/**', '**/.studio/**', '**/out/**', '**/src/projects.json'] },
  },
});
