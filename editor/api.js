// Klien API studio (server = plugin di vite.config.js → studio/core.mjs)
import projectsIndex from '../src/projects.json';

const isJsonRes = (r) => (r.headers.get('content-type') || '').includes('application/json');
const isHtmlRes = (r) => (r.headers.get('content-type') || '').includes('text/html');
const j = async (r) => {
  if (!isJsonRes(r)) {
    throw new Error('Fitur ini memerlukan server studio lokal (jalankan "npm run studio" di komputer).');
  }
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`);
  return body;
};
const json = (method, url, body) =>
  fetch(url, {method, headers: {'Content-Type': 'application/json'}, body: body === undefined ? undefined : JSON.stringify(body)}).then(j);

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
    const r = await fetch('/api/projects').catch(() => null);
    if (r && r.ok && isJsonRes(r)) return r.json();
    const list = await Promise.all((projectsIndex || []).map((x) => staticSummary(x.id).catch(() => null)));
    return list.filter(Boolean);
  },
  project: async (id) => {
    const r = await fetch(`/api/projects/${id}`).catch(() => null);
    if (r && isJsonRes(r)) return j(r);
    return staticSummary(id);
  },
  create: (data) => json('POST', '/api/projects', data),
  update: (id, patch) => json('PATCH', `/api/projects/${id}`, patch),
  remove: (id) => json('DELETE', `/api/projects/${id}`),
  duplicate: (id) => json('POST', `/api/projects/${id}/duplicate`),
  analyze: (id, opts) => json('POST', `/api/projects/${id}/analyze`, opts || {}),
  job: (id) => fetch(`/api/projects/${id}/job`).then(j),
  cancelJob: (id) => json('POST', `/api/projects/${id}/job/cancel`),
  timing: async (id) => {
    const r = await fetch(`/api/projects/${id}/timing`).catch(() => null);
    if (r && r.ok && isJsonRes(r)) return r.json();
    const sr = await fetch(`/projects/${id}/timing.json`);
    return sr.ok && isJsonRes(sr) ? sr.json() : [];
  },
  saveTiming: (id, timing) => json('POST', `/api/projects/${id}/timing`, {timing}),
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
  // unggah audio dengan progres
  upload: (id, file, onProgress) =>
    new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open('PUT', `/api/projects/${id}/audio`);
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
    }),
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
