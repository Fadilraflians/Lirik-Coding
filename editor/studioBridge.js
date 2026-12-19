// Studio lokal (npm run studio) di komputer pengguna, dipakai situs Vercel untuk pekerjaan
// yang tidak bisa di Vercel: mengambil audio YouTube, menyelaraskan lirik, merender MP4.
const STUDIO = 'http://localhost:5180';

export class StudioOffline extends Error {}

export const askStudio = async (path, init) => {
  let r;
  try {
    r = await fetch(STUDIO + path, init);
  } catch (e) {
    if (e instanceof TypeError) throw new StudioOffline('Studio lokal belum menyala. Jalankan "npm run studio" di komputer ini, lalu klik lagi.');
    throw e;
  }
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `Studio lokal: HTTP ${r.status}`);
  return r;
};
export const postStudio = async (path, body) =>
  (await askStudio(path, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)})).json();

// ---- penyelarasan lirik, satu pekerjaan per proyek
const jobs = new Map();
const view = ({token, ...j}) => ({...j});
export const alignJob = (id) => (jobs.has(id) ? view(jobs.get(id)) : null);

// Melempar StudioOffline bila studio mati; setelah itu berjalan di latar dan memanggil onDone(hasil).
export const startAlign = async (id, {audio, ...input}, onDone) => {
  if (jobs.get(id)?.state === 'running') throw new Error('Penyelarasan sedang berjalan');
  const {token} = await postStudio('/api/align', input);
  const job = {kind: 'analyze', token, state: 'running', pct: 1, msg: 'Mengirim lagu ke studio di komputermu…', error: '', startedAt: Date.now()};
  jobs.set(id, job);
  (async () => {
    try {
      let st = await (await askStudio(`/api/align/${token}/audio`, {method: 'PUT', body: audio})).json();
      while (st.state === 'running') {
        if (job.state !== 'running') return;
        Object.assign(job, {pct: Math.min(99, st.pct), msg: st.msg});
        await new Promise((r) => setTimeout(r, 1000));
        st = await (await askStudio(`/api/align/${token}`)).json();
      }
      if (job.state !== 'running') return;
      if (st.state !== 'done') throw new Error(st.error || 'Analisis gagal');
      const clip = await (await askStudio(`/api/align/${token}/clip`)).blob();
      await onDone({...st.result, clipBlob: new Blob([clip], {type: 'audio/mpeg'})});
      Object.assign(job, {state: 'done', pct: 100, msg: 'Selesai'});
    } catch (e) {
      if (job.state !== 'running') return;
      Object.assign(job, {state: 'error', error: e instanceof StudioOffline ? 'Koneksi ke studio lokal terputus.' : e.message});
    }
  })();
  return view(job);
};
export const cancelAlign = async (id) => {
  const job = jobs.get(id);
  if (job?.state !== 'running') return {ok: true};
  job.state = 'cancelled';
  await postStudio(`/api/align/${job.token}/cancel`, {}).catch(() => null);
  return {ok: true};
};
