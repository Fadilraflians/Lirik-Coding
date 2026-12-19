// Render MP4 untuk situs Vercel: dikerjakan studio lokal, hasilnya disimpan ke browser & akun cloud.
// Daftarnya berbentuk sama dengan antrean render studio lokal agar UI yang sama bisa dipakai.
import {StudioOffline, askStudio, postStudio} from './studioBridge';

const list = [];
const active = (r) => ['queued', 'rendering'].includes(r.state);
export const cloudRenders = () => list.map(({blob, ...r}) => ({...r}));

export const startCloudRender = async (data, {name, crf, scale}, onVideo) => {
  const {project, timing, energy, vocal, audioUrl} = data;
  if (list.some((r) => r.id === project.id && active(r))) throw new Error('Video ini sedang dirender');
  if (!audioUrl) throw new Error('Proyek belum dianalisis — belum ada potongan audio');
  const clip = await (await fetch(audioUrl)).blob();
  const clipName = /wav/.test(clip.type) ? 'clip.wav' : 'clip.mp3';
  const {rid} = await postStudio('/api/cloud-render', {project, timing, energy, vocal, clipName, crf, scale});
  const file = `${String(name || project.id).replace(/[^\w.-]/g, '_').replace(/\.mp4$/i, '')}.mp4`;
  const job = {rid, id: project.id, title: project.title, file, cloud: true, state: 'queued', frame: 0, total: 0, encoded: 0, startedAt: Date.now(), finishedAt: 0, error: ''};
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
      onVideo(job.blob);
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
