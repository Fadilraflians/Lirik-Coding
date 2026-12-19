import { staticFile } from 'remotion';
import { getLocalProject } from './localStore';

const blobUrlCache = new Map();
const getAudioBlobUrl = (id, blob, stamp) => {
  if (!blob || typeof URL === 'undefined') return null;
  const prev = blobUrlCache.get(id);
  if (prev && prev.stamp === stamp && prev.blob === blob) return prev.url;
  if (prev) URL.revokeObjectURL(prev.url);
  const url = URL.createObjectURL(blob);
  blobUrlCache.set(id, { stamp, blob, url });
  return url;
};

// Memuat data satu proyek dari IndexedDB browser atau public/projects/<id>/ (dipakai Remotion & editor).
export const loadProject = async (id, bust = '') => {
  const local = await getLocalProject(id);
  if (local?.project) {
    const blob = local.clipBlob || local.sourceBlob || null;
    const audioUrl = getAudioBlobUrl(id, blob, local.project.updatedAt || bust || 0);
    return {
      project: local.project,
      timing: local.timing || null,
      energy: local.energy || null,
      vocal: local.vocal || null,
      audioUrl,
    };
  }
  const base = staticFile(`projects/${id}`);
  const q = bust ? `?v=${bust}` : '';
  const get = async (file, optional) => {
    const r = await fetch(`${base}/${file}${q}`);
    const html = (r.headers.get('content-type') || '').includes('text/html');
    if (!r.ok || html) {
      if (optional) return null;
      throw new Error(`Tidak bisa memuat ${file} untuk proyek "${id}"`);
    }
    return r.json();
  };
  const project = await get('project.json');
  const [timing, energy, vocal] = await Promise.all([get('timing.json', true), get('energy.json', true), get('vocal.json', true)]);
  // klip audio dibuat oleh analisis (studio/analyze.py)
  const audioUrl = project.clip || project.status === 'ready' ? `${base}/${project.clip || 'clip.mp3'}${q}` : null;
  return { project, timing, energy, vocal, audioUrl };
};
