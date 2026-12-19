// Klien API studio (server = plugin di vite.config.js → studio/core.mjs)
import projectsIndex from '../src/projects.json';
import { cleanLyrics, evenTiming, kebab, splitWords, timingMatches } from '../src/engine/model';
import {
  getLocalProject,
  listLocalProjects,
  localProjectSummary,
  processAudioInBrowser,
} from '../src/engine/localStore';
import { cancelCloudFetch, cloudFetchState, isCloudFetch, startCloudFetch, takeCloudFile } from './cloudFetch';
import { cancelCloudRender, clearCloudRenders, cloudRenders, hasCurrentRender, markChanged, readyVideo, renderedVideo, startCloudRender } from './cloudRender';
import { loadProject } from '../src/engine/loadProject';
import { StudioOffline, alignJob, cancelAlign, startAlign } from './studioBridge';
import { adoptOldAccount, listCloud, pullProject, removeProject, saveProject, uploadVideo, videoUrl } from './cloud';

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
  return tok ? { ...extra, Authorization: `Bearer ${tok}` } : extra;
};
const parseLyricsLines = (text) =>
  String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => (l.startsWith('! ') ? { text: l.slice(2).trim(), big: true } : { text: l }));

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
    headers: authHeaders(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => null);
const json = (method, url, body) =>
  fetch(url, {
    method,
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: body === undefined ? undefined : JSON.stringify(body),
  }).then(j);

const staticSummary = async (id) => {
  const r = await fetch(`/projects/${id}/project.json`);
  if (!r.ok || !isJsonRes(r)) throw new Error(`Proyek "${id}" tidak ditemukan`);
  const p = await r.json();
  const clipName = p.clip || 'clip.mp3';
  const clipRes = await fetch(`/projects/${id}/${clipName}`, { method: 'HEAD' }).catch(() => null);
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

// MP4 di cloud → bentuk `output` yang dipakai galeri & editor.
const withVideo = (p, files) => {
  const v = files.find((f) => f.projectId === p.id && f.kind === 'video');
  return v ? { ...p, output: { file: v.name, size: v.size, at: v.at, fresh: v.at >= (p.updatedAt || 0), cloudId: p.id } } : p;
};

const authRequest = async (action, body) => {
  const r = await fetch(`/api/auth/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => null);
  if (!r) throw new Error('Tidak bisa terhubung ke server. Periksa koneksi internet.');
  // Jangan diam-diam membuat akun di browser: akun harus benar-benar tersimpan di server.
  if (!isJsonRes(r)) throw new Error(`Server akun bermasalah (HTTP ${r.status})`);
  const res = await j(r);
  localStorage.setItem('ls_auth_token', res.token);
  localStorage.setItem('ls_auth_user', JSON.stringify(res.user));
  await adoptOldAccount(res.user).catch(() => null);
  return res;
};

// Siapkan MP4 di latar supaya "Simpan" langsung mengunduh: segera setelah Perbaiki,
// atau setelah pengguna berhenti mengedit sejenak. Gagal/studio mati → diam saja, Simpan tetap bisa merender.
const autoTimers = new Map();
const AUTO_IDLE_MS = 45000;
const projectChanged = (id, delay = AUTO_IDLE_MS) => {
  markChanged(id);
  clearTimeout(autoTimers.get(id));
  autoTimers.set(
    id,
    setTimeout(async () => {
      const rec = await getLocalProject(id);
      const model = rec?.project?.analysis?.whisperModel;
      if (!rec?.clipBlob || !model || model === 'browser-sync' || rec.ownerId !== getCurrentUser()?.id) return;
      if (!timingMatches(rec.project.lyrics, rec.timing) || alignJob(id)?.state === 'running' || hasCurrentRender(id)) return;
      await api.render(id, { crf: 18, auto: true }).catch(() => null);
      window.dispatchEvent(new Event('ls-renders'));
    }, delay),
  );
};

// Dengarkan lagunya lewat Whisper di studio lokal, lalu simpan timing per kata ke proyek cloud.
const alignWithStudio = async (rec, opts) => {
  const { project } = rec;
  const start = Number(project.start) || 0;
  const len = project.end - start;
  // Versi lama situs menandai semua proyek "id"; biarkan Whisper mengenali bahasanya sendiri.
  const language = project.language === 'id' && project.analysis?.whisperModel === 'browser-sync' ? '' : project.language;
  const full = rec.sourceBlob;
  const same = (p) => p.start === project.start && p.end === project.end && JSON.stringify(p.lyrics) === JSON.stringify(project.lyrics);
  return startAlign(
    rec.id,
    {
      audio: full || rec.clipBlob,
      name: full ? project.sourceName : rec.clipBlob.type === 'audio/mpeg' ? 'clip.mp3' : 'clip.wav',
      start: full ? start : 0,
      end: full ? project.end : len,
      lyrics: project.lyrics,
      fps: project.fps,
      language,
      model: opts?.model,
    },
    async (out) => {
      const cur = await getLocalProject(rec.id);
      if (!cur?.project || !same(cur.project)) throw new Error('Lirik atau potongan lagu berubah saat analisis berjalan. Klik Perbaiki lagi.');
      if (!timingMatches(cur.project.lyrics, out.timing)) throw new Error('Hasil analisis tidak cocok dengan lirik.');
      const { timing, energy, vocal, clipBlob, bpm, beatOffset, analysis } = out;
      await saveProject({
        ...cur,
        timing,
        energy,
        vocal,
        clipBlob,
        project: { ...cur.project, language, bpm, beatOffset, analysis, clip: 'clip.mp3', status: 'ready', updatedAt: Date.now() },
      });
      projectChanged(rec.id, 3000);
    },
  );
};

export const api = {
  env: async () => {
    const r = await fetch('/api/env').catch(() => null);
    if (r && r.ok && isJsonRes(r)) return r.json();
    return { node: 'vercel-static', modules: {}, readonly: true };
  },
  projects: async () => {
    const r = await apiFetch('GET', '/api/projects');
    if (r && r.ok && isJsonRes(r)) return r.json();
    const user = getCurrentUser();
    const cloud = await listCloud().catch((e) => {
      window.dispatchEvent(new CustomEvent('ls-cloud-error', { detail: e.message }));
      return { projects: [], files: [] };
    });
    const localRows = await listLocalProjects(user?.id);
    const mine = new Map(localRows.map((rec) => [rec.id, localProjectSummary(rec)]).filter(([, p]) => p));
    cloud.projects.forEach((r) => {
      if ((mine.get(r.id)?.updatedAt || 0) >= r.updatedAt) return;
      const has = (kind) => cloud.files.some((f) => f.projectId === r.id && f.kind === kind);
      mine.set(r.id, localProjectSummary({ project: r.project, timing: r.timing, sourceBlob: has('source'), clipBlob: has('clip') }));
    });
    const localSummaries = [...mine.values()].map((p) => withVideo(p, cloud.files));
    if (!isOwnerUser(user)) return localSummaries.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    const list = await Promise.all((projectsIndex || []).map((x) => staticSummary(x.id).catch(() => null)));
    const byId = new Map(list.filter(Boolean).map((p) => [p.id, withVideo(p, cloud.files)]));
    localSummaries.forEach((p) => byId.set(p.id, p));
    return Array.from(byId.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  },
  project: async (id) => {
    const r = await apiFetch('GET', `/api/projects/${id}`);
    if (r && isJsonRes(r)) return j(r);
    const user = getCurrentUser();
    const local = await pullProject(id).catch((e) => {
      if (isOwnerUser(user)) return null;
      throw e;
    });
    if (!local && !isOwnerUser(user)) throw new Error(`Proyek "${id}" tidak ditemukan`);
    const files = await listCloud().then((c) => c.files, () => []);
    const p = local ? { ...localProjectSummary(local), job: alignJob(id) } : await staticSummary(id);
    return withVideo(p, files);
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
    while (usedIds.has(id) || (await getLocalProject(id))) id = `${baseId}-${n++}`;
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
      language: data.language || '',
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
    const rec = { id, ownerId: user?.id || 'anon', project, timing, energy: null, vocal: null, sourceBlob: null, clipBlob: null };
    await saveProject(rec);
    return localProjectSummary(rec);
  },
  update: async (id, patch) => {
    const r = await apiFetch('PATCH', `/api/projects/${id}`, patch);
    if (r && isJsonRes(r)) return j(r);
    const rec = await getLocalProject(id);
    if (!rec?.project) throw new Error('Proyek contoh bersifat read-only di mode Vercel. Buat proyek baru untuk mengedit.');
    const next = { ...rec.project, updatedAt: Date.now() };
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
    await saveProject(rec);
    projectChanged(id);
    return localProjectSummary(rec);
  },
  remove: async (id) => {
    const r = await apiFetch('DELETE', `/api/projects/${id}`);
    if (r && isJsonRes(r)) return j(r);
    if ((projectsIndex || []).some((x) => x.id === id) && !(await getLocalProject(id))) {
      throw new Error('Proyek contoh di Vercel tidak bisa dihapus dari galeri bawaan.');
    }
    clearTimeout(autoTimers.get(id));
    markChanged(id);
    await removeProject(id);
    return { ok: true };
  },
  duplicate: async (id) => {
    const r = await apiFetch('POST', `/api/projects/${id}/duplicate`);
    if (r && isJsonRes(r)) return j(r);
    const rec = await pullProject(id);
    if (!rec?.project) throw new Error('Fitur duplikat proyek bawaan memerlukan server studio lokal.');
    const user = getCurrentUser();
    const existing = await listLocalProjects(user?.id);
    const usedIds = new Set([...(projectsIndex || []).map((x) => x.id), ...existing.map((x) => x.id)]);
    let nid = `${rec.id}-salinan`;
    let n = 2;
    while (usedIds.has(nid) || (await getLocalProject(nid))) nid = `${rec.id}-salinan-${n++}`;
    const now = Date.now();
    const cloned = {
      ...rec,
      sent: null,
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
    await saveProject(cloned);
    return localProjectSummary(cloned);
  },
  analyze: async (id, opts) => {
    const r = await apiFetch('POST', `/api/projects/${id}/analyze`, opts || {});
    if (r && isJsonRes(r)) return j(r);
    const rec = await getLocalProject(id);
    if (!rec?.project) throw new Error('Analisis ulang proyek bawaan memerlukan server studio lokal.');
    const firstTime = !rec.clipBlob;
    const start = Number(rec.project.start) || 0;
    const end = Number(rec.project.end) || start + 45;
    const fps = rec.project.fps || 30;
    const t0 = performance.now();
    // Pertama kali: siapkan klip & timing rata dulu supaya proyek langsung bisa dibuka.
    const processed = firstTime ? await processAudioInBrowser(rec.sourceBlob, start, end, fps) : null;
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
    if (!firstTime) return alignWithStudio(rec, opts);
    const totalWords = cleanLyrics(rec.project.lyrics).reduce((a, l) => a + splitWords(l.text).length, 0);
    rec.project.status = 'ready';
    rec.project.clip = 'clip.wav';
    rec.project.updatedAt = Date.now();
    rec.project.analysis = {
      at: Date.now(),
      seconds: Math.round((performance.now() - t0) / 100) / 10,
      separation: 'browser-audio',
      whisperModel: 'browser-sync',
      matchedWords: 0,
      totalWords,
    };
    await saveProject(rec);
    return alignWithStudio(rec, opts).catch((e) => {
      const why = e instanceof StudioOffline ? 'Jalankan "npm run studio" di komputer ini, lalu klik Perbaiki.' : e.message;
      window.dispatchEvent(new CustomEvent('ls-cloud-error', { detail: `Timing lirik baru dibagi rata, belum mengikuti lagu. ${why}` }));
      return { state: 'done', pct: 100, msg: 'Timing dibagi rata' };
    });
  },
  job: async (id) => {
    const r = await apiFetch('GET', `/api/projects/${id}/job`);
    if (r && isJsonRes(r)) return j(r);
    if (alignJob(id)) return alignJob(id);
    const rec = await getLocalProject(id);
    if (rec?.project) return { state: 'done', progress: 1, step: 'Selesai di browser', status: rec.project.status || 'ready' };
    throw new Error('Server studio lokal tidak aktif.');
  },
  cancelJob: async (id) => (alignJob(id) ? cancelAlign(id) : json('POST', `/api/projects/${id}/job/cancel`)),
  timing: async (id) => {
    const r = await apiFetch('GET', `/api/projects/${id}/timing`);
    if (r && r.ok && isJsonRes(r)) return r.json();
    const rec = await getLocalProject(id);
    if (rec?.timing) return rec.timing;
    const sr = await fetch(`/projects/${id}/timing.json`).catch(() => null);
    return sr && sr.ok && isJsonRes(sr) ? sr.json() : [];
  },
  saveTiming: async (id, timing) => {
    const r = await apiFetch('POST', `/api/projects/${id}/timing`, { timing });
    if (r && isJsonRes(r)) return j(r);
    const rec = await getLocalProject(id);
    if (!rec?.project) throw new Error('Menyimpan timing proyek bawaan memerlukan server studio lokal.');
    if (JSON.stringify(rec.timing) === JSON.stringify(timing)) return { ok: true }; // tanpa perubahan: MP4 lama tetap berlaku
    rec.timing = timing;
    rec.project.updatedAt = Date.now();
    await saveProject(rec);
    projectChanged(id);
    return { ok: true };
  },
  still: (id, frame) => json('POST', `/api/projects/${id}/still`, { frame }),
  // ---- autentikasi (studio lokal: file .studio · Vercel: database Neon)
  authMe: async () => {
    const token = localStorage.getItem('ls_auth_token') || '';
    if (!token) return { user: null };
    const r = await fetch('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } }).catch(() => null);
    if (r && r.ok && isJsonRes(r)) return r.json();
    const s = localStorage.getItem('ls_auth_user');
    return { user: s ? JSON.parse(s) : null };
  },
  authRegister: (body) => authRequest('register', body),
  authLogin: (body) => authRequest('login', body),
  authLogout: async () => {
    const token = localStorage.getItem('ls_auth_token') || '';
    localStorage.removeItem('ls_auth_token');
    localStorage.removeItem('ls_auth_user');
    if (token) await fetch('/api/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).catch(() => null);
    return { ok: true };
  },
  renders: async () => {
    const r = await fetch('/api/renders').catch(() => null);
    if (r && r.ok && isJsonRes(r)) return r.json();
    return cloudRenders();
  },
  render: async (id, opts) => {
    const r = await apiFetch('POST', '/api/renders', { id, ...opts });
    if (r && isJsonRes(r)) return j(r);
    clearTimeout(autoTimers.get(id));
    const owner = getCurrentUser()?.id;
    const data = await loadProject(id, String(Date.now()));
    return startCloudRender(data, opts || {}, (video) =>
      getCurrentUser()?.id === owner &&
      uploadVideo(id, video).catch((e) =>
        window.dispatchEvent(new CustomEvent('ls-cloud-error', { detail: `MP4 terunduh, tetapi gagal disimpan ke cloud: ${e.message}` })),
      ),
    );
  },
  readyVideo,
  cancelRender: async (rid) => (await cancelCloudRender(rid)) || json('POST', `/api/renders/${rid}/cancel`),
  clearRenders: async () => {
    const r = await apiFetch('POST', '/api/renders/clear');
    return r && isJsonRes(r) ? j(r) : clearCloudRenders();
  },
  open: (file) => json('POST', '/api/open', { file }),
  uploadVideo,
  // unduh MP4 yang tersimpan di cloud
  downloadCloudVideo: async (id) => {
    const a = document.createElement('a');
    a.href = await videoUrl(id);
    document.body.appendChild(a);
    a.click();
    a.remove();
  },
  downloadVideo: (file) => {
    const name = String(file || '').replace(/^out[\\/]/, '');
    const video = renderedVideo(name);
    const a = document.createElement('a');
    a.href = video ? URL.createObjectURL(video) : `/api/out/${encodeURIComponent(name)}?t=${Date.now()}`;
    if (video) setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  },
  // ambil audio dari link (YouTube/TikTok/…): studio lokal → MP3, Vercel → /api/fetch-audio
  fetchLink: async (url) => {
    const r = await apiFetch('POST', '/api/fetch', { url });
    if (!r) throw new Error('Tidak bisa terhubung ke server.');
    if (!isJsonRes(r)) return startCloudFetch(url, authHeaders());
    return j(r);
  },
  fetchState: async (token) => (isCloudFetch(token) ? cloudFetchState(token) : fetch(`/api/fetch/${token}`).then(j)),
  cancelFetch: async (token) => (isCloudFetch(token) ? cancelCloudFetch(token) : json('POST', `/api/fetch/${token}/cancel`)),
  analyzeStyle: (url) => json('POST', '/api/style-analyze', { url }),
  uploadStyle: async (file) => {
    const r = await fetch('/api/style-analyze/upload', {
      method: 'PUT',
      headers: { 'x-filename': encodeURIComponent(file.name || 'sample.mp4') },
      body: file,
    });
    return j(r);
  },
  styleState: (token) => fetch(`/api/style-analyze/${token}`).then(j),
  cancelStyle: (token) => json('POST', `/api/style-analyze/${token}/cancel`),
  fetchFile: async (token, name) => {
    if (isCloudFetch(token)) return takeCloudFile(token);
    const r = await fetch(`/api/fetch/${token}/file`);
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
    return new File([await r.blob()], name || 'audio.mp3', { type: 'audio/mpeg' });
  },
  // unggah audio dengan progres (atau simpan ke IndexedDB jika mode Vercel/browser)
  upload: async (id, file, onProgress) => {
    const rec = await getLocalProject(id);
    if (rec?.project) {
      rec.sourceBlob = file;
      rec.project.sourceName = file.name || rec.project.sourceName || 'audio.mp3';
      rec.project.updatedAt = Date.now();
      await saveProject(rec);
      onProgress?.(1);
      return { ok: true };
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
        } catch { }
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
