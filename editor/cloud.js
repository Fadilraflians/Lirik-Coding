// Sinkronisasi proyek & file akun ke cloud (Neon + Vercel Blob) lewat /api/cloud.
// IndexedDB tetap menjadi salinan kerja; perubahan didorong di latar belakang.
import {uploadPresigned} from '@vercel/blob/client';
import {kebab} from '../src/engine/model';
import {deleteLocalProject, getLocalProject, listLocalProjects, patchLocalProject, saveLocalProject} from '../src/engine/localStore';

const token = () => localStorage.getItem('ls_auth_token') || '';
const userId = () => {
  try {
    return JSON.parse(localStorage.getItem('ls_auth_user') || 'null')?.id || null;
  } catch {
    return null;
  }
};
const headers = () => ({Authorization: `Bearer ${token()}`});

const call = async (method, path, body) => {
  const r = await fetch(`/api/cloud/${path}`, {
    method,
    headers: body === undefined ? headers() : {...headers(), 'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => null);
  if (!r) throw new Error('Tidak bisa terhubung ke cloud. Periksa koneksi internet.');
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(out.error || `Cloud: HTTP ${r.status}`);
  return out;
};
const q = encodeURIComponent;

const uploadFile = async (id, kind, file, name, onProgress) => {
  const ext = (/\.([a-z0-9]{1,5})$/i.exec(name)?.[1] || 'bin').toLowerCase();
  const key = `users/${userId()}/${id}/${kind}-${crypto.randomUUID()}`;
  // ruas terakhir = nama file saat MP4 diunduh
  const pathname = kind === 'video' ? `${key}/${kebab(name.replace(/\.mp4$/i, ''))}.mp4` : `${key}.${ext}`;
  await uploadPresigned(pathname, file, {
    access: 'private',
    handleUploadUrl: '/api/cloud/upload',
    headers: headers(),
    clientPayload: JSON.stringify({id, kind, size: file.size}),
    contentType: file.type || (kind === 'video' ? 'video/mp4' : 'application/octet-stream'),
    onUploadProgress: (e) => onProgress?.(e.percentage / 100),
  }).catch((e) => {
    // SDK menyembunyikan pesan server saat izin unggah ditolak
    throw new Error(/presigned URL/.test(e.message) ? 'Izin unggah ditolak — kuota akun penuh (600 MB) atau Blob belum tersambung di Vercel.' : e.message);
  });
  return call('POST', 'commit', {id, kind, pathname, name});
};

const digest = async (blob) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())), (b) => b.toString(16).padStart(2, '0')).join('');

// ---- antrean dorong: satu per satu agar urutan simpan/hapus terjaga
let chain = Promise.resolve();
const enqueue = (fn) => {
  const run = chain.then(fn);
  chain = run.catch(() => {});
  return run;
};

const push = async (id) => {
  const rec = await getLocalProject(id);
  if (!rec?.unsent || rec.ownerId !== userId()) return;
  const {project, timing, energy, vocal} = rec;
  await call('PUT', `project?id=${q(id)}`, {project, timing, energy, vocal});
  const sent = {...rec.sent};
  for (const [kind, blob, name] of [
    ['source', rec.sourceBlob, project.sourceName || 'audio.mp3'],
    ['clip', rec.clipBlob, rec.clipBlob?.type === 'audio/mpeg' ? 'clip.mp3' : 'clip.wav'],
  ]) {
    if (!blob) continue;
    const hash = await digest(blob);
    if (sent[kind] === hash) continue;
    await uploadFile(id, kind, blob, name);
    sent[kind] = hash;
  }
  await patchLocalProject(id, (cur) =>
    cur.ownerId === rec.ownerId ? {...cur, sent, unsent: cur.unsent === rec.unsent ? null : cur.unsent} : null,
  );
};
const schedulePush = (id) =>
  enqueue(() => push(id)).catch((e) =>
    window.dispatchEvent(new CustomEvent('ls-cloud-error', {detail: `Proyek belum tersimpan ke cloud: ${e.message}`})),
  );

export const saveProject = async (rec) => {
  await saveLocalProject({...rec, unsent: crypto.randomUUID()});
  schedulePush(rec.id);
};

// Daftar cloud; sekaligus menerapkan penghapusan dari perangkat lain & mendorong yang tertunda.
export const listCloud = async () => {
  const uid = userId();
  const remote = await call('GET', 'projects');
  const byId = new Map(remote.projects.map((p) => [p.id, p]));
  for (const rec of await listLocalProjects(uid)) {
    const r = byId.get(rec.id);
    if (r?.deleted && r.updatedAt >= (rec.project?.updatedAt || 0)) await deleteLocalProject(rec.id);
    else if (rec.unsent) schedulePush(rec.id);
    else if (!r) await saveProject(rec); // proyek lama yang belum pernah disimpan ke cloud
  }
  return {projects: remote.projects.filter((p) => !p.deleted), files: remote.files};
};

// Pastikan salinan lokal ada dan terbaru sebelum dibuka.
export const pullProject = async (id) => {
  const local = await getLocalProject(id);
  const uid = userId();
  const mine = local?.ownerId === uid ? local : null;
  let remote;
  try {
    remote = await call('GET', `project?id=${q(id)}`);
  } catch (e) {
    if (mine) return mine; // offline: pakai salinan lokal
    throw e;
  }
  if (!remote.record || (mine && (mine.project.updatedAt || 0) >= remote.updatedAt)) return mine;
  if (local && !mine && local.unsent) throw new Error('Ada proyek akun lain dengan nama sama di browser ini yang belum tersimpan ke cloud.');
  const audio = async (kind) => {
    if (!remote.kinds.includes(kind)) return null;
    const r = await fetch(`/api/cloud/audio?id=${q(id)}&kind=${kind}`, {headers: headers()});
    if (!r.ok) throw new Error('Gagal mengambil audio dari cloud');
    return r.blob();
  };
  const [sourceBlob, clipBlob] = await Promise.all([audio('source'), audio('clip')]);
  const sent = {};
  if (sourceBlob) sent.source = await digest(sourceBlob);
  if (clipBlob) sent.clip = await digest(clipBlob);
  const rec = {id, ownerId: uid, ...remote.record, sourceBlob, clipBlob, sent, unsent: null};
  await saveLocalProject(rec);
  return rec;
};

export const removeProject = (id) =>
  enqueue(async () => {
    await call('DELETE', `project?id=${q(id)}`);
    if ((await getLocalProject(id))?.ownerId === userId()) await deleteLocalProject(id);
  });

export const uploadVideo = (id, file, onProgress) => uploadFile(id, 'video', file, file.name, onProgress);
export const videoUrl = async (id) => (await call('GET', `video?id=${q(id)}`)).url;

// Proyek yang dibuat dengan akun lama (hanya di browser ini) dipindah ke akun cloud ber-email sama.
export const adoptOldAccount = async (user) => {
  const old = JSON.parse(localStorage.getItem('ls_auth_users') || '[]');
  for (const u of old.filter((x) => x.email === user.email && x.id !== user.id)) {
    for (const rec of await listLocalProjects(u.id)) {
      await saveProject({...rec, ownerId: user.id, project: {...rec.project, ownerId: user.id}});
    }
  }
  const rest = old.filter((x) => x.email !== user.email);
  if (rest.length) localStorage.setItem('ls_auth_users', JSON.stringify(rest));
  else localStorage.removeItem('ls_auth_users');
};
