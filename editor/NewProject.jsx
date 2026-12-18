import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Icon} from './icons';
import {api, fmt, parseTime} from './api';
import {Modal, StylePicker, StyleReferenceBox, ThemePicker, useToast} from './ui';

const MAX_CUT = 180;
const STEPS = [
  ['music', 'Lagu & potongan'],
  ['text', 'Lirik & info'],
  ['palette', 'Gaya & analisis'],
];
const LANGS = [
  ['', 'Deteksi otomatis'],
  ['en', 'Inggris'],
  ['id', 'Indonesia'],
  ['ko', 'Korea'],
  ['ja', 'Jepang'],
  ['es', 'Spanyol'],
  ['ms', 'Melayu'],
];
const MODELS = [
  ['base', 'Cepat', '± 1 menit · cukup untuk vokal jelas'],
  ['small', 'Akurat', '± 2–3 menit · direkomendasikan'],
  ['medium', 'Paling akurat', '± 6–10 menit · vokal cepat / rap'],
];

// Tebak judul & penyanyi dari nama file "Penyanyi - Judul (Official Video).mp3"
const guessMeta = (name) => {
  const base = name
    .replace(/\.[^.]+$/, '')
    .replace(/[([](official|lyric|lyrics|audio|video|mv|hd|4k)[^)\]]*[)\]]/gi, '')
    .replace(/_/g, ' ')
    .trim();
  const m = base.split(/\s+[-–—]\s+/);
  return m.length >= 2 ? {artist: m[0].trim(), title: m.slice(1).join(' - ').trim()} : {artist: '', title: base};
};

export default function NewProject({onClose, onCreated}) {
  const toast = useToast();
  const [step, setStep] = useState(0);
  const [file, setFile] = useState(null);
  const [peaks, setPeaks] = useState(null);
  const [duration, setDuration] = useState(0);
  const [cut, setCut] = useState([0, 45]);
  const [meta, setMeta] = useState({title: '', artist: '', credit: '// made with ♥ by @yourname', language: '', theme: 'dawn', style: 'code-3d', styleRefUrl: '', customTheme: null, customStyle: null});
  const [lyrics, setLyrics] = useState('');
  const [model, setModel] = useState('small');
  const [busy, setBusy] = useState(null); // {label, pct}
  const [decoding, setDecoding] = useState(false);
  const audio = useRef(null);
  const [link, setLink] = useState('');
  const [dl, setDl] = useState(null); // {token, pct, msg, state, error}
  const dlRef = useRef(null);
  useEffect(() => () => dlRef.current && api.cancelFetch(dlRef.current).catch(() => {}), []);
  const url = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => url && URL.revokeObjectURL(url), [url]);

  const pick = async (f) => {
    if (!f) return;
    if (!/^audio\/|video\/mp4/.test(f.type) && !/\.(mp3|wav|m4a|aac|flac|ogg|opus|webm|mp4)$/i.test(f.name)) return toast('Pilih file audio (mp3, wav, m4a, …)', 'err');
    setFile(f);
    const g = guessMeta(f.name);
    setMeta((m) => ({...m, title: m.title || g.title, artist: m.artist || g.artist}));
    setDecoding(true);
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const buf = await ctx.decodeAudioData(await f.arrayBuffer());
      const ch = buf.getChannelData(0);
      const N = 1400;
      const blk = Math.floor(ch.length / N);
      const pk = new Float32Array(N);
      for (let i = 0; i < N; i++) {
        let m = 0;
        for (let k = i * blk; k < (i + 1) * blk; k += 16) m = Math.max(m, Math.abs(ch[k]));
        pk[i] = m;
      }
      setPeaks(pk);
      setDuration(buf.duration);
      // potongan awal: 45 dtk di sekitar sepertiga lagu
      const s = Math.max(0, Math.min(buf.duration - 45, Math.round(buf.duration * 0.33)));
      setCut([s, Math.min(buf.duration, s + 45)]);
      ctx.close();
    } catch {
      toast('Browser tidak bisa membaca audio ini — isi waktu potongan secara manual', 'err');
      setPeaks(null);
      setDuration(0);
    } finally {
      setDecoding(false);
    }
  };

  // ---- ambil dari link
  const linkKind = /tiktok\.com/i.test(link) ? 'TikTok' : /youtu\.?be/i.test(link) ? 'YouTube' : /soundcloud/i.test(link) ? 'SoundCloud' : /^https?:\/\//i.test(link.trim()) ? 'Link' : '';
  const fetchLink = async () => {
    const u = link.trim();
    if (!/^https?:\/\/\S+$/i.test(u)) return toast('Tempel link lengkap, misal https://www.youtube.com/watch?v=…', 'err');
    try {
      let st = await api.fetchLink(u);
      dlRef.current = st.token;
      setDl(st);
      while (st.state === 'running') {
        await new Promise((r) => setTimeout(r, 700));
        if (dlRef.current !== st.token) return; // dibatalkan
        st = await api.fetchState(st.token);
        setDl(st);
      }
      if (st.state !== 'done') throw new Error(st.error || 'Unduhan dibatalkan');
      setDl({...st, msg: 'Memuat ke studio…', pct: 100});
      const f = await api.fetchFile(st.token, st.result.name);
      dlRef.current = null;
      setDl(null);
      setLink('');
      if (st.result.title) setMeta((m) => ({...m, title: m.title || st.result.title, artist: m.artist || st.result.artist || ''}));
      await pick(f);
      toast(`Audio dari ${linkKind || 'link'} siap (MP3)`, 'ok');
    } catch (e) {
      dlRef.current = null;
      setDl((d) => (d ? {...d, state: 'error', error: e.message} : null));
    }
  };
  const cancelLink = () => {
    if (dlRef.current) api.cancelFetch(dlRef.current).catch(() => {});
    dlRef.current = null;
    setDl(null);
  };

  const lines = lyrics.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const words = lines.reduce((a, l) => a + l.replace(/^!/, '').replace(/[()]/g, ' ').split(/\s+/).filter(Boolean).length, 0);
  const cutLen = cut[1] - cut[0];
  const cutOk = cutLen >= 3 && cutLen <= MAX_CUT && cut[0] >= 0 && (!duration || cut[1] <= duration + 0.01);
  const can = [!!file && cutOk, !!meta.title.trim() && lines.length > 0, true];

  const create = async () => {
    try {
      setBusy({label: 'Membuat proyek…', pct: 0});
      const p = await api.create({...meta, start: cut[0], end: cut[1], lyricsText: lyrics});
      setBusy({label: 'Mengunggah lagu…', pct: 0});
      await api.upload(p.id, file, (x) => setBusy({label: 'Mengunggah lagu…', pct: x}));
      setBusy({label: 'Memulai analisis…', pct: 1});
      await api.analyze(p.id, {model});
      toast('Proyek dibuat — analisis berjalan', 'ok');
      onCreated(p.id);
    } catch (e) {
      setBusy(null);
      toast(e.message, 'err');
    }
  };

  return (
    <Modal
      title="Video lirik baru"
      icon="plus"
      wide
      onClose={busy ? null : onClose}
      footer={
        <>
          <div className="wz-dots">
            {STEPS.map((s, i) => (
              <i key={i} className={i === step ? 'on' : i < step ? 'done' : ''} />
            ))}
          </div>
          <div className="grow" />
          {step > 0 ? (
            <button className="ghost" onClick={() => setStep(step - 1)} disabled={!!busy}>
              <Icon name="chevronLeft" size={15} /> Kembali
            </button>
          ) : null}
          {step < 2 ? (
            <button className="accent solid" onClick={() => setStep(step + 1)} disabled={!can[step]}>
              Lanjut <Icon name="chevronRight" size={15} />
            </button>
          ) : (
            <button className="accent solid" onClick={create} disabled={!!busy || !can[0] || !can[1]}>
              <Icon name="wand" size={16} /> {busy ? busy.label : 'Buat & analisis'}
            </button>
          )}
        </>
      }
    >
      <div className="wz-steps">
        {STEPS.map(([ic, l], i) => (
          <button key={l} className={`wz-step ${i === step ? 'on' : ''} ${i < step ? 'done' : ''}`} onClick={() => (i < step || can.slice(0, i).every(Boolean)) && setStep(i)}>
            <span className="wz-num">{i < step ? <Icon name="check" size={13} /> : i + 1}</span>
            <Icon name={ic} size={15} /> {l}
          </button>
        ))}
      </div>

      {busy ? (
        <div className="wz-busy">
          <div className="rc-bar">
            <div style={{width: `${Math.round(busy.pct * 100)}%`}} />
          </div>
          <span>{busy.label}</span>
        </div>
      ) : null}

      {/* ---------------- 1. LAGU ---------------- */}
      {step === 0 ? (
        <div className="wz-pane">
          <label
            className={`drop ${file ? 'has' : ''}`}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              pick(e.dataTransfer.files[0]);
            }}
          >
            <input type="file" accept="audio/*,.mp3,.wav,.m4a,.flac,.ogg,.opus,.aac,.mp4" onChange={(e) => pick(e.target.files[0])} hidden />
            <Icon name={file ? 'music' : 'upload'} size={26} />
            {file ? (
              <div>
                <b>{file.name}</b>
                <span>
                  {(file.size / 1024 / 1024).toFixed(1)} MB · {duration ? fmt(duration) : decoding ? 'membaca…' : '?'} · klik untuk ganti
                </span>
              </div>
            ) : (
              <div>
                <b>Seret lagu ke sini atau klik untuk memilih</b>
                <span>MP3, WAV, M4A, FLAC, OGG · gunakan lagu yang kamu punya haknya</span>
              </div>
            )}
          </label>

          <div className="or-sep">
            <span>atau ambil dari link</span>
          </div>
          <div className={`link-box ${dl ? 'busy' : ''}`}>
            <div className="link-row">
              <span className="link-ic">
                <Icon name="link" size={16} />
              </span>
              <input
                value={link}
                onChange={(e) => setLink(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && !dl && fetchLink()}
                onPaste={(e) => {
                  const t = e.clipboardData.getData('text').trim();
                  if (/^https?:\/\//i.test(t) && !dl) setTimeout(() => document.querySelector('.link-go')?.focus(), 0);
                }}
                placeholder="Tempel link YouTube, TikTok, SoundCloud…"
                disabled={!!dl && dl.state === 'running'}
                spellCheck={false}
              />
              {linkKind ? <span className="link-kind">{linkKind}</span> : null}
              {dl && dl.state === 'running' ? (
                <button className="ghost small" onClick={cancelLink}>
                  Batal
                </button>
              ) : (
                <button className="accent small link-go" onClick={fetchLink} disabled={!linkKind}>
                  <Icon name="download" size={14} /> Ambil MP3
                </button>
              )}
            </div>
            {dl ? (
              dl.state === 'error' ? (
                <div className="link-err">
                  <Icon name="info" size={14} /> {dl.error}
                </div>
              ) : (
                <div className="link-prog">
                  <div className="rc-bar">
                    <div style={{width: `${dl.pct || 2}%`}} />
                  </div>
                  <span>
                    {dl.msg} <b>{dl.pct || 0}%</b>
                  </span>
                </div>
              )
            ) : (
              <small className="link-note">Audio diunduh lalu otomatis diubah ke MP3 192 kbps. Gunakan hanya lagu yang boleh kamu pakai.</small>
            )}
          </div>

          {file ? (
            <>
              <CutPicker peaks={peaks} duration={duration} cut={cut} setCut={setCut} audio={audio} url={url} />
              <div className="cut-fields">
                <TimeInput label="Mulai" value={cut[0]} onChange={(v) => setCut([v, Math.max(v + 3, cut[1])])} />
                <TimeInput label="Selesai" value={cut[1]} onChange={(v) => setCut([Math.min(cut[0], v - 3), v])} />
                <div className={`cut-len ${cutOk ? '' : 'bad'}`}>
                  <span>Durasi video</span>
                  <b>{cutLen.toFixed(1)} dtk</b>
                  <small>{cutLen > MAX_CUT ? 'maks 3 menit' : cutLen < 3 ? 'min 3 detik' : `${Math.round(cutLen * 30)} frame`}</small>
                </div>
                <div className="cut-presets">
                  {[15, 30, 45, 60].map((d) => (
                    <button key={d} className="ghost small" onClick={() => setCut([cut[0], Math.min(duration || cut[0] + d, cut[0] + d)])}>
                      {d} dtk
                    </button>
                  ))}
                </div>
              </div>
              <audio ref={audio} src={url} preload="auto" />
            </>
          ) : null}
        </div>
      ) : null}

      {/* ---------------- 2. LIRIK ---------------- */}
      {step === 1 ? (
        <div className="wz-pane two">
          <div>
            <label className="field">
              <span>Judul lagu</span>
              <input value={meta.title} onChange={(e) => setMeta({...meta, title: e.target.value})} placeholder="Judul" />
            </label>
            <label className="field">
              <span>Penyanyi</span>
              <input value={meta.artist} onChange={(e) => setMeta({...meta, artist: e.target.value})} placeholder="Nama penyanyi" />
            </label>
            <label className="field">
              <span>Bahasa vokal</span>
              <select value={meta.language} onChange={(e) => setMeta({...meta, language: e.target.value})}>
                {LANGS.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
            <div className="tips">
              <b>
                <Icon name="info" size={14} /> Format lirik
              </b>
              <ul>
                <li>Satu baris = satu baris kode di video, urut sesuai yang dinyanyikan di potongan.</li>
                <li>
                  Tulis bagian backing vocal dalam <code>(kurung)</code>.
                </li>
                <li>
                  Awali baris dengan <code>!</code> untuk baris klimaks (efek kilat & guncangan).
                </li>
                <li>Hanya lirik yang benar-benar terdengar di potongan — jangan dobel.</li>
              </ul>
            </div>
          </div>
          <label className="field grow-field">
            <span>
              Lirik potongan <em>{lines.length} baris · {words} kata</em>
            </span>
            <textarea
              value={lyrics}
              onChange={(e) => setLyrics(e.target.value)}
              placeholder={'Baris lirik pertama\nBaris kedua (backing vocal)\n! Baris klimaks'}
              spellCheck={false}
            />
          </label>
        </div>
      ) : null}

      {/* ---------------- 3. GAYA ---------------- */}
      {step === 2 ? (
        <div className="wz-pane">
          <div className="field">
            <span>Referensi gaya dari link TikTok atau upload contoh (opsional)</span>
            <StyleReferenceBox
              onApplied={(res, refUrl) =>
                setMeta((m) => ({
                  ...m,
                  style: res.style || m.style,
                  theme: res.customTheme ? 'tiktok' : m.theme,
                  customTheme: res.customTheme || null,
                  customStyle: res.customStyle || null,
                  styleRefUrl: refUrl || m.styleRefUrl,
                }))
              }
            />
          </div>

          <div className="field">
            <span>Konsep & gaya video</span>
            <StylePicker value={meta.style} onChange={(style) => setMeta({...meta, style})} />
          </div>

          <div className="field">
            <span>Tema warna</span>
            <ThemePicker value={meta.theme} customTheme={meta.customTheme} onChange={(theme) => setMeta({...meta, theme})} />
          </div>
          <div className="two">
            <label className="field">
              <span>Kredit di akhir video</span>
              <input value={meta.credit} onChange={(e) => setMeta({...meta, credit: e.target.value})} />
            </label>
            <div className="field">
              <span>Ketelitian pendengar kata (Whisper)</span>
              <div className="model-pick">
                {MODELS.map(([v, l, d]) => (
                  <button key={v} className={model === v ? 'on' : ''} onClick={() => setModel(v)} type="button">
                    <b>{l}</b>
                    <small>{d}</small>
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="summary">
            <div>
              <Icon name="music" size={15} /> {meta.title || '—'} {meta.artist ? `· ${meta.artist}` : ''}
            </div>
            <div>
              <Icon name="scissors" size={15} /> {fmt(cut[0])} → {fmt(cut[1])} ({cutLen.toFixed(1)} dtk)
            </div>
            <div>
              <Icon name="text" size={15} /> {lines.length} baris · {words} kata
            </div>
            <p className="hint">
              Setelah dibuat, studio akan: memotong lagu → menghitung energi & tempo → memisahkan vokal → mendengarkan tiap kata → menyusun timing
              per kata. Kamu bisa langsung membuka editor sambil menunggu.
            </p>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}

// ------------------------------------------------------------ pemilih potongan di waveform
function CutPicker({peaks, duration, cut, setCut, audio, url}) {
  const canvas = useRef(null);
  const wrap = useRef(null);
  const [pos, setPos] = useState(0);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !peaks) return;
    const w = c.clientWidth;
    const h = c.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    c.width = w * dpr;
    c.height = h * dpr;
    const g = c.getContext('2d');
    g.scale(dpr, dpr);
    g.clearRect(0, 0, w, h);
    const max = Math.max(...peaks) || 1;
    for (let x = 0; x < w; x++) {
      const v = peaks[Math.floor((x / w) * peaks.length)] / max;
      const t = (x / w) * duration;
      const inside = t >= cut[0] && t <= cut[1];
      g.fillStyle = inside ? 'rgba(232,185,106,0.95)' : 'rgba(169,139,255,0.35)';
      const bh = Math.max(1, v * (h - 8));
      g.fillRect(x, (h - bh) / 2, 1, bh);
    }
  }, [peaks, duration, cut]);

  // pemutar potongan
  useEffect(() => {
    const a = audio.current;
    if (!a) return;
    let raf;
    const tick = () => {
      setPos(a.currentTime);
      if (!a.paused && a.currentTime >= cut[1]) {
        a.pause();
        a.currentTime = cut[0];
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const on = () => setPlaying(true);
    const off = () => setPlaying(false);
    a.addEventListener('play', on);
    a.addEventListener('pause', off);
    const analyzeTikTokStyle = async () => {
    const u = styleLink.trim();
    if (!/^https?:\/\/\S+$/i.test(u)) return toast('Tempel link TikTok lengkap, misal https://www.tiktok.com/@.../video/…', 'err');
    try {
      let st = await api.analyzeStyle(u);
      styleRef.current = st.token;
      setStyleJob(st);
      while (st.state === 'running') {
        await new Promise((r) => setTimeout(r, 450));
        if (!styleRef.current) return;
        st = await api.styleState(st.token);
        setStyleJob(st);
      }
      styleRef.current = null;
      if (st.state === 'done' && st.result) {
        const res = st.result;
        setMeta((m) => ({
          ...m,
          style: res.style || m.style,
          theme: res.customTheme ? 'tiktok' : m.theme,
          customTheme: res.customTheme || null,
          customStyle: res.customStyle || null,
          styleRefUrl: u,
        }));
        toast('Konsep & warna dari TikTok berhasil diterapkan!', 'ok');
      } else if (st.state === 'error') {
        toast(st.error || 'Gagal menganalisis gaya TikTok', 'err');
      }
    } catch (e) {
      styleRef.current = null;
      setStyleJob((s) => (s ? {...s, state: 'error', error: e.message} : null));
      toast(e.message, 'err');
    }
  };
  const cancelStyleJob = () => {
    if (styleRef.current) api.cancelStyle(styleRef.current).catch(() => {});
    styleRef.current = null;
    setStyleJob(null);
  };

  return () => {
      cancelAnimationFrame(raf);
      a.removeEventListener('play', on);
      a.removeEventListener('pause', off);
    };
  }, [audio, cut, url]);

  const xToT = (clientX) => {
    const r = wrap.current.getBoundingClientRect();
    return Math.max(0, Math.min(duration, ((clientX - r.left) / r.width) * duration));
  };
  const drag = (kind) => (e) => {
    e.stopPropagation();
    e.preventDefault();
    const t0 = xToT(e.clientX);
    const c0 = [...cut];
    const move = (ev) => {
      const t = Math.round(xToT(ev.clientX) * 20) / 20;
      if (kind === 'a') setCut([Math.min(t, c0[1] - 3), c0[1]]);
      else if (kind === 'b') setCut([c0[0], Math.max(t, c0[0] + 3)]);
      else {
        const len = c0[1] - c0[0];
        const s = Math.max(0, Math.min(duration - len, c0[0] + (xToT(ev.clientX) - t0)));
        setCut([Math.round(s * 20) / 20, Math.round((s + len) * 20) / 20]);
      }
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const playCut = (from) => {
    const a = audio.current;
    if (!a) return;
    if (!a.paused && from === undefined) return a.pause();
    a.currentTime = from ?? cut[0];
    a.play();
  };
  if (!duration) return <div className="cut-picker empty">{peaks === null ? 'Membaca gelombang suara…' : ''}</div>;
  const L = (t) => `${(t / duration) * 100}%`;
  const analyzeTikTokStyle = async () => {
    const u = styleLink.trim();
    if (!/^https?:\/\/\S+$/i.test(u)) return toast('Tempel link TikTok lengkap, misal https://www.tiktok.com/@.../video/…', 'err');
    try {
      let st = await api.analyzeStyle(u);
      styleRef.current = st.token;
      setStyleJob(st);
      while (st.state === 'running') {
        await new Promise((r) => setTimeout(r, 450));
        if (!styleRef.current) return;
        st = await api.styleState(st.token);
        setStyleJob(st);
      }
      styleRef.current = null;
      if (st.state === 'done' && st.result) {
        const res = st.result;
        setMeta((m) => ({
          ...m,
          style: res.style || m.style,
          theme: res.customTheme ? 'tiktok' : m.theme,
          customTheme: res.customTheme || null,
          customStyle: res.customStyle || null,
          styleRefUrl: u,
        }));
        toast('Konsep & warna dari TikTok berhasil diterapkan!', 'ok');
      } else if (st.state === 'error') {
        toast(st.error || 'Gagal menganalisis gaya TikTok', 'err');
      }
    } catch (e) {
      styleRef.current = null;
      setStyleJob((s) => (s ? {...s, state: 'error', error: e.message} : null));
      toast(e.message, 'err');
    }
  };
  const cancelStyleJob = () => {
    if (styleRef.current) api.cancelStyle(styleRef.current).catch(() => {});
    styleRef.current = null;
    setStyleJob(null);
  };

  return (
    <div className="cut-picker">
      <div className="cp-bar">
        <button className="play small-play" onClick={() => playCut()} title="Putar potongan">
          <Icon name={playing ? 'pause' : 'play'} size={16} />
        </button>
        <span className="muted">Seret area emas untuk memilih bagian lagu · klik gelombang untuk mendengar dari titik itu</span>
        <div className="grow" />
        <span className="mono">
          {fmt(pos)} / {fmt(duration)}
        </span>
      </div>
      <div className="cp-wave" ref={wrap} onPointerDown={(e) => playCut(xToT(e.clientX))}>
        <canvas ref={canvas} />
        <div className="cp-sel" style={{left: L(cut[0]), width: L(cut[1] - cut[0])}} onPointerDown={drag('move')}>
          <i className="cp-h a" onPointerDown={drag('a')} />
          <i className="cp-h b" onPointerDown={drag('b')} />
          <span className="cp-lbl">{(cut[1] - cut[0]).toFixed(1)} dtk</span>
        </div>
        <div className="cp-pos" style={{left: L(pos)}} />
      </div>
      <div className="cp-ticks">
        {Array.from({length: Math.floor(duration / 30) + 1}, (_, i) => (
          <span key={i} style={{left: L(i * 30)}}>
            {Math.floor((i * 30) / 60)}:{String((i * 30) % 60).padStart(2, '0')}
          </span>
        ))}
      </div>
    </div>
  );
}

function TimeInput({label, value, onChange}) {
  const [txt, setTxt] = useState(fmt(value));
  useEffect(() => setTxt(fmt(value)), [value]);
  const apply = () => {
    const v = parseTime(txt);
    Number.isFinite(v) && v >= 0 ? onChange(Math.round(v * 100) / 100) : setTxt(fmt(value));
  };
  const analyzeTikTokStyle = async () => {
    const u = styleLink.trim();
    if (!/^https?:\/\/\S+$/i.test(u)) return toast('Tempel link TikTok lengkap, misal https://www.tiktok.com/@.../video/…', 'err');
    try {
      let st = await api.analyzeStyle(u);
      styleRef.current = st.token;
      setStyleJob(st);
      while (st.state === 'running') {
        await new Promise((r) => setTimeout(r, 450));
        if (!styleRef.current) return;
        st = await api.styleState(st.token);
        setStyleJob(st);
      }
      styleRef.current = null;
      if (st.state === 'done' && st.result) {
        const res = st.result;
        setMeta((m) => ({
          ...m,
          style: res.style || m.style,
          theme: res.customTheme ? 'tiktok' : m.theme,
          customTheme: res.customTheme || null,
          customStyle: res.customStyle || null,
          styleRefUrl: u,
        }));
        toast('Konsep & warna dari TikTok berhasil diterapkan!', 'ok');
      } else if (st.state === 'error') {
        toast(st.error || 'Gagal menganalisis gaya TikTok', 'err');
      }
    } catch (e) {
      styleRef.current = null;
      setStyleJob((s) => (s ? {...s, state: 'error', error: e.message} : null));
      toast(e.message, 'err');
    }
  };
  const cancelStyleJob = () => {
    if (styleRef.current) api.cancelStyle(styleRef.current).catch(() => {});
    styleRef.current = null;
    setStyleJob(null);
  };

  return (
    <label className="tfield">
      <span>{label}</span>
      <div className="tf-row">
        <input value={txt} onChange={(e) => setTxt(e.target.value)} onBlur={apply} onKeyDown={(e) => e.key === 'Enter' && e.target.blur()} />
        <em>m:dd</em>
      </div>
    </label>
  );
}
