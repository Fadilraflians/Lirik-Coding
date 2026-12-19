// Penyimpanan proyek & audio lokal di browser (IndexedDB) agar setiap akun baru
// bisa membuat, mengedit, dan memutar video sendiri di Vercel / mode browser.

const DB_NAME = 'lyric-studio-db';
const DB_VERSION = 1;
const STORE = 'projects';

const hasIdb = () => typeof indexedDB !== 'undefined';

const openDb = () =>
  new Promise((resolve, reject) => {
    if (!hasIdb()) return resolve(null);
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const os = db.createObjectStore(STORE, {keyPath: 'id'});
        os.createIndex('ownerId', 'ownerId', {unique: false});
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

const txRun = async (mode, fn) => {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const store = tx.objectStore(STORE);
    let out;
    try {
      out = fn(store);
    } catch (e) {
      reject(e);
      return;
    }
    tx.oncomplete = () => resolve(out && 'result' in out ? out.result : out);
    tx.onerror = () => reject(tx.error);
  });
};

export const getLocalProject = async (id) => {
  if (!id || !hasIdb()) return null;
  return txRun('readonly', (s) => s.get(id)).catch(() => null);
};

export const saveLocalProject = async (record) => {
  if (!record?.id || !hasIdb()) return record;
  await txRun('readwrite', (s) => s.put(record));
  return record;
};

// Ubah satu rekaman secara atomik (baca + tulis dalam satu transaksi).
export const patchLocalProject = async (id, fn) => {
  if (!id || !hasIdb()) return;
  await txRun('readwrite', (s) => {
    const req = s.get(id);
    req.onsuccess = () => {
      const next = req.result && fn(req.result);
      if (next) s.put(next);
    };
  });
};

export const deleteLocalProject = async (id) => {
  if (!id || !hasIdb()) return;
  await txRun('readwrite', (s) => s.delete(id)).catch(() => null);
};

export const listLocalProjects = async (ownerId) => {
  if (!ownerId || !hasIdb()) return [];
  const rows = await txRun('readonly', (s) => s.index('ownerId').getAll(ownerId)).catch(() => []);
  return (rows || []).sort((a, b) => (b.project?.updatedAt || 0) - (a.project?.updatedAt || 0));
};

import {cleanLyrics, splitWords, timingMatches} from './model';

export const localProjectSummary = (rec) => {
  if (!rec?.project) return null;
  const p = rec.project;
  const fps = p.fps || 30;
  const ls = cleanLyrics(p.lyrics);
  const lines = ls.length;
  const words = ls.reduce((a, l) => a + splitWords(l.text).length, 0);
  const hasClip = !!rec.clipBlob;
  const timingOk = timingMatches(p.lyrics, rec.timing);
  return {
    ...p,
    fps,
    lines,
    words,
    hasSource: !!rec.sourceBlob,
    hasClip,
    timingOk,
    stale: hasClip && !timingOk,
    job: null,
    output: null,
    localOnly: true,
  };
};

// Encode mono Float32Array ke WAV 16-bit Blob (untuk diputar <Audio> di browser).
const encodeMonoWav = (samples, sampleRate) => {
  const len = samples.length;
  const buf = new ArrayBuffer(44 + len * 2);
  const view = new DataView(buf);
  const writeStr = (off, s) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + len * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, len * 2, true);
  let off = 44;
  for (let i = 0; i < len; i++, off += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buf], {type: 'audio/wav'});
};

const r3 = (x) => Math.round(x * 1000) / 1000;
const r2 = (x) => Math.round(x * 100) / 100;

// Potong audio [start..end] dan hitung energi/vokal langsung di browser (tanpa Python server).
export const processAudioInBrowser = async (fileOrBlob, start = 0, end = 0, fps = 30) => {
  const Ctx = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
  if (!Ctx || !fileOrBlob) return null;
  const ctx = new Ctx();
  try {
    const ab = await fileOrBlob.arrayBuffer();
    const decoded = await ctx.decodeAudioData(ab);
    const sr = decoded.sampleRate;
    const t0 = Math.max(0, Number(start) || 0);
    const t1 = Math.min(decoded.duration, Number(end) > t0 ? Number(end) : decoded.duration);
    const i0 = Math.floor(t0 * sr);
    const i1 = Math.max(i0 + sr, Math.floor(t1 * sr));
    const nSrc = i1 - i0;

    // Campur ke mono + downsample ke ~22050 Hz agar hemat memori IndexedDB & cepat di-render.
    const targetSr = sr > 24000 ? Math.round(sr / 2) : sr;
    const step = sr / targetSr;
    const nOut = Math.max(1, Math.floor(nSrc / step));
    const mono = new Float32Array(nOut);
    const chCount = decoded.numberOfChannels || 1;
    const channels = [];
    for (let c = 0; c < chCount; c++) channels.push(decoded.getChannelData(c));
    for (let i = 0; i < nOut; i++) {
      const idx = Math.min(decoded.length - 1, i0 + Math.floor(i * step));
      let sum = 0;
      for (let c = 0; c < chCount; c++) sum += channels[c][idx];
      mono[i] = sum / chCount;
    }

    const dur = nOut / targetSr;
    const frames = Math.max(1, Math.round(dur * fps));
    const spf = nOut / frames;
    const bass = [];
    const mid = [];
    const high = [];
    const spec = [];
    let maxRms = 1e-4;
    const rawRms = new Float32Array(frames);
    const rawZcr = new Float32Array(frames);

    for (let f = 0; f < frames; f++) {
      const a = Math.floor(f * spf);
      const b = Math.min(nOut, Math.floor((f + 1) * spf));
      let sq = 0;
      let zc = 0;
      let prev = mono[a] || 0;
      for (let i = a; i < b; i++) {
        const v = mono[i];
        sq += v * v;
        if ((v >= 0 && prev < 0) || (v < 0 && prev >= 0)) zc++;
        prev = v;
      }
      const n = Math.max(1, b - a);
      const rms = Math.sqrt(sq / n);
      rawRms[f] = rms;
      rawZcr[f] = Math.min(1, zc / n / 0.25);
      if (rms > maxRms) maxRms = rms;
    }

    for (let f = 0; f < frames; f++) {
      const e = Math.min(1, rawRms[f] / (maxRms * 0.85));
      const z = rawZcr[f];
      const bv = r3(Math.min(1, e * (1.05 - z * 0.35)));
      const mv = r3(Math.min(1, e * (0.7 + z * 0.35)));
      const hv = r3(Math.min(1, e * (0.35 + z * 0.7)));
      bass.push(bv);
      mid.push(mv);
      high.push(hv);
      const row = [];
      for (let band = 0; band < 24; band++) {
        const t = band / 23;
        const w = t < 0.33 ? bv : t < 0.7 ? mv : hv;
        row.push(r2(Math.min(1, Math.max(0, w * (0.85 + 0.15 * Math.sin(f * 0.3 + band))))));
      }
      spec.push(row);
    }

    const hop = 0.01;
    const hopCount = Math.max(1, Math.round(dur / hop));
    const wave = [];
    const activity = [];
    const onsets = [];
    const sph = targetSr * hop;
    for (let h = 0; h < hopCount; h++) {
      const a = Math.floor(h * sph);
      const b = Math.min(nOut, Math.floor((h + 1) * sph));
      let sq = 0;
      for (let i = a; i < b; i++) sq += mono[i] * mono[i];
      const v = Math.min(1, Math.sqrt(sq / Math.max(1, b - a)) / (maxRms * 0.85));
      const vr = r2(v);
      wave.push(vr);
      activity.push(vr > 0.2 ? r2(1 + vr) : r2(vr * 0.2));
      if (h > 2 && vr > 0.32 && vr - wave[h - 1] > 0.18 && (!onsets.length || h * hop - onsets[onsets.length - 1] > 0.12)) {
        onsets.push(r2(h * hop));
      }
    }

    const clipBlob = encodeMonoWav(mono, targetSr);
    return {
      clipBlob,
      duration: r2(dur),
      energy: {fps, frames, bass, mid, high, spec},
      vocal: {hop, wave, onsets, activity},
    };
  } finally {
    await ctx.close().catch(() => {});
  }
};
