import {staticFile} from 'remotion';

// Memuat data satu proyek dari public/projects/<id>/ (dipakai Remotion & editor).
export const loadProject = async (id, bust = '') => {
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
  return {project, timing, energy, vocal, audioUrl};
};
