// Klien API studio (server = plugin di vite.config.js → studio/core.mjs)
import projectsIndex from '../src/projects.json';
import {cleanLyrics, evenTiming, kebab, splitWords, timingMatches} from '../src/engine/model';
import {
  deleteLocalProject,
  getLocalProject,
  listLocalProjects,
  localProjectSummary,
  processAudioInBrowser,
  saveLocalProject,
} from '../src/engine/localStore';

const isJsonRes = (r) => (r.headers.get('content-type') || '').includes('application/json');
const isHtmlRes = (r) => (r.headers.get('content-type') || '').includes('text/html');
const getToken = () => (typeof localStorage !== 'undefined' ? localStorage.getItem('ls_auth_token') || '' : '');
const getCurrentUser = () => {
  try {
    const s = typeof localStorage !== 'undefined' ? localStorage.getItem('ls_auth_user') : null;
    return s ? JSON.parse(s) : null;
  } catch {
    return null;
  }
};
export const isOwnerUser = (user) => {
  const name = String(user?.name || '').trim().toLowerCase();
  const email = String(user?.email || '').trim().toLowerCase();
  return name === 'kings fadil' || name === 'fadilraflians' || email === 'rafli.fadil003@gmail.com';
};
const authHeaders = (extra = {}) => {
  const tok = getToken();
  return tok ? {...extra, Authorization: `Bearer ${tok}`} : extra;
};
const parseLyricsLines = (text) =>
  String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => (l.startsWith('! ') ? {text: l.slice(2).trim(), big: true} : {text: l}));

const j = async (r) => {
  if (!isJsonRes(r)) {
    throw new Error('Fitur ini memerlukan server studio lokal (jalankan "npm run studio" di komputer).');
  }
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`);
  return body;
};
const apiFetch = (method, url, body) =>
  fetch(url, {
    method,
    headers: authHeaders(body === undefined ? {} : {'Content-Type': 'application/json'}),
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => null);
const json = (method, url, body) =>
  fetch(url, {
    method,
    headers: authHeaders({'Content-Type': 'application/json'}),
    body: body === undefined ? undefined : JSON.stringify(body),
  }).then(j);

const staticSummary = async (id) => {
  const r = await fetch(`/projects/${id}/project.json`);
  if (!r.ok || !isJsonRes(r)) throw new Error(`Proyek "${id}" tidak ditemukan`);
  const p = await r.json();
  const clipName = p.clip || 'clip.mp3';
  const clipRes = await fetch(`/projects/${id}/${clipName}`, {method: 'HEAD'}).catch(() => null);
  const hasClip = Boolean(clipRes?.ok && !isHtmlRes(clipRes));
  const lines = (p.lyrics || []).filter((l) => String(l.text || '').trim()).length;
  const words = (p.lyrics || []).reduce((a, l) => a + String(l.text || '').replace(/[()]/g, ' ').trim().split(/\s+/).filter(Boolean).length, 0);
  return {
    ...p,
    fps: p.fps || 30,
    lines,
    words,
    hasSource: false,
    hasClip,
    timingOk: true,
    stale: false,
    job: null,
    output: null,
    readonly: true,
  };
};

const sha256 = async (txt) => {
  if (globalThis.crypto?.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(txt));
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return btoa(unescape(encodeURIComponent(txt)));
};

const localAuthRegister = async ({name, email, password}) => {
  const nm = String(name || '').trim();
  const em = String(email || '').trim().toLowerCase();
  const pw = String(password || '');
  if (nm.length < 2) throw new Error('Nama lengkap minimal 2 karakter');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) throw new Error('Format email tidak valid');
  if (pw.length < 6) throw new Error('Password minimal 6 karakter');
  const users = JSON.parse(localStorage.getItem('ls_auth_users') || '[]');
  if (users.some((u) => u.email === em)) throw new Error('Email ini sudah terdaftar');
  const salt = Math.random().toString(36).slice(2, 12);
  const hash = await sha256(`${salt}:${pw}`);
  const user = {id: `u_${Date.now()}`, name: nm, email: em, createdAt: Date.now()};
  users.push({...user, salt, hash});
  localStorage.setItem('ls_auth_users', JSON.stringify(users));
  const token = `local_${Math.random().toString(36).slice(2)}`;
  localStorage.setItem('ls_auth_token', token);
  localStorage.setItem('ls_auth_user', JSON.stringify(user));
  return {user, token};
};

const localAuthLogin = async ({email, password}) => {
  const em = String(email || '').trim().toLowerCase();
  const pw = String(password || '');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em) || !pw) throw new Error('Email dan password wajib diisi');
  const users = JSON.parse(localStorage.getItem('ls_auth_users') || '[]');
  const found = users.find((u) => u.email === em);
  if (!found) throw new Error('Email atau password salah');
  const hash = await sha256(`${found.salt}:${pw}`);
  if (hash !== found.hash) throw new Error('Email atau password salah');
  const user = {id: found.id, name: found.name, email: found.email, createdAt: found.createdAt};
  const token = `local_${Math.random().toString(36).slice(2)}`;
  localStorage.setItem('ls_auth_token', token);
  localStorage.setItem('ls_auth_user', JSON.stringify(user));
  return {user, token};
};

export const api = {
  env: async () => {
    const r = await fetch('/api/env').catch(() => null);
    if (r && r.ok && isJsonRes(r)) return r.json();
    return {node: 'vercel-static', modules: {}, readonly: true};
  },
  projects: async () => {
    const r = await apiFetch('GET', '/api/projects');
    if (r && r.ok && isJsonRes(r)) return r.json();
    const user = getCurrentUser();
    const localRows = await listLocalProjects(user?.id);
    const localSummaries = localRows.map(localProjectSummary).filter(Boolean);
    if (!isOwnerUser(user)) return localSummaries;
    const list = await Promise.all((projectsIndex || []).map((x) => staticSummary(x.id).catch(() => null)));
    const byId = new Map(list.filter(Boolean).map((p) => [p.id, p]));
    localSummaries.forEach((p) => byId.set(p.id, p));
    return Array.from(byId.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  },
  project: async (id) => {
    const r = await apiFetch('GET', `/api/projects/${id}`);
    if (r && isJsonRes(r)) return j(r);
    const user = getCurrentUser();
    const local = await getLocalProject(id);
    if (local?.project) {
      if (!isOwnerUser(user) && local.ownerId && local.ownerId !== user?.id) {
        throw new Error(`Proyek "${id}" tidak ditemukan`);
      }
      return localProjectSummary(local);
    }
    if (!isOwnerUser(user)) throw new Error(`Proyek "${id}" tidak ditemukan`);
    return staticSummary(id);
  },
  create: async (data) => {
    const r = await apiFetch('POST', '/api/projects', data);
    if (r && isJsonRes(r)) return j(r);
    const user = getCurrentUser();
    const lyrics = Array.isArray(data.lyrics) ? data.lyrics : parseLyricsLines(data.lyricsText);
    const baseId = kebab(data.title || 'song');
    const existing = await listLocalProjects(user?.id);
    const usedIds = new Set([...(projectsIndex || []).map((x) => x.id), ...existing.map((x) => x.id)]);
    let id = baseId;
    let n = 2;
    while (usedIds.has(id)) id = `${baseId}-${n++}`;
    const start = Number(data.start) || 0;
    const end = Number(data.end) > start ? Number(data.end) : start + 45;
    const now = Date.now();
    const project = {
      id,
      title: String(data.title || 'Tanpa Judul').trim(),
      artist: String(data.artist || '').trim(),
      credit: data.credit || '// made with ♥ by @yourname',
      theme: data.theme || 'neon',
      style: data.style || 'ide-cinema',
      styleRefUrl: data.styleRefUrl || '',
      customTheme: data.customTheme || null,
      language: data.language || 'id',
      ownerId: user?.id || null,
      ownerName: user?.name || '',
      fps: Number(data.fps) || 30,
      width: Number(data.width) || 1080,
      height: Number(data.height) || 1920,
      start,
      end,
      bpm: 120,
      beatOffset: 0,
      lyrics,
      source: 'source.mp3',
      sourceName: data.sourceName || '',
      status: 'pending',
      createdAt: now,
      updatedAt: now,
    };
    const timing = evenTiming(lyrics, Math.max(1, end - start));
    const rec = {id, ownerId: user?.id || 'anon', project, timing, energy: null, vocal: null, sourceBlob: null, clipBlob: null};
    await saveLocalProject(rec);
    return localProjectSummary(rec);
  },
  update: async (id, patch) => {
    const r = await apiFetch('PATCH', `/api/projects/${id}`, patch);
    if (r && isJsonRes(r)) return j(r);
    const rec = await getLocalProject(id);
    if (!rec?.project) throw new Error('Proyek contoh bersifat read-only di mode Vercel. Buat proyek baru untuk mengedit.');
    const next = {...rec.project, updatedAt: Date.now()};
    ['title', 'artist', 'credit', 'theme', 'style', 'styleRefUrl', 'customTheme', 'language', 'start', 'end'].forEach((k) => {
      if (patch[k] !== undefined) next[k] = patch[k];
    });
    if (patch.lyricsText !== undefined) next.lyrics = parseLyricsLines(patch.lyricsText);
    else if (patch.lyrics !== undefined) next.lyrics = patch.lyrics;
    let timing = rec.timing;
    const dur = Math.max(1, (next.end || 60) - (next.start || 0));
    if (!timingMatches(next.lyrics, timing)) timing = evenTiming(next.lyrics, dur);
    if ((patch.start !== undefined || patch.end !== undefined) && rec.sourceBlob) {
      const processed = await processAudioInBrowser(rec.sourceBlob, next.start, next.end, next.fps || 30).catch(() => null);
      if (processed) {
        rec.clipBlob = processed.clipBlob;
        rec.energy = processed.energy;
        rec.vocal = processed.vocal;
      }
    }
    rec.project = next;
    rec.timing = timing;
    await saveLocalProject(rec);
    return localProjectSummary(rec);
  },
  remove: async (id) => {
    const r = await apiFetch('DELETE', `/api/projects/${id}`);
    if (r && isJsonRes(r)) return j(r);
    const rec = await getLocalProject(id);
    if (!rec) throw new Error('Proyek contoh di Vercel tidak bisa dihapus dari galeri bawaan.');
    await deleteLocalProject(id);
    return {ok: true};
  },
  duplicate: async (id) => {
    const r = await apiFetch('POST', `/api/projects/${id}/duplicate`);
    if (r && isJsonRes(r)) return j(r);
    const rec = await getLocalProject(id);
    if (!rec?.project) throw new Error('Fitur duplikat proyek bawaan memerlukan server studio lokal.');
    const user = getCurrentUser();
    const existing = await listLocalProjects(user?.id);
    const usedIds = new Set([...(projectsIndex || []).map((x) => x.id), ...existing.map((x) => x.id)]);
    let nid = `${rec.id}-salinan`;
    let n = 2;
    while (usedIds.has(nid)) nid = `${rec.id}-salinan-${n++}`;
    const now = Date.now();
    const cloned = {
      ...rec,
      id: nid,
      ownerId: user?.id || rec.ownerId || 'anon',
      project: {
        ...rec.project,
        id: nid,
        title: `${rec.project.title} (salinan)`,
        ownerId: user?.id || rec.ownerId || null,
        ownerName: user?.name || rec.project.ownerName || '',
        createdAt: now,
        updatedAt: now,
      },
    };
    await saveLocalProject(cloned);
    return localProjectSummary(cloned);
  },
  analyze: async (id, opts) => {
    const r = await apiFetch('POST', `/api/projects/${id}/analyze`, opts || {});
    if (r && isJsonRes(r)) return j(r);
    const rec = await getLocalProject(id);
    if (!rec?.project) throw new Error('Analisis ulang proyek bawaan memerlukan server studio lokal.');
    const start = Number(rec.project.start) || 0;
    const end = Number(rec.project.end) || start + 45;
    const fps = rec.project.fps || 30;
    const t0 = performance.now();
    const processed = await processAudioInBrowser(rec.sourceBlob || rec.clipBlob, start, end, fps);
    if (processed) {
      rec.clipBlob = processed.clipBlob;
      rec.energy = processed.energy;
      rec.vocal = processed.vocal;
      rec.project.end = start + processed.duration;
    }
    const dur = Math.max(1, (rec.project.end || 60) - start);
    if (!timingMatches(rec.project.lyrics, rec.timing)) {
      rec.timing = evenTiming(rec.project.lyrics, dur);
    }
    const totalWords = cleanLyrics(rec.project.lyrics).reduce((a, l) => a + splitWords(l.text).length, 0);
    rec.project.status = 'ready';
    rec.project.clip = 'clip.wav';
    rec.project.updatedAt = Date.now();
    rec.project.analysis = {
      at: Date.now(),
      seconds: Math.round((performance.now() - t0) / 100) / 10,
      separation: 'browser-audio',
      whisperModel: 'browser-sync',
      matchedWords: totalWords,
      totalWords,
    };
    await saveLocalProject(rec);
    return {state: 'done', progress: 1, step: 'Selesai di browser'};
  },
  job: async (id) => {
    const r = await apiFetch('GET', `/api/projects/${id}/job`);
    if (r && isJsonRes(r)) return j(r);
    const rec = await getLocalProject(id);
    if (rec?.project) return {state: 'done', progress: 1, step: 'Selesai di browser', status: rec.project.status || 'ready'};
    throw new Error('Server studio lokal tidak aktif.');
  },
  cancelJob: (id) => json('POST', `/api/projects/${id}/job/cancel`),
  timing: async (id) => {
    const r = await apiFetch('GET', `/api/projects/${id}/timing`);
    if (r && r.ok && isJsonRes(r)) return r.json();
    const rec = await getLocalProject(id);
    if (rec?.timing) return rec.timing;
    const sr = await fetch(`/projects/${id}/timing.json`).catch(() => null);
    return sr && sr.ok && isJsonRes(sr) ? sr.json() : [];
  },
  saveTiming: async (id, timing) => {
    const r = await apiFetch('POST', `/api/projects/${id}/timing`, {timing});
    if (r && isJsonRes(r)) return j(r);
    const rec = await getLocalProject(id);
    if (!rec?.project) throw new Error('Menyimpan timing proyek bawaan memerlukan server studio lokal.');
    rec.timing = timing;
    rec.project.updatedAt = Date.now();
    await saveLocalProject(rec);
    return {ok: true};
  },
  still: (id, frame) => json('POST', `/api/projects/${id}/still`, {frame}),
  // ---- autentikasi (server lokal atau fallback localStorage di Vercel)
  authMe: async () => {
    const token = localStorage.getItem('ls_auth_token') || '';
    if (!token) return {user: null};
    const r = await fetch('/api/auth/me', {headers: {Authorization: `Bearer ${token}`}}).catch(() => null);
    if (r && r.ok && isJsonRes(r)) return r.json();
    const s = localStorage.getItem('ls_auth_user');
    return {user: s ? JSON.parse(s) : null};
  },
  authRegister: async ({name, email, password}) => {
    const r = await fetch('/api/auth/register', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({name, email, password}),
    }).catch(() => null);
    if (r && isJsonRes(r)) {
      const res = await j(r);
      localStorage.setItem('ls_auth_token', res.token);
      localStorage.setItem('ls_auth_user', JSON.stringify(res.user));
      return res;
    }
    return localAuthRegister({name, email, password});
  },
  authLogin: async ({email, password}) => {
    const r = await fetch('/api/auth/login', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({email, password}),
    }).catch(() => null);
    if (r && isJsonRes(r)) {
      const res = await j(r);
      localStorage.setItem('ls_auth_token', res.token);
      localStorage.setItem('ls_auth_user', JSON.stringify(res.user));
      return res;
    }
    return localAuthLogin({email, password});
  },
  authLogout: async () => {
    const token = localStorage.getItem('ls_auth_token') || '';
    localStorage.removeItem('ls_auth_token');
    localStorage.removeItem('ls_auth_user');
    if (token) await fetch('/api/auth/logout', {method: 'POST', headers: {Authorization: `Bearer ${token}`}}).catch(() => null);
    return {ok: true};
  },
  renders: async () => {
    const r = await fetch('/api/renders').catch(() => null);
    if (r && r.ok && isJsonRes(r)) return r.json();
    return [];
  },
  render: (id, opts) => json('POST', '/api/renders', {id, ...opts}),
  cancelRender: (rid) => json('POST', `/api/renders/${rid}/cancel`),
  clearRenders: () => json('POST', '/api/renders/clear'),
  open: (file) => json('POST', '/api/open', {file}),
  downloadVideo: (file) => {
    const name = String(file || '').replace(/^out[\\/]/, '');
    const a = document.createElement('a');
    a.href = `/api/out/${encodeURIComponent(name)}?t=${Date.now()}`;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  },
  // ambil audio dari link (YouTube/TikTok/…) → MP3 di server
  fetchLink: (url) => json('POST', '/api/fetch', {url}),
  fetchState: (token) => fetch(`/api/fetch/${token}`).then(j),
  cancelFetch: (token) => json('POST', `/api/fetch/${token}/cancel`),
  analyzeStyle: (url) => json('POST', '/api/style-analyze', {url}),
  uploadStyle: async (file) => {
    const r = await fetch('/api/style-analyze/upload', {
      method: 'PUT',
      headers: {'x-filename': encodeURIComponent(file.name || 'sample.mp4')},
      body: file,
    });
    return j(r);
  },
  styleState: (token) => fetch(`/api/style-analyze/${token}`).then(j),
  cancelStyle: (token) => json('POST', `/api/style-analyze/${token}/cancel`),
  fetchFile: async (token, name) => {
    const r = await fetch(`/api/fetch/${token}/file`);
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
    return new File([await r.blob()], name || 'audio.mp3', {type: 'audio/mpeg'});
  },
  // unggah audio dengan progres (atau simpan ke IndexedDB jika mode Vercel/browser)
  upload: async (id, file, onProgress) => {
    const rec = await getLocalProject(id);
    if (rec?.project) {
      rec.sourceBlob = file;
      rec.project.sourceName = file.name || rec.project.sourceName || 'audio.mp3';
      rec.project.updatedAt = Date.now();
      await saveLocalProject(rec);
      onProgress?.(1);
      return {ok: true};
    }
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open('PUT', `/api/projects/${id}/audio`);
      const tok = getToken();
      if (tok) x.setRequestHeader('Authorization', `Bearer ${tok}`);
      x.setRequestHeader('x-filename', encodeURIComponent(file.name));
      x.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
      x.onload = () => {
        let body = {};
        try {
          body = JSON.parse(x.responseText);
        } catch {}
        x.status < 300 ? resolve(body) : reject(new Error(body.error || `HTTP ${x.status}`));
      };
      x.onerror = () => reject(new Error('Unggah gagal'));
      x.send(file);
    });
  },
};

export const fmt = (t) => {
  if (!Number.isFinite(t)) return '–';
  const m = Math.floor(t / 60);
  return `${m}:${(t - m * 60).toFixed(2).padStart(5, '0')}`;
};
export const fmtShort = (t) => {
  if (!Number.isFinite(t)) return '–';
  const m = Math.floor(t / 60);
  return `${m}:${String(Math.floor(t - m * 60)).padStart(2, '0')}`;
};
export const parseTime = (v) => {
  const s = String(v ?? '').trim();
  if (!s) return NaN;
  const parts = s.split(':').map(Number);
  if (parts.some((x) => !Number.isFinite(x))) return NaN;
  return parts.reduce((acc, x) => acc * 60 + x, 0);
};
export const ago = (ms) => {
  if (!ms) return '';
  const s = (Date.now() - ms) / 1000;
  if (s < 60) return 'baru saja';
  if (s < 3600) return `${Math.floor(s / 60)} menit lalu`;
  if (s < 86400) return `${Math.floor(s / 3600)} jam lalu`;
  return `${Math.floor(s / 86400)} hari lalu`;
};
export const mb = (b) => `${(b / 1024 / 1024).toFixed(1)} MB`;
export const lyricsToText = (lyrics) => (lyrics || []).map((l) => `${l.big ? '! ' : ''}${l.text}`).join('\n');
