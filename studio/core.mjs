// Lyric Video Studio — logika inti (dipakai server editor / vite.config.js DAN CLI studio/cli.mjs)
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PUB_DIR = path.join(ROOT, 'public', 'projects'); // data kecil yang dibaca video (project.json, clip, timing…)
export const WORK_DIR = path.join(ROOT, '.studio', 'work'); // file berat (lagu asli, stem vokal)
export const TRASH_DIR = path.join(ROOT, '.studio', 'trash');
export const OUT_DIR = path.join(ROOT, 'out');
const INDEX_FILE = path.join(ROOT, 'src', 'projects.json');
const SETTINGS_FILE = path.join(ROOT, '.studio', 'settings.json');
const USERS_FILE = path.join(ROOT, '.studio', 'users.json');
const SESSIONS_FILE = path.join(ROOT, '.studio', 'sessions.json');
const IS_WIN = process.platform === 'win32';

export const isOwnerUser = (user) => {
  if (!user) return false;
  const nm = String(user.name || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const em = String(user.email || '').trim().toLowerCase();
  return nm === 'kings fadil' || nm === 'kingsfadil' || nm === 'fadilraflians' || em === 'rafli.fadil003@gmail.com';
};

export const THEMES = ['dawn', 'neon', 'ocean', 'ember', 'mono', 'tiktok'];
export const STYLES = ['ide-cinema', 'tiktok-4phase', 'code-3d', 'kinetic-minimal', 'neon-karaoke', 'cinematic-glow'];
const AUDIO_EXT = ['.mp3', '.wav', '.m4a', '.aac', '.flac', '.ogg', '.opus', '.webm', '.mp4'];

// ------------------------------------------------------------------ util
export const kebab = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'video';
const readJson = (f, d = null) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return d;
  }
};
const writeJson = (f, o, pretty = true) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, pretty ? JSON.stringify(o, null, 2) : JSON.stringify(o));
};
const r2 = (x) => Math.round(x * 100) / 100;
export const pubDir = (id) => path.join(PUB_DIR, safeId(id));
export const workDir = (id) => path.join(WORK_DIR, safeId(id));
const safeId = (id) => {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(String(id))) throw httpError(400, `ID proyek tidak valid: ${id}`);
  return id;
};
export const httpError = (code, msg) => Object.assign(new Error(msg), { code });

// "2:33" / "2:33.5" / "153" / 153 → detik
export const parseTime = (v) => {
  if (typeof v === 'number') return v;
  const s = String(v || '').trim();
  if (!s) return NaN;
  const parts = s.split(':').map(Number);
  if (parts.some((x) => !Number.isFinite(x))) return NaN;
  return parts.reduce((acc, x) => acc * 60 + x, 0);
};
export const fmtTime = (t) => {
  const m = Math.floor(t / 60);
  return `${m}:${(t - m * 60).toFixed(2).padStart(5, '0')}`;
};

// Teks lirik (satu baris = satu baris di video). Awali baris dengan "!" untuk menandai klimaks.
export const parseLyricsText = (text) =>
  String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => (l.startsWith('!') ? { text: l.slice(1).trim(), big: true } : { text: l }));
export const lyricsToText = (lyrics) => (lyrics || []).map((l) => `${l.big ? '! ' : ''}${l.text}`).join('\n');

const splitWordCount = (text) =>
  String(text || '')
    .replace(/[()]/g, ' ')
    .split(/\s+/)
    .filter(Boolean).length;
const lyricShape = (lyrics) => (lyrics || []).map((l) => splitWordCount(l.text)).filter((n) => n > 0);

// ------------------------------------------------------------------ settings & python
export const settings = () => readJson(SETTINGS_FILE, {});
export const saveSettings = (patch) => writeJson(SETTINGS_FILE, { ...settings(), ...patch });

let pyCache = null;
export const findPython = () => {
  if (pyCache) return pyCache;
  const cands = [];
  if (process.env.LYRIC_PYTHON) cands.push(process.env.LYRIC_PYTHON.split(' '));
  if (settings().python) cands.push([settings().python]);
  if (IS_WIN) cands.push(['py', '-3.12'], ['py', '-3.11'], ['py', '-3'], ['python'], ['python3']);
  else cands.push(['python3'], ['python']);
  for (const c of cands) {
    const r = spawnSync(c[0], [...c.slice(1), '-c', 'import numpy, scipy, sys; print(sys.executable)'], { encoding: 'utf8' });
    if (r.status === 0) {
      pyCache = [r.stdout.trim()];
      return pyCache;
    }
  }
  throw httpError(500, 'Python dengan numpy & scipy tidak ditemukan. Jalankan: pip install -r studio/requirements.txt');
};

export const checkEnv = () => {
  const out = { node: process.version };
  try {
    const py = findPython();
    out.python = py[0];
    const r = spawnSync(
      py[0],
      [
        '-c',
        'import importlib.util as u, json; print(json.dumps({m: bool(u.find_spec(m)) for m in ["numpy","scipy","imageio_ffmpeg","demucs","torch","stable_whisper","yt_dlp"]}))',
      ],
      { encoding: 'utf8' },
    );
    out.modules = JSON.parse(r.stdout.trim().split('\n').pop());
  } catch (e) {
    out.error = e.message;
  }
  return out;
};

// ------------------------------------------------------------------ indeks untuk Remotion
export const writeIndex = () => {
  const list = listProjects()
    .filter((p) => p.hasClip)
    .map((p) => ({ id: p.id, title: p.title, fps: p.fps, durationInFrames: Math.max(1, Math.round((p.end - p.start) * p.fps)) }));
  const prev = fs.existsSync(INDEX_FILE) ? fs.readFileSync(INDEX_FILE, 'utf8') : '';
  const next = JSON.stringify(list, null, 2);
  if (prev !== next) fs.writeFileSync(INDEX_FILE, next);
  return list;
};

// ------------------------------------------------------------------ proyek
export const readProject = (id) => {
  const p = readJson(path.join(pubDir(id), 'project.json'));
  if (!p) throw httpError(404, `Proyek "${id}" tidak ditemukan`);
  return p;
};

const summary = (p) => {
  const dir = pubDir(p.id);
  const hasClip = fs.existsSync(path.join(dir, 'clip.mp3'));
  const timing = readJson(path.join(dir, 'timing.json'));
  const shape = lyricShape(p.lyrics);
  const timingOk = Array.isArray(timing) && timing.length === shape.length && timing.every((l, i) => l.length === shape[i]);
  const outFile = path.join(OUT_DIR, `${p.id}.mp4`);
  const timingFile = path.join(dir, 'timing.json');
  const timingAt = fs.existsSync(timingFile) ? fs.statSync(timingFile).mtimeMs : 0;
  const latestEdit = Math.max(p.updatedAt || 0, p.analysis?.at || 0, timingAt);
  const outStat = fs.existsSync(outFile) ? fs.statSync(outFile) : null;
  return {
    ...p,
    fps: p.fps || 30,
    lines: shape.length,
    words: shape.reduce((a, b) => a + b, 0),
    hasSource: !!p.source && fs.existsSync(path.join(workDir(p.id), p.source)),
    hasClip,
    timingOk,
    stale: hasClip && !timingOk,
    job: jobs.get(p.id) || null,
    output: outStat ? { file: `out/${p.id}.mp4`, size: outStat.size, at: outStat.mtimeMs, fresh: outStat.mtimeMs >= latestEdit } : null,
  };
};

const canAccessProject = (p, user = null) => {
  if (!p) return false;
  if (!user) return true;
  if (isOwnerUser(user)) return !p.ownerId || p.ownerId === user.id;
  return p.ownerId === user.id;
};
export const listProjects = (user = null) => {
  if (!fs.existsSync(PUB_DIR)) return [];
  return fs
    .readdirSync(PUB_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('.') && !d.name.startsWith('_'))
    .map((d) => readJson(path.join(PUB_DIR, d.name, 'project.json')))
    .filter((p) => canAccessProject(p, user))
    .map(summary)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
};
export const getProject = (id, user = null) => {
  const p = readProject(id);
  if (!canAccessProject(p, user)) throw new Error(`Project "${id}" not found`);
  return summary(p);
};

const RESERVED = new Set(['api', 'projects', 'src', 'editor', 'node_modules', 'assets', 'new', 'baru', 'favicon-ico']);
const uniqueId = (base) => {
  let id = kebab(base);
  if (RESERVED.has(id) || id.startsWith('vite') || id.startsWith('remotion')) id = `${id}-video`;
  base = id;
  let n = 2;
  while (fs.existsSync(path.join(PUB_DIR, id)) || fs.existsSync(path.join(WORK_DIR, id))) id = `${base}-${n++}`;
  return id;
};

const validateMeta = (p) => {
  if (!String(p.title || '').trim()) throw httpError(400, 'Judul wajib diisi');
  if (!Number.isFinite(p.start) || p.start < 0) throw httpError(400, 'Waktu mulai tidak valid');
  if (!Number.isFinite(p.end) || p.end <= p.start + 3) throw httpError(400, 'Waktu selesai harus > mulai + 3 detik');
  if (p.end - p.start > 180) throw httpError(400, 'Potongan maksimal 3 menit');
  if (!THEMES.includes(p.theme)) p.theme = 'dawn';
  if (p.theme === 'tiktok' && !p.customTheme) p.theme = 'dawn';
  if (!STYLES.includes(p.style)) p.style = 'code-3d';
};

export const createProject = (input, user = null) => {
  const now = Date.now();
  const lyrics = Array.isArray(input.lyrics) ? input.lyrics : parseLyricsText(input.lyricsText || input.lyrics);
  const p = {
    id: uniqueId(input.id || input.title),
    ownerId: user?.id || null,
    ownerName: user?.name || '',
    title: String(input.title || '').trim(),
    artist: String(input.artist || '').trim(),
    credit: input.credit || '// made with ♥ by @yourname',
    theme: input.theme || 'dawn',
    style: input.style || 'code-3d',
    styleRefUrl: input.styleRefUrl || '',
    customTheme: input.customTheme || null,
    customStyle: input.customStyle || null,
    language: input.language || '',
    fps: 30,
    width: 1080,
    height: 1920,
    start: parseTime(input.start),
    end: parseTime(input.end),
    bpm: 120,
    beatOffset: 0,
    lyrics: lyrics.map((l) => ({ text: String(l.text).trim(), ...(l.big ? { big: true } : {}) })).filter((l) => l.text),
    source: null,
    sourceName: null,
    status: 'draft',
    createdAt: now,
    updatedAt: now,
  };
  validateMeta(p);
  fs.mkdirSync(pubDir(p.id), { recursive: true });
  fs.mkdirSync(workDir(p.id), { recursive: true });
  writeJson(path.join(pubDir(p.id), 'project.json'), p);
  return summary(p);
};

export const updateProject = (id, patch) => {
  const p = readProject(id);
  const allowed = ['title', 'artist', 'credit', 'theme', 'style', 'styleRefUrl', 'customTheme', 'customStyle', 'language', 'start', 'end', 'lyrics', 'fileName'];
  const next = { ...p };
  for (const k of allowed) if (k in patch) next[k] = patch[k];
  if ('lyricsText' in patch) next.lyrics = parseLyricsText(patch.lyricsText);
  next.start = parseTime(next.start);
  next.end = parseTime(next.end);
  validateMeta(next);
  const cutChanged = next.start !== p.start || next.end !== p.end;
  const lyricsChanged = JSON.stringify(lyricShape(next.lyrics)) !== JSON.stringify(lyricShape(p.lyrics));
  if (cutChanged || lyricsChanged) next.status = 'needs-analysis';
  next.updatedAt = Date.now();
  writeJson(path.join(pubDir(id), 'project.json'), next);
  writeIndex();
  const nextSummary = summary(next);
  if (!cutChanged && !lyricsChanged && nextSummary.hasClip && !nextSummary.stale) {
    try {
      ensureQueuedRender(id);
    } catch { }
  }
  return { ...nextSummary, needsAnalysis: cutChanged ? 'all' : lyricsChanged ? 'timing' : null };
};

// Simpan file audio sumber (dari unggahan browser = Buffer, atau dari path lokal = CLI)
export const setSource = (id, { buffer, fromPath, name }) => {
  const p = readProject(id);
  const ext = path.extname(name || fromPath || '').toLowerCase();
  if (!AUDIO_EXT.includes(ext)) throw httpError(400, `Format audio tidak didukung (${ext || '?'}). Pakai: ${AUDIO_EXT.join(', ')}`);
  const dir = workDir(id);
  fs.mkdirSync(dir, { recursive: true });
  for (const f of fs.readdirSync(dir)) if (f.startsWith('source.')) fs.rmSync(path.join(dir, f));
  const file = `source${ext}`;
  if (buffer) fs.writeFileSync(path.join(dir, file), buffer);
  else fs.copyFileSync(fromPath, path.join(dir, file));
  for (const f of ['cache.json']) fs.rmSync(path.join(dir, f), { force: true });
  p.source = file;
  delete p.clip;
  p.sourceName = path.basename(name || fromPath);
  p.status = 'needs-analysis';
  p.updatedAt = Date.now();
  writeJson(path.join(pubDir(id), 'project.json'), p);
  return summary(p);
};

export const getTiming = (id) => readJson(path.join(pubDir(id), 'timing.json'), []);

export const saveTiming = (id, timing) => {
  const p = readProject(id);
  const shape = lyricShape(p.lyrics);
  const ok =
    Array.isArray(timing) &&
    timing.length === shape.length &&
    timing.every((l, i) => Array.isArray(l) && l.length === shape[i] && l.every((w) => Array.isArray(w) && w.length === 2 && w.every(Number.isFinite)));
  if (!ok) throw httpError(400, 'Format timing tidak cocok dengan lirik');
  const f = path.join(pubDir(id), 'timing.json');
  const bak = path.join(workDir(id), 'timing.backup.json');
  if (fs.existsSync(f) && !fs.existsSync(bak)) {
    fs.mkdirSync(workDir(id), { recursive: true });
    fs.copyFileSync(f, bak);
  }
  writeJson(f, timing.map((l) => l.map(([a, b]) => [r2(a), r2(b)])), false);
  p.updatedAt = Date.now();
  writeJson(path.join(pubDir(id), 'project.json'), p);
  try {
    ensureQueuedRender(id);
  } catch { }
  return { ok: true, savedAt: p.updatedAt };
};

export const duplicateProject = (id, user = null) => {
  const p = readProject(id);
  const nid = uniqueId(`${p.id}-salinan`);
  fs.cpSync(pubDir(id), pubDir(nid), { recursive: true });
  if (fs.existsSync(workDir(id))) fs.cpSync(workDir(id), workDir(nid), { recursive: true });
  const np = {
    ...p,
    id: nid,
    title: `${p.title} (salinan)`,
    ownerId: user?.id || p.ownerId || null,
    ownerName: user?.name || p.ownerName || '',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  writeJson(path.join(pubDir(nid), 'project.json'), np);
  writeIndex();
  return summary(np);
};

// Hapus = pindahkan ke .studio/trash (bisa dikembalikan manual)
export const trashProject = (id) => {
  readProject(id);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(TRASH_DIR, `${id}-${stamp}`);
  fs.mkdirSync(dest, { recursive: true });
  fs.renameSync(pubDir(id), path.join(dest, 'public'));
  if (fs.existsSync(workDir(id))) fs.renameSync(workDir(id), path.join(dest, 'work'));
  jobs.delete(id);
  writeIndex();
  return { ok: true, trash: path.relative(ROOT, dest) };
};

// ------------------------------------------------------------------ proses anak
const onLines = (proc, fn) => {
  let buf = '';
  const h = (d) => {
    buf += String(d);
    const parts = buf.split(/[\r\n]+/);
    buf = parts.pop();
    parts.filter(Boolean).forEach(fn);
  };
  proc.stdout.on('data', h);
  proc.stderr.on('data', h);
};
export const killTree = (p) => {
  if (!p || p.exitCode !== null) return;
  if (IS_WIN) spawn('taskkill', ['/pid', String(p.pid), '/T', '/F']);
  else p.kill('SIGTERM');
};
const npx = (args) => spawn(IS_WIN ? 'npx.cmd' : 'npx', args, { cwd: ROOT, shell: IS_WIN });

// ------------------------------------------------------------------ analisis
export const jobs = new Map(); // id → {kind, state, pct, msg, log[], startedAt, finishedAt, error}

export const startAnalysis = (id, { model = 'small', steps = 'all', separate = true } = {}, onEvent) => {
  const p = readProject(id);
  if (!p.source) throw httpError(400, 'Unggah file lagu dulu');
  const cur = jobs.get(id);
  if (cur && cur.state === 'running') throw httpError(409, 'Analisis sedang berjalan');
  const py = findPython();
  const job = { kind: 'analyze', state: 'running', pct: 0, msg: 'Memulai…', log: [], startedAt: Date.now(), finishedAt: 0, error: '' };
  jobs.set(id, job);

  const runAttempt = (mName) =>
    new Promise((resolve) => {
      const args = [path.join(ROOT, 'studio', 'analyze.py'), pubDir(id), workDir(id), '--model', mName, '--steps', steps];
      if (!separate) args.push('--no-separate');
      const proc = spawn(py[0], [...py.slice(1), ...args], { cwd: ROOT, env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' } });
      job.proc = proc;
      onLines(proc, (line) => {
        const m = line.match(/^@@PROGRESS (\d+) (.*)$/);
        if (m) {
          job.pct = +m[1];
          job.msg = m[2];
        } else if (!/^\s*$/.test(line)) {
          job.log.push(line);
          if (job.log.length > 40) job.log.shift();
        }
        onEvent?.(job, line);
      });
      proc.on('close', (code) => {
        delete job.proc;
        resolve(code);
      });
    });

  return (async () => {
    let code = await runAttempt(model);
    // Jika model medium crash (mis. kehabisan memori 0xC0000005), otomatis coba ulang dengan small
    if (code !== 0 && job.state !== 'cancelled' && model === 'medium') {
      job.pct = 70;
      job.msg = 'Model medium crash — mencoba ulang dengan model small…';
      job.log.push('[studio] Whisper medium gagal, beralih ke model small');
      code = await runAttempt('small');
    }
    job.finishedAt = Date.now();
    if (job.state === 'cancelled') return job;
    job.state = code === 0 ? 'done' : 'error';
    if (code !== 0) job.error = job.log.filter((l) => !/warn/i.test(l)).slice(-4).join('\n') || `Analisis berhenti (kode ${code})`;
    writeIndex();
    if (code === 0) {
      try {
        ensureQueuedRender(id);
      } catch { }
    }
    onEvent?.(job, '');
    return job;
  })();
};
export const cancelJob = (id) => {
  const j = jobs.get(id);
  if (j?.proc) {
    j.state = 'cancelled';
    killTree(j.proc);
  }
  return { ok: true };
};
export const jobState = (id) => {
  const j = jobs.get(id);
  if (!j) return null;
  const { proc, ...rest } = j;
  return rest;
};

// ------------------------------------------------------------------ render (antrean)
export const renders = []; // {rid, id, file, state, frame, total, encoded, startedAt, finishedAt, error}
let renderProc = null;

const pump = (onEvent) => {
  if (renderProc) return;
  const r = renders.find((x) => x.state === 'queued');
  if (!r) return;
  writeIndex();
  r.state = 'rendering';
  r.startedAt = Date.now();
  const args = ['remotion', 'render', 'src/index.jsx', r.comp || r.id, r.file, '--codec=h264', `--crf=${r.crf}`, `--concurrency=${r.cloud && os.freemem() > 3 * 2 ** 30 ? 3 : 1}`, ...(r.args || [])];
  if (r.scale && r.scale !== 1) args.push(`--scale=${r.scale}`);
  renderProc = npx(args);
  const log = [];
  onLines(renderProc, (line) => {
    const m = line.match(/Rendered (\d+)\/(\d+)/);
    if (m) {
      r.frame = +m[1];
      r.total = +m[2];
    }
    const e = line.match(/Encoded (\d+)\/(\d+)/);
    if (e) r.encoded = +e[1];
    log.push(line);
    if (log.length > 30) log.shift();
    onEvent?.(r, line);
  });
  renderProc.on('close', (code) => {
    renderProc = null;
    r.finishedAt = Date.now();
    if (r.state !== 'cancelled') {
      r.state = code === 0 ? 'done' : 'error';
      const clean = log.map((l) => l.replace(/\x1b\[[0-9;]*m/g, ''));
      if (code !== 0) r.error = clean.filter((l) => /error|Error/.test(l)).slice(-3).join('\n') || `Render berhenti (kode ${code})`;
    }
    onEvent?.(r, '');
    pump(onEvent);
  });
};

export const ensureQueuedRender = (id) => {
  const p = getProject(id);
  if (!p.hasClip || p.stale || p.output?.fresh) return null;
  const existing = renders.find((r) => r.id === id && ['queued', 'rendering'].includes(r.state));
  if (existing) return existing;
  return queueRender(id, { crf: 18 });
};

export const warmMissingRenders = () => {
  for (const p of listProjects()) {
    if (p.hasClip && !p.stale && !p.output?.fresh) {
      try {
        ensureQueuedRender(p.id);
      } catch { }
    }
  }
};

export const queueRender = (id, { name, crf = 18, scale = 1 } = {}, onEvent) => {
  const p = getProject(id);
  if (!p.hasClip) throw httpError(400, 'Proyek belum dianalisis — belum ada potongan audio');
  const fname = `${String(name || id).replace(/[^\w.-]/g, '_').replace(/\.mp4$/, '')}.mp4`;
  const file = `out/${fname}`;
  if (renders.some((r) => r.file === file && ['queued', 'rendering'].includes(r.state))) throw httpError(409, 'File ini sudah ada di antrean render');
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const r = {
    rid: Math.random().toString(36).slice(2, 9),
    id,
    title: p.title,
    file,
    crf: Math.max(1, Math.min(51, +crf || 18)),
    scale: +scale || 1,
    state: 'queued',
    frame: 0,
    total: Math.round((p.end - p.start) * p.fps),
    encoded: 0,
    queuedAt: Date.now(),
    startedAt: 0,
    finishedAt: 0,
    error: '',
  };
  renders.push(r);
  pump(onEvent);
  return r;
};
export const cancelRender = (rid) => {
  const r = renders.find((x) => x.rid === rid);
  if (!r) throw httpError(404, 'Render tidak ditemukan');
  if (r.state === 'queued') r.state = 'cancelled';
  if (r.state === 'rendering') {
    r.state = 'cancelled';
    killTree(renderProc);
  }
  return { ok: true };
};
export const clearRenders = () => {
  for (let i = renders.length - 1; i >= 0; i--) if (!renders[i].cloud && !['queued', 'rendering'].includes(renders[i].state)) renders.splice(i, 1);
  return { ok: true };
};

// ------------------------------------------------------------------ still / snapshot
export const renderStill = (id, frame) =>
  new Promise((resolve, reject) => {
    writeIndex();
    const f = Math.max(0, Math.round(frame || 0));
    const file = `out/stills/${id}-${String(f).padStart(4, '0')}.png`;
    fs.mkdirSync(path.join(OUT_DIR, 'stills'), { recursive: true });
    const p = npx(['remotion', 'still', 'src/index.jsx', id, file, `--frame=${f}`]);
    const log = [];
    onLines(p, (l) => log.push(l));
    p.on('close', (code) => (code === 0 ? resolve({ ok: true, file }) : reject(httpError(500, log.slice(-3).join('\n') || 'Gagal membuat snapshot'))));
  });

// ------------------------------------------------------------------ buka di Explorer / Finder
export const openPath = (rel) => {
  const target = rel ? path.resolve(ROOT, rel) : OUT_DIR;
  if (!target.startsWith(ROOT)) throw httpError(400, 'Path tidak valid');
  fs.mkdirSync(OUT_DIR, { recursive: true });
  if (IS_WIN) spawn('explorer', rel && fs.existsSync(target) && fs.statSync(target).isFile() ? ['/select,', target] : [target]);
  else spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [rel && fs.statSync(target).isFile() ? path.dirname(target) : target]);
  return { ok: true };
};

// ------------------------------------------------------------------ ambil audio dari link (yt-dlp)
export const DL_DIR = path.join(ROOT, '.studio', 'downloads');
export const fetches = new Map(); // token → {state, pct, msg, url, result, error, startedAt}

// bersihkan unduhan lama (> 1 hari)
const cleanDownloads = () => {
  if (!fs.existsSync(DL_DIR)) return;
  for (const d of fs.readdirSync(DL_DIR)) {
    const p = path.join(DL_DIR, d);
    try {
      if (Date.now() - fs.statSync(p).mtimeMs > 86400000) fs.rmSync(p, { recursive: true, force: true });
    } catch { }
  }
};

export const startFetch = (url, onEvent) => {
  const u = String(url || '').trim();
  if (!/^https?:\/\/\S+$/i.test(u)) throw httpError(400, 'Tempel link yang valid (diawali https://)');
  cleanDownloads();
  const token = Math.random().toString(36).slice(2, 10);
  const dir = path.join(DL_DIR, token);
  fs.mkdirSync(dir, { recursive: true });
  const py = findPython();
  const job = { token, state: 'running', pct: 0, msg: 'Memulai…', url: u, result: null, error: '', startedAt: Date.now(), log: [] };
  fetches.set(token, job);
  const proc = spawn(py[0], [...py.slice(1), path.join(ROOT, 'studio', 'fetch.py'), u, dir], {
    cwd: ROOT,
    env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' },
  });
  job.proc = proc;
  onLines(proc, (line) => {
    const m = line.match(/^@@PROGRESS (\d+) (.*)$/);
    const r = line.match(/^@@RESULT (.*)$/);
    if (m) {
      job.pct = +m[1];
      job.msg = m[2];
    } else if (r) job.result = JSON.parse(r[1]);
    else if (line.startsWith('@@ERROR ')) job.error = line.slice(8);
    else if (line.trim()) {
      job.log.push(line);
      if (job.log.length > 20) job.log.shift();
    }
    onEvent?.(job);
  });
  const done = new Promise((resolve) => {
    proc.on('close', (code) => {
      delete job.proc;
      if (job.state !== 'cancelled') {
        job.state = code === 0 && job.result ? 'done' : 'error';
        if (job.state === 'error') job.error = job.error || job.log.filter((l) => !/warning/i.test(l)).slice(-2).join('\n') || `Gagal (kode ${code})`;
      }
      onEvent?.(job);
      resolve(job);
    });
  });
  return { token, done };
};
export const fetchState = (token) => {
  const j = fetches.get(token);
  if (!j) throw httpError(404, 'Unduhan tidak ditemukan');
  const { proc, log, ...rest } = j;
  return { ...rest, result: j.result ? { ...j.result, file: undefined, name: `${j.result.artist ? `${j.result.artist} - ` : ''}${j.result.title || 'audio'}.mp3` } : null };
};
export const fetchFile = (token) => {
  const j = fetches.get(token);
  if (!j?.result?.file || !fs.existsSync(j.result.file)) throw httpError(404, 'File audio belum siap');
  return j.result.file;
};
export const cancelFetch = (token) => {
  const j = fetches.get(token);
  if (j?.proc) {
    j.state = 'cancelled';
    killTree(j.proc);
  }
  return { ok: true };
};

// ------------------------------------------------------------------ analisis gaya (link TikTok atau upload contoh file)
const styleJobs = new Map();
const runStyleJob = (args, meta, dir, onEvent) => {
  const token = Math.random().toString(36).slice(2, 10);
  const py = findPython();
  const job = { token, state: 'running', pct: 0, msg: 'Memulai analisis gaya…', ...meta, result: null, error: '', startedAt: Date.now(), log: [] };
  styleJobs.set(token, job);
  const proc = spawn(py[0], [...py.slice(1), path.join(ROOT, 'studio', 'analyze_style.py'), ...args], {
    cwd: ROOT,
    env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' },
  });
  job.proc = proc;
  onLines(proc, (line) => {
    const m = line.match(/^@@PROGRESS (\d+) (.*)$/);
    const r = line.match(/^@@RESULT (.*)$/);
    if (m) {
      job.pct = +m[1];
      job.msg = m[2];
    } else if (r) job.result = JSON.parse(r[1]);
    else if (line.startsWith('@@ERROR ')) job.error = line.slice(8);
    else if (line.trim()) {
      job.log.push(line);
      if (job.log.length > 20) job.log.shift();
    }
    onEvent?.(job);
  });
  proc.on('close', (code) => {
    delete job.proc;
    if (job.state !== 'cancelled') {
      job.state = code === 0 && job.result ? 'done' : 'error';
      if (job.state === 'error') job.error = job.error || job.log.filter((l) => !/warning/i.test(l)).slice(-2).join('\n') || `Gagal (kode ${code})`;
    }
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch { }
    onEvent?.(job);
  });
  return { token };
};

export const startStyleAnalysis = (url, onEvent) => {
  const u = String(url || '').trim();
  if (!/^https?:\/\/\S+$/i.test(u)) throw httpError(400, 'Tempel link TikTok yang valid (diawali https://)');
  const dir = path.join(DL_DIR, `style-${Math.random().toString(36).slice(2, 10)}`);
  fs.mkdirSync(dir, { recursive: true });
  return runStyleJob([u, dir], { url: u }, dir, onEvent);
};

export const startStyleUpload = (buffer, name = 'sample.mp4', onEvent) => {
  const ext = path.extname(name).toLowerCase();
  if (!['.mp4', '.mov', '.webm', '.mkv', '.avi', '.png', '.jpg', '.jpeg', '.webp'].includes(ext)) {
    throw httpError(400, 'Format harus video (mp4, mov, webm) atau gambar (png, jpg, webp)');
  }
  const dir = path.join(DL_DIR, `style-up-${Math.random().toString(36).slice(2, 10)}`);
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, `sample${ext}`);
  fs.writeFileSync(filePath, buffer);
  return runStyleJob(['--file', filePath], { fileName: name }, dir, onEvent);
};
export const styleAnalysisState = (token) => {
  const j = styleJobs.get(token);
  if (!j) throw httpError(404, 'Analisis gaya tidak ditemukan');
  const { proc, log, ...rest } = j;
  return rest;
};
export const cancelStyleAnalysis = (token) => {
  const j = styleJobs.get(token);
  if (j?.proc) {
    j.state = 'cancelled';
    killTree(j.proc);
  }
  return { ok: true };
};

// ------------------------------------------------------------------ autentikasi (register / login / sesi)
const hashPassword = (password, saltHex) => crypto.scryptSync(String(password), saltHex, 64).toString('hex');
const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email, createdAt: u.createdAt });
const normEmail = (e) => String(e || '').trim().toLowerCase();
const isEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const createSession = (userId) => {
  const token = crypto.randomBytes(24).toString('hex');
  const sessions = readJson(SESSIONS_FILE, {});
  sessions[token] = { userId, createdAt: Date.now() };
  writeJson(SESSIONS_FILE, sessions);
  return token;
};

export const registerUser = ({ name, email, password }) => {
  const nm = String(name || '').trim();
  const em = normEmail(email);
  const pw = String(password || '');
  if (nm.length < 2) throw httpError(400, 'Nama lengkap minimal 2 karakter');
  if (!isEmail(em)) throw httpError(400, 'Format email tidak valid');
  if (pw.length < 6) throw httpError(400, 'Password minimal 6 karakter');
  const users = readJson(USERS_FILE, []);
  if (users.some((u) => u.email === em)) throw httpError(409, 'Email ini sudah terdaftar');
  const salt = crypto.randomBytes(16).toString('hex');
  const user = {
    id: crypto.randomUUID(),
    name: nm,
    email: em,
    salt,
    hash: hashPassword(pw, salt),
    createdAt: Date.now(),
  };
  users.push(user);
  writeJson(USERS_FILE, users);
  return { user: publicUser(user), token: createSession(user.id) };
};

export const loginUser = ({ email, password }) => {
  const em = normEmail(email);
  const pw = String(password || '');
  if (!isEmail(em) || !pw) throw httpError(400, 'Email dan password wajib diisi');
  const users = readJson(USERS_FILE, []);
  const user = users.find((u) => u.email === em);
  if (!user) throw httpError(401, 'Email atau password salah');
  const a = Buffer.from(hashPassword(pw, user.salt), 'hex');
  const b = Buffer.from(user.hash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw httpError(401, 'Email atau password salah');
  return { user: publicUser(user), token: createSession(user.id) };
};

export const getSessionUser = (token) => {
  const t = String(token || '').replace(/^Bearer\s+/i, '').trim();
  if (!t) return { user: null };
  const sessions = readJson(SESSIONS_FILE, {});
  const sess = sessions[t];
  if (!sess) return { user: null };
  const users = readJson(USERS_FILE, []);
  const user = users.find((u) => u.id === sess.userId);
  return { user: user ? publicUser(user) : null };
};

export const logoutUser = (token) => {
  const t = String(token || '').replace(/^Bearer\s+/i, '').trim();
  if (t) {
    const sessions = readJson(SESSIONS_FILE, {});
    if (sessions[t]) {
      delete sessions[t];
      writeJson(SESSIONS_FILE, sessions);
    }
  }
  return { ok: true };
};

// ------------------------------------------------------------------ penyelarasan untuk situs Vercel
// Situs mengirim audio + lirik; hasil analisis dikembalikan tanpa membuat proyek di studio ini.
const ALIGN_DIR = path.join(ROOT, '.studio', 'align');
const aligns = new Map();
const getAlign = (token) => {
  const a = aligns.get(token);
  if (!a) throw httpError(404, 'Penyelarasan tidak ditemukan');
  return a;
};

export const createAlign = ({ start, end, lyrics, language, fps, model, name }) => {
  if ([...aligns.values(), ...jobs.values()].some((j) => j.state === 'running')) throw httpError(409, 'Studio sedang menganalisis lagu lain. Tunggu sampai selesai.');
  const [s, e] = [Number(start), Number(end)];
  if (!(s >= 0) || !(e - s >= 3) || e - s > 600) throw httpError(400, 'Potongan lagu tidak valid');
  if (!Array.isArray(lyrics) || !lyrics.length) throw httpError(400, 'Lirik belum diisi');
  if (fs.existsSync(ALIGN_DIR)) {
    for (const d of fs.readdirSync(ALIGN_DIR)) if (!aligns.has(d)) fs.rmSync(path.join(ALIGN_DIR, d), { recursive: true, force: true });
  }
  const ext = path.extname(String(name || '')).toLowerCase();
  const token = crypto.randomBytes(8).toString('hex');
  const dir = path.join(ALIGN_DIR, token);
  const project = {
    start: s,
    end: e,
    fps: Number(fps) || 30,
    lyrics: lyrics.map((l) => ({ text: String(l?.text || '') })),
    language: /^[a-z]{2}$/.test(language || '') ? language : '',
    source: `source${AUDIO_EXT.includes(ext) ? ext : '.mp3'}`,
  };
  fs.mkdirSync(path.join(dir, 'pub'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'work'), { recursive: true });
  writeJson(path.join(dir, 'pub', 'project.json'), project);
  aligns.set(token, { token, dir, source: project.source, model: ['base', 'small', 'medium'].includes(model) ? model : 'small', state: 'waiting', pct: 1, msg: 'Menerima lagu…', error: '', result: null });
  return { token };
};

export const runAlign = (token, buffer) => {
  const a = getAlign(token);
  if (a.state !== 'waiting') throw httpError(409, 'Penyelarasan sudah berjalan');
  fs.writeFileSync(path.join(a.dir, 'work', a.source), buffer);
  const py = findPython();
  const pub = path.join(a.dir, 'pub');
  const log = [];
  a.state = 'running';
  a.proc = spawn(py[0], [...py.slice(1), path.join(ROOT, 'studio', 'analyze.py'), pub, path.join(a.dir, 'work'), '--model', a.model], {
    cwd: ROOT,
    env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' },
  });
  onLines(a.proc, (line) => {
    const m = line.match(/^@@PROGRESS (\d+) (.*)$/);
    if (m) Object.assign(a, { pct: +m[1], msg: m[2] });
    else log.push(line);
  });
  a.proc.on('close', (code) => {
    delete a.proc;
    if (a.state === 'cancelled') return;
    try {
      if (code !== 0) throw new Error(log.filter((l) => !/warn/i.test(l)).slice(-3).join('\n') || `Analisis berhenti (kode ${code})`);
      const read = (f) => readJson(path.join(pub, f));
      const { bpm, beatOffset, analysis } = read('project.json');
      a.result = { timing: read('timing.json'), energy: read('energy.json'), vocal: read('vocal.json'), bpm, beatOffset, analysis };
      a.state = 'done';
    } catch (e) {
      Object.assign(a, { state: 'error', error: e.message });
    }
  });
  return alignState(token);
};
export const alignState = (token) => {
  const { state, pct, msg, error, result } = getAlign(token);
  return { token, state, pct, msg, error, result };
};
// Klip dikirim sekali, lalu file sementaranya dibersihkan.
export const takeAlignClip = (token) => {
  const a = getAlign(token);
  if (a.state !== 'done') throw httpError(409, 'Analisis belum selesai');
  const clip = fs.readFileSync(path.join(a.dir, 'pub', 'clip.mp3'));
  aligns.delete(token);
  fs.rmSync(a.dir, { recursive: true, force: true });
  return clip;
};
export const cancelAlign = (token) => {
  const a = getAlign(token);
  a.state = 'cancelled';
  if (a.proc) killTree(a.proc);
  aligns.delete(token);
  return { ok: true };
};

// ------------------------------------------------------------------ render MP4 untuk situs Vercel
// Data proyek dari situs ditaruh di folder publik sementara; ikut antrean render yang sama.
const CLOUD_RENDER_DIR = path.join(ROOT, '.studio', 'cloud-render');
const getCloudRender = (rid) => {
  const r = renders.find((x) => x.cloud && x.rid === rid);
  if (!r) throw httpError(404, 'Render tidak ditemukan');
  return r;
};
const dropCloudRender = (r) => {
  const i = renders.indexOf(r);
  if (i >= 0) renders.splice(i, 1);
  fs.rmSync(r.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
};
export const createCloudRender = ({ project, timing, energy, vocal, clipName, crf, scale }) => {
  const [start, end, fps] = [Number(project?.start), Number(project?.end), Number(project?.fps) || 30];
  if (!(end - start >= 1) || end - start > 600 || !Array.isArray(project.lyrics)) throw httpError(400, 'Data proyek tidak valid');
  // buang render batal/gagal, dan yang hasilnya tidak pernah diambil (tab ditutup)
  for (const r of renders.filter((x) => x.cloud && x.finishedAt)) {
    if (r.state !== 'done' || Date.now() - r.finishedAt > 3600000) dropCloudRender(r);
  }
  if (fs.existsSync(CLOUD_RENDER_DIR)) {
    for (const d of fs.readdirSync(CLOUD_RENDER_DIR)) {
      if (!renders.some((r) => r.cloud && r.rid === d)) fs.rmSync(path.join(CLOUD_RENDER_DIR, d), { recursive: true, force: true });
    }
  }
  const rid = crypto.randomBytes(8).toString('hex');
  const dir = path.join(CLOUD_RENDER_DIR, rid);
  const data = path.join(dir, 'public', 'projects', 'cloud');
  const clip = clipName === 'clip.wav' ? 'clip.wav' : 'clip.mp3';
  fs.mkdirSync(data, { recursive: true });
  writeJson(path.join(data, 'project.json'), { ...project, start, end, fps, clip });
  for (const [f, v] of Object.entries({ timing, energy, vocal })) if (v) writeJson(path.join(data, `${f}.json`), v, false);
  writeJson(path.join(dir, 'props.json'), { projectId: 'cloud' });
  const rel = (f) => path.relative(ROOT, path.join(dir, f)).replace(/\\/g, '/');
  renders.push({
    rid,
    id: `cloud:${rid}`,
    comp: 'CloudRender',
    args: [`--props=${rel('props.json')}`, `--public-dir=${rel('public')}`],
    cloud: true,
    dir,
    clip: path.join(data, clip),
    title: String(project.title || ''),
    file: rel('video.mp4'),
    crf: Math.max(1, Math.min(51, +crf || 18)),
    scale: Math.max(0.25, Math.min(1, +scale || 1)),
    state: 'uploading',
    frame: 0,
    total: Math.round((end - start) * fps),
    encoded: 0,
    startedAt: 0,
    finishedAt: 0,
    error: '',
  });
  return { rid };
};
export const runCloudRender = (rid, buffer) => {
  const r = getCloudRender(rid);
  if (r.state !== 'uploading') throw httpError(409, 'Render sudah berjalan');
  fs.writeFileSync(r.clip, buffer);
  r.state = 'queued';
  pump();
  return cloudRenderState(rid);
};
export const cloudRenderState = (rid) => {
  const { state, frame, total, encoded, startedAt, finishedAt, error } = getCloudRender(rid);
  return { rid, state, frame, total, encoded, startedAt, finishedAt, error };
};
export const takeCloudRender = (rid) => {
  const r = getCloudRender(rid);
  if (r.state !== 'done') throw httpError(409, 'Render belum selesai');
  const video = fs.readFileSync(path.join(ROOT, r.file));
  dropCloudRender(r);
  return video;
};
