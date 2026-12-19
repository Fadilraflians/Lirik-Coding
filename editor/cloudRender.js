// Render MP4 untuk situs Vercel: dikerjakan studio lokal, hasilnya disimpan ke browser & akun cloud.
// Daftarnya berbentuk sama dengan antrean render studio lokal agar UI yang sama bisa dipakai.
import {StudioOffline, askStudio, postStudio} from './studioBridge';

const list = [];
const active = (r) => ['queued', 'rendering'].includes(r.state);
export const cloudRenders = () => list.map(({blob, ...r}) => ({...r}));

// Isi proyek berubah: render otomatis yang sedang jalan jadi percuma, hasil lama tidak boleh dipakai lagi.
export const markChanged = (id) => {
  for (const r of list.filter((x) => x.id === id)) {
    r.stale = true;
    if (r.auto && active(r)) cancelCloudRender(r.rid);
  }
};
// Render ukuran penuh dari isi proyek saat ini (sedang jalan atau sudah jadi).
const current = (r, id) => r.id === id && r.full && !r.stale;
export const hasCurrentRender = (id) => list.some((r) => current(r, id) && (active(r) || r.blob));
export const readyVideo = (id) => list.findLast((r) => current(r, id) && r.blob)?.file || null;

const starting = new Set();
export const startCloudRender = async (data, opts, onVideo) => {
  const {id} = data.project;
  if (starting.has(id)) throw new Error('Video ini sedang disiapkan');
  starting.add(id);
  try {
    return await begin(data, opts, onVideo);
  } finally {
    starting.delete(id);
  }
};
const begin = async (data, {name, crf, scale, auto = false}, onVideo) => {
  const {project, timing, energy, vocal, audioUrl} = data;
  if (list.some((r) => r.id === project.id && active(r) && !r.stale)) throw new Error('Video ini sedang dirender');
  if (!audioUrl) throw new Error('Proyek belum dianalisis — belum ada potongan audio');
  const clip = await (await fetch(audioUrl)).blob();
  const clipName = /wav/.test(clip.type) ? 'clip.wav' : 'clip.mp3';
  const {rid} = await postStudio('/api/cloud-render', {project, timing, energy, vocal, clipName, crf, scale});
  const file = `${String(name || project.id).replace(/[^\w.-]/g, '_').replace(/\.mp4$/i, '')}.mp4`;
  const job = {rid, id: project.id, title: project.title, file, cloud: true, auto, full: !(scale < 1), stale: false, state: 'queued', frame: 0, total: 0, encoded: 0, startedAt: Date.now(), finishedAt: 0, error: ''};
  list.push(job);
  (async () => {
    try {
      let st = await (await askStudio(`/api/cloud-render/${rid}/audio`, {method: 'PUT', body: clip})).json();
      while (active(st)) {
        if (!active(job)) return;
        Object.assign(job, st, {startedAt: st.startedAt || job.startedAt});
        await new Promise((r) => setTimeout(r, 1000));
        st = await (await askStudio(`/api/cloud-render/${rid}`)).json();
      }
      if (!active(job)) return;
      if (st.state !== 'done') throw new Error(st.error || 'Render gagal');
      const video = await (await askStudio(`/api/cloud-render/${rid}/file`)).blob();
      job.blob = new File([video], file, {type: 'video/mp4'});
      Object.assign(job, {state: 'done', frame: job.total, finishedAt: Date.now()});
      if (job.full && !job.stale) onVideo(job.blob);
    } catch (e) {
      if (!active(job)) return;
      Object.assign(job, {state: 'error', finishedAt: Date.now(), error: e instanceof StudioOffline ? 'Koneksi ke studio lokal terputus.' : e.message});
    }
  })();
  return {...job};
};
export const cancelCloudRender = async (rid) => {
  const job = list.find((r) => r.rid === rid);
  if (!job) return false;
  job.state = 'cancelled';
  await postStudio(`/api/cloud-render/${rid}/cancel`, {}).catch(() => null);
  return true;
};
export const clearCloudRenders = () => {
  for (let i = list.length - 1; i >= 0; i--) if (!active(list[i])) list.splice(i, 1);
  return {ok: true};
};
export const renderedVideo = (file) => list.findLast((r) => r.file === file && r.blob)?.blob || null;
