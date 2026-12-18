// Klien API studio (server = plugin di vite.config.js → studio/core.mjs)
const j = async (r) => {
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`);
  return body;
};
const json = (method, url, body) =>
  fetch(url, {method, headers: {'Content-Type': 'application/json'}, body: body === undefined ? undefined : JSON.stringify(body)}).then(j);

export const api = {
  env: () => fetch('/api/env').then(j),
  projects: () => fetch('/api/projects').then(j),
  project: (id) => fetch(`/api/projects/${id}`).then(j),
  create: (data) => json('POST', '/api/projects', data),
  update: (id, patch) => json('PATCH', `/api/projects/${id}`, patch),
  remove: (id) => json('DELETE', `/api/projects/${id}`),
  duplicate: (id) => json('POST', `/api/projects/${id}/duplicate`),
  analyze: (id, opts) => json('POST', `/api/projects/${id}/analyze`, opts || {}),
  job: (id) => fetch(`/api/projects/${id}/job`).then(j),
  cancelJob: (id) => json('POST', `/api/projects/${id}/job/cancel`),
  timing: (id) => fetch(`/api/projects/${id}/timing`).then(j),
  saveTiming: (id, timing) => json('POST', `/api/projects/${id}/timing`, {timing}),
  still: (id, frame) => json('POST', `/api/projects/${id}/still`, {frame}),
  renders: () => fetch('/api/renders').then(j),
  render: (id, opts) => json('POST', '/api/renders', {id, ...opts}),
  cancelRender: (rid) => json('POST', `/api/renders/${rid}/cancel`),
  clearRenders: () => json('POST', '/api/renders/clear'),
  open: (file) => json('POST', '/api/open', {file}),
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
