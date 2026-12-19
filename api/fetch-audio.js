// Ambil audio dari link (YouTube/TikTok/SoundCloud) di Vercel — padanan studio/fetch.py.
// yt-dlp diunduh dari rilis resminya saat fungsi pertama kali hidup, lalu dipakai ulang.
const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {execFile} = require('node:child_process');
const {pipeline} = require('node:stream/promises');
const {ready} = require('../server/db.cjs');
const {sessionUser} = require('../server/session.cjs');

const RELEASE = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download';
const HOSTS = /(^|\.)(youtube\.com|youtu\.be|tiktok\.com|soundcloud\.com)$/i;
const fail = (status, message) => Object.assign(new Error(message), {status});

const download = async (name) => {
  const r = await fetch(`${RELEASE}/${name}`);
  if (!r.ok) throw new Error(`Gagal mengunduh ${name}: HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
};
let tool;
const ytdlp = () => {
  tool ??= (async () => {
    const [bin, sums] = await Promise.all([download('yt-dlp_linux'), download('SHA2-256SUMS')]);
    const want = /^([0-9a-f]{64})\s+yt-dlp_linux$/m.exec(sums.toString())?.[1];
    if (crypto.createHash('sha256').update(bin).digest('hex') !== want) throw new Error('Checksum yt-dlp tidak cocok');
    const file = path.join(os.tmpdir(), 'yt-dlp');
    await fsp.writeFile(file, bin, {mode: 0o755});
    return file;
  })().catch((e) => {
    tool = null;
    throw e;
  });
  return tool;
};

// YouTube dkk. sering menolak alamat server cloud; klien lalu beralih ke studio lokal.
const isBlocked = (stderr) => /not a bot|HTTP Error 429|IP address is blocked/i.test(stderr);
const explain = (stderr) => {
  if (isBlocked(stderr)) return 'Situs asal menolak permintaan dari server Vercel.';
  if (/private|login|sign in|confirm your age/i.test(stderr)) return 'Video ini privat / butuh login / dibatasi umur. Coba link lain atau unggah file.';
  if (/unavailable|not available|removed|404/i.test(stderr)) return 'Video tidak tersedia (dihapus atau diblokir di wilayah server).';
  return 'Gagal mengambil audio dari link ini. Coba link lain atau unggah file lagunya.';
};

const run = (bin, args) =>
  new Promise((resolve, reject) => {
    execFile(bin, args, {timeout: 200_000, maxBuffer: 32 * 1024 * 1024, env: {PATH: process.env.PATH, HOME: os.tmpdir()}}, (err, stdout, stderr) => {
      if (!err) return resolve(stdout);
      console.error('yt-dlp:', stderr || err.message);
      reject(Object.assign(fail(422, explain(stderr)), {blocked: isBlocked(stderr)}));
    });
  });

module.exports = async function handler(req, res) {
  let dir;
  try {
    if (req.method !== 'POST') throw fail(405, 'Metode tidak didukung');
    await ready();
    if (!(await sessionUser(req))) throw fail(401, 'Sesi berakhir. Silakan masuk lagi.');
    const url = URL.canParse(String(req.body?.url || '')) ? new URL(req.body.url) : null;
    if (!url || !/^https?:$/.test(url.protocol) || !HOSTS.test(url.hostname)) throw fail(400, 'Di situs ini hanya link YouTube, TikTok, dan SoundCloud yang didukung.');
    const bin = await ytdlp();
    dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'audio-'));
    const out = await run(bin, [
      '--ignore-config', '--no-playlist', '--no-warnings', '--no-progress', '--no-cache-dir',
      '--js-runtimes', `node:${process.execPath}`,
      '-f', 'bestaudio[ext=m4a]/bestaudio[ext=mp3]/bestaudio/best',
      '--max-filesize', '60M',
      '-o', path.join(dir, 'audio.%(ext)s'),
      '-j', '--no-simulate',
      '--', url.href,
    ]);
    const name = (await fsp.readdir(dir)).find((f) => f.startsWith('audio.'));
    if (!name) throw fail(413, 'Audio terlalu besar (maks 60 MB) atau tidak ditemukan.');
    const info = JSON.parse(out.trim().split('\n')[0]);
    const file = path.join(dir, name);
    const meta = {
      ext: path.extname(name).slice(1),
      track: info.track || null,
      title: info.title || '',
      artist: info.artist || info.creator || info.uploader || info.channel || '',
    };
    res.statusCode = 200;
    res.setHeader('Content-Type', 'audio/mp4');
    res.setHeader('Content-Length', (await fsp.stat(file)).size);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Audio-Meta', encodeURIComponent(JSON.stringify(meta)));
    await pipeline(fs.createReadStream(file), res);
  } catch (error) {
    if (!error.status) console.error(error);
    if (res.headersSent) return res.destroy(error);
    res.statusCode = error.status || 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({error: error.status ? error.message : 'Server gagal menyiapkan pengambil audio. Coba lagi sebentar.', blocked: error.blocked}));
  } finally {
    if (dir) await fsp.rm(dir, {recursive: true, force: true});
  }
};
