// "Ambil audio dari link" di situs Vercel: satu permintaan ke /api/fetch-audio yang langsung
// mengalirkan file. Status disimpan di browser dengan bentuk yang sama seperti studio lokal.
const jobs = new Map();

// Sama dengan studio/fetch.py: "Penyanyi - Judul (Official Video)" → judul & artis.
const parseTitle = ({track, title, artist}) => {
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  let a = clean(artist).replace(/\s*-\s*Topic$|VEVO$/, '').trim();
  let t = clean(track || title);
  if (!track) {
    t = t.replace(/\s*[[(](official|lyric|lyrics|audio|video|music video|mv|hd|4k|visualizer)[^)\]]*[\])]/gi, '').trim();
    const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(t);
    if (m) [, a, t] = m;
  }
  return {title: t, artist: a};
};

const run = async (job, url, headers) => {
  // Server belum mengirim apa pun selama mengunduh dari situs asal; tampilkan kemajuan perkiraan.
  const tick = setInterval(() => (job.pct = Math.min(70, job.pct + 2)), 700);
  try {
    const r = await fetch('/api/fetch-audio', {
      method: 'POST',
      headers: {...headers, 'Content-Type': 'application/json'},
      body: JSON.stringify({url}),
      signal: job.abort.signal,
    });
    clearInterval(tick);
    if (!r.ok) {
      const body = await r.json().catch(() => ({}));
      throw new Error(body.error || (r.status === 504 ? 'Pengambilan terlalu lama. Coba video yang lebih pendek.' : `HTTP ${r.status}`));
    }
    const meta = JSON.parse(decodeURIComponent(r.headers.get('x-audio-meta') || '%7B%7D'));
    const total = Number(r.headers.get('content-length')) || 0;
    const chunks = [];
    let got = 0;
    for (const reader = r.body.getReader(); ; ) {
      const {done, value} = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.length;
      job.msg = `Mengunduh audio… ${(got / 1048576).toFixed(1)} MB`;
      if (total) job.pct = Math.round(70 + (got / total) * 28);
    }
    if (total && got !== total) throw new Error('Unduhan terputus. Coba lagi.');
    const info = parseTitle(meta);
    const name = `${info.artist ? `${info.artist} - ` : ''}${info.title || 'audio'}.${meta.ext || 'm4a'}`;
    job.file = new File(chunks, name, {type: r.headers.get('content-type') || 'audio/mp4'});
    Object.assign(job, {state: 'done', pct: 100, result: {...info, name}});
  } catch (e) {
    clearInterval(tick);
    Object.assign(job, {state: 'error', error: e instanceof TypeError ? 'Koneksi ke server terputus. Coba lagi.' : e.message});
  }
};

const view = ({abort, file, ...state}) => ({...state});
export const startCloudFetch = (url, headers) => {
  const token = `cloud-${crypto.randomUUID()}`;
  const job = {token, state: 'running', pct: 5, msg: 'Mengambil audio dari link…', result: null, error: '', abort: new AbortController()};
  jobs.set(token, job);
  run(job, url, headers);
  return view(job);
};
export const isCloudFetch = (token) => jobs.has(token);
export const cloudFetchState = (token) => view(jobs.get(token));
export const takeCloudFile = (token) => {
  const {file} = jobs.get(token);
  jobs.delete(token);
  return file;
};
export const cancelCloudFetch = (token) => {
  jobs.get(token).abort.abort();
  jobs.delete(token);
};
