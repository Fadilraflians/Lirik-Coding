import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Player} from '@remotion/player';
import {LyricVideo} from '../src/engine/LyricVideo';
import {StudioOffline} from './studioBridge';
import {loadProject} from '../src/engine/loadProject';
import {buildLines, evenTiming, timingMatches} from '../src/engine/model';
import {THEMES} from '../src/engine/themes';
import {Icon} from './icons';
import {api, fmt, lyricsToText, parseTime} from './api';
import {Confirm, IconBtn, RenderDialog, RenderQueue, RenderQueueButton, Section, StylePicker, StyleReferenceBox, ThemePicker, Toggle, useToast} from './ui';

const MIN_LEN = 0.05;
const TL_PAD = 14; // ruang kiri/kanan timeline (px)
const clone = (t) => t.map((l) => l.map((w) => [...w]));
const r2 = (x) => Math.round(x * 100) / 100;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const LINE_COLORS = ['#A98BFF', '#E8B96A', '#5FD4FF', '#FF7EA8', '#8FD19E', '#FFB36B'];
const MODELS = [
  ['base', 'Cepat'],
  ['small', 'Akurat'],
  ['medium', 'Paling akurat'],
];

// =====================================================================
// Pemuat proyek
// =====================================================================
export default function Editor({id, go, renders, auth}) {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  const [summary, setSummary] = useState(null);
  const [job, setJob] = useState(null);
  const pendingFix = useRef(false);

  const reload = useCallback(async () => {
    try {
      const s = await api.project(id);
      setSummary(s);
      setJob(s.job);
      const d = await loadProject(id, String(Date.now()));
      if (!s.hasClip) d.audioUrl = null;
      setData(d);
      setVersion((v) => v + 1);
      setError('');
    } catch (e) {
      setError(e.message);
    }
  }, [id]);
  useEffect(() => {
    setData(null);
    reload();
  }, [reload]);

  // pantau analisis
  useEffect(() => {
    if (job?.state !== 'running') return;
    const t = setInterval(async () => {
      const j = await api.job(id).catch(() => null);
      if (!j) return;
      setJob(j);
      if (j.state === 'done') {
        await reload();
        renders.refresh();
        if (pendingFix.current) {
          pendingFix.current = false;
          toast('Kecepatan lirik per kata berhasil disesuaikan dengan lagu!', 'ok');
        } else {
          toast('Analisis selesai — timing per kata siap', 'ok');
        }
      }
      if (j.state === 'error') {
        pendingFix.current = false;
        toast('Penyelarasan gagal: ' + j.error, 'err');
      }
    }, 1200);
    return () => clearInterval(t);
  }, [job?.state, id, reload, toast]);

  const analyze = async (opts) => {
    try {
      const j = await api.analyze(id, opts);
      setJob(j);
      if (j?.state === 'done') {
        await reload();
        renders.refresh();
        if (pendingFix.current) {
          pendingFix.current = false;
          toast('Kecepatan lirik per kata berhasil disesuaikan dengan lagu!', 'ok');
        } else {
          toast('Analisis selesai — timing per kata siap', 'ok');
        }
      }
      return j;
    } catch (e) {
      toast(
        e instanceof StudioOffline
          ? 'Untuk mencocokkan lirik dengan lagu, jalankan "npm run studio" di komputer ini lalu klik lagi. Timing lirik tidak diubah.'
          : e.message,
        'err',
      );
      return null;
    }
  };

  const startFixSync = async () => {
    pendingFix.current = true;
    toast('Menyesuaikan kecepatan & timing lirik per kata dengan lagu…', 'info');
    const j = await analyze({model: 'small', steps: 'timing'});
    if (!j) pendingFix.current = false;
  };

  if (error)
    return (
      <div className="center-msg">
        <Icon name="info" size={28} />
        <p>{error}</p>
        <button className="accent solid" onClick={() => go(null)}>
          Kembali ke galeri
        </button>
      </div>
    );
  if (!data || !summary)
    return (
      <div className="center-msg">
        <div className="spinner" />
        <p>Memuat proyek…</p>
      </div>
    );
  return (
    <EditorInner
      key={`${id}-${version}`}
      data={data}
      summary={summary}
      job={job}
      analyze={analyze}
      startFixSync={startFixSync}
      cancelJob={() => {
        pendingFix.current = false;
        return api.cancelJob(id).then(() => setJob((j) => ({...j, state: 'cancelled'})));
      }}
      reload={reload}
      go={go}
      renders={renders}
      auth={auth}
    />
  );
}

// =====================================================================
function EditorInner({data, summary, job, analyze, startFixSync, cancelJob, reload, go, renders, auth}) {
  const [showUserMenu, setShowUserMenu] = useState(false);
  const toast = useToast();
  const P0 = data.project;
  const id = P0.id;
  const FPS = P0.fps || 30;
  const DUR = P0.end - P0.start;
  const TOTAL = Math.max(1, Math.round(DUR * FPS));
  const BEAT = 60 / (P0.bpm || 120);
  const env = useMemo(() => {
    const vocal = data.vocal || {hop: 0.01, wave: [], onsets: []};
    const beats = [];
    for (let k = 0, t = P0.beatOffset || 0; t < DUR; k++, t = (P0.beatOffset || 0) + k * BEAT) beats.push({t, bar: k % 4 === 0, n: Math.floor(k / 4) + 1});
    return {DUR, FPS, TOTAL, vocal, beats, songTime: (s) => fmt(P0.start + s)};
  }, [data, DUR, FPS, TOTAL, BEAT, P0.start, P0.beatOffset]);

  const initialTiming = useMemo(() => {
    if (timingMatches(P0.lyrics, data.timing)) return clone(data.timing);
    return evenTiming(P0.lyrics, DUR);
  }, [data, P0.lyrics, DUR]);
  const stale = !timingMatches(P0.lyrics, data.timing);

  const player = useRef(null);
  const [timing, setTiming] = useState(initialTiming);
  const [savedJson, setSavedJson] = useState(() => JSON.stringify(initialTiming));
  const [hist, setHist] = useState({past: [], future: []});
  const [sel, setSel] = useState({li: 0, wi: 0});
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1);
  const [volume, setVolume] = useState(0.85);
  const [muted, setMuted] = useState(false);
  const [loop, setLoop] = useState(false);
  const [snap, setSnap] = useState(true);
  const [follow, setFollow] = useState(true);
  const [guides, setGuides] = useState(false);
  const [pps, setPpsRaw] = useState(40);
  const [tlWidth, setTlWidth] = useState(0);
  const [fit, setFit] = useState(true);
  // pas penuh: seluruh potongan tepat mengisi lebar timeline (tanpa sisa, tanpa scroll)
  const fitPps = tlWidth > 0 ? (tlWidth - 2 * TL_PAD) / DUR : 40;
  const MAX_PPS = 600;
  const setPps = useCallback(
    (fn) =>
      setPpsRaw((v) => {
        const n = clamp(typeof fn === 'function' ? fn(v) : fn, fitPps, MAX_PPS);
        setFit(n <= fitPps * 1.001);
        return n;
      }),
    [fitPps],
  );
  const fitTimeline = useCallback(() => {
    setFit(true);
    setPpsRaw(fitPps);
  }, [fitPps]);
  useEffect(() => {
    if (fit) setPpsRaw(fitPps);
    else setPpsRaw((v) => Math.max(v, fitPps));
  }, [fitPps, fit]);
  const [tapMode, setTapMode] = useState(false);
  const [tab, setTab] = useState(summary.hasClip ? 'lyrics' : 'project');
  const [busy, setBusy] = useState('');
  const [meta, setMeta] = useState(() => ({
    title: P0.title,
    artist: P0.artist || '',
    credit: P0.credit || '',
    theme: P0.theme || 'dawn',
    style: P0.style || 'code-3d',
    styleRefUrl: P0.styleRefUrl || '',
    customTheme: P0.customTheme || null,
    customStyle: P0.customStyle || null,
    language: P0.language || '',
    start: fmt(P0.start),
    end: fmt(P0.end),
    lyricsText: lyricsToText(P0.lyrics),
  }));
  const [metaSaved, setMetaSaved] = useState(meta);
  const [model, setModel] = useState(['base', 'small', 'medium'].includes(P0.analysis?.whisperModel) ? P0.analysis.whisperModel : 'small');
  const [showRender, setShowRender] = useState(false);
  const [showQueue, setShowQueue] = useState(false);
  const [projects, setProjects] = useState([]);
  const [switcher, setSwitcher] = useState(false);
  const [confirm, setConfirm] = useState(null);

  useEffect(() => {
    api.projects().then(setProjects).catch(() => {});
  }, []);

  const dirty = JSON.stringify(timing) !== savedJson;
  const metaDirty = JSON.stringify(meta) !== JSON.stringify(metaSaved);
  const running = job?.state === 'running';

  // proyek untuk pratinjau (tema/judul/kredit/gaya langsung terlihat)
  const liveData = useMemo(
    () => ({
      ...data,
      project: {
        ...P0,
        title: meta.title || P0.title,
        artist: meta.artist,
        credit: meta.credit,
        theme: meta.theme,
        style: meta.style,
        customTheme: meta.customTheme,
        customStyle: meta.customStyle,
      },
    }),
    [data, P0, meta.title, meta.artist, meta.credit, meta.theme, meta.style, meta.customTheme, meta.customStyle],
  );
  const model_ = useMemo(
    () =>
      buildLines(P0, timing).map((ln, li) => ({
        li,
        big: !!ln.big,
        words: ln.words.map((w, wi) => ({li, wi, text: w.text, bg: w.bg, start: w.start, end: w.end})),
      })),
    [P0, timing],
  );
  const flat = useMemo(() => model_.flatMap((l) => l.words), [model_]);
  const sec = frame / FPS;
  const selWord = model_[sel.li]?.words[sel.wi];
  const inputProps = useMemo(() => ({data: liveData, timing}), [liveData, timing]);

  // ---------- riwayat ----------
  const commit = useCallback((next, prev) => {
    setHist((h) => ({past: [...h.past.slice(-80), prev], future: []}));
    setTiming(next);
  }, []);
  const edit = useCallback((fn) => {
    setTiming((cur) => {
      const next = clone(cur);
      fn(next);
      setHist((h) => ({past: [...h.past.slice(-80), cur], future: []}));
      return next;
    });
  }, []);
  const undo = useCallback(() => {
    setHist((h) => {
      if (!h.past.length) return h;
      const prev = h.past[h.past.length - 1];
      setTiming((cur) => {
        h.future = [cur, ...h.future];
        return prev;
      });
      return {past: h.past.slice(0, -1), future: h.future};
    });
  }, []);
  const redo = useCallback(() => {
    setHist((h) => {
      if (!h.future.length) return h;
      const [nxt, ...rest] = h.future;
      setTiming((cur) => {
        h.past = [...h.past, cur];
        return nxt;
      });
      return {past: h.past, future: rest};
    });
  }, []);

  // ---------- player ----------
  const seek = useCallback(
    (s) => {
      const f = clamp(Math.round(s * FPS), 0, TOTAL - 1);
      player.current?.seekTo(f);
      setFrame(f);
    },
    [FPS, TOTAL],
  );
  const togglePlay = useCallback((e) => {
    const p = player.current;
    if (!p) return;
    p.isPlaying() ? p.pause() : p.play(e);
  }, []);
  useEffect(() => {
    const p = player.current;
    if (!p) return;
    const onFrame = (e) => setFrame(e.detail.frame);
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    p.addEventListener('frameupdate', onFrame);
    p.addEventListener('play', onPlay);
    p.addEventListener('pause', onPause);
    p.addEventListener('ended', onPause);
    return () => {
      p.removeEventListener('frameupdate', onFrame);
      p.removeEventListener('play', onPlay);
      p.removeEventListener('pause', onPause);
      p.removeEventListener('ended', onPause);
    };
  }, []);
  useEffect(() => {
    player.current?.setVolume(volume);
  }, [volume]);
  useEffect(() => {
    muted ? player.current?.mute() : player.current?.unmute();
  }, [muted]);
  const selLine = model_[sel.li];
  useEffect(() => {
    if (!loop || !playing || !selLine?.words.length) return;
    const a = selLine.words[0].start - 0.4;
    const b = selLine.words.at(-1).end + 0.3;
    if (sec > b || sec < a - 0.5) seek(Math.max(0, a));
  }, [sec, loop, playing, selLine, seek]);

  const liveIdx = useMemo(() => {
    let k = -1;
    flat.forEach((w, i) => {
      if (w.start <= sec) k = i;
    });
    return k;
  }, [flat, sec]);

  // ---------- operasi timing ----------
  const setWord = useCallback(
    (li, wi, s, e) =>
      edit((t) => {
        const ns = clamp(r2(s), 0, DUR - MIN_LEN);
        t[li][wi] = [ns, clamp(r2(Math.max(e, ns + MIN_LEN)), MIN_LEN, DUR)];
      }),
    [edit, DUR],
  );
  const shiftWords = useCallback(
    (pred, dt) =>
      edit((t) =>
        t.forEach((l, li) =>
          l.forEach((w, wi) => {
            if (pred(li, wi)) {
              w[0] = clamp(r2(w[0] + dt), 0, DUR - MIN_LEN);
              w[1] = clamp(r2(w[1] + dt), w[0] + MIN_LEN, DUR);
            }
          }),
        ),
      ),
    [edit, DUR],
  );
  const nudgeWord = (dt) => shiftWords((li, wi) => li === sel.li && wi === sel.wi, dt);
  const nudgeLine = (li, dt) => shiftWords((l) => l === li, dt);
  const nudgeAll = (dt) => shiftWords(() => true, dt);
  const flatIndex = (li, wi) => flat.findIndex((w) => w.li === li && w.wi === wi);
  const selectFlat = (k, doSeek = false) => {
    const w = flat[clamp(k, 0, flat.length - 1)];
    if (!w) return;
    setSel({li: w.li, wi: w.wi});
    if (doSeek) seek(w.start);
  };
  const setStartHere = () => selWord && setWord(sel.li, sel.wi, sec, Math.max(selWord.end, sec + MIN_LEN));
  const setEndHere = () => selWord && setWord(sel.li, sel.wi, Math.min(selWord.start, sec - MIN_LEN), sec);

  const tap = useCallback(() => {
    const k = flatIndex(sel.li, sel.wi);
    if (k < 0) return;
    const t0 = r2(sec);
    edit((t) => {
      const w = flat[k];
      const cur = t[w.li][w.wi];
      const len = Math.max(0.2, cur[1] - cur[0]);
      t[w.li][w.wi] = [t0, r2(Math.min(DUR, t0 + len))];
      const prev = flat[k - 1];
      if (prev && t[prev.li][prev.wi][1] > t0 - 0.02) t[prev.li][prev.wi][1] = r2(Math.max(t[prev.li][prev.wi][0] + MIN_LEN, t0 - 0.02));
    });
    const nx = flat[k + 1];
    if (nx) setSel({li: nx.li, wi: nx.wi});
    else {
      setTapMode(false);
      toast('Tap-to-sync selesai sampai kata terakhir', 'ok');
    }
  }, [sel, sec, flat, edit, toast, DUR]);

  // ---------- simpan ----------
  const save = useCallback(async () => {
    if (stale) {
      toast('Lirik berubah sejak analisis — jalankan “Analisis timing” dulu', 'err');
      return false;
    }
    setBusy('save');
    try {
      await api.saveTiming(id, timing);
      setSavedJson(JSON.stringify(timing));
      renders.refresh();
      toast('Timing tersimpan', 'ok');
      return true;
    } catch (e) {
      toast(`Gagal menyimpan: ${e.message}`, 'err');
      return false;
    } finally {
      setBusy('');
    }
  }, [timing, toast, id, stale]);

  const reloadTiming = async () => {
    const t = await api.timing(id);
    if (!timingMatches(P0.lyrics, t)) return toast('Timing di file tidak cocok dengan lirik', 'err');
    commit(t, timing);
    setSavedJson(JSON.stringify(t));
    toast('Dimuat ulang dari file tersimpan', 'info');
  };

  const saveMeta = async () => {
    try {
      const r = await api.update(id, {
        title: meta.title,
        artist: meta.artist,
        credit: meta.credit,
        theme: meta.theme,
        style: meta.style,
        styleRefUrl: meta.styleRefUrl,
        customTheme: meta.customTheme,
        customStyle: meta.customStyle,
        language: meta.language,
        start: parseTime(meta.start),
        end: parseTime(meta.end),
        lyricsText: meta.lyricsText,
      });
      setMetaSaved(meta);
      if (r.needsAnalysis) {
        toast(r.needsAnalysis === 'all' ? 'Potongan berubah — menganalisis ulang semua' : 'Lirik berubah — menyusun ulang timing', 'info');
        await analyze({model, steps: r.needsAnalysis});
        reload();
      } else {
        renders.refresh();
        toast('Pengaturan tersimpan', 'ok');
        if (meta.lyricsText !== metaSaved.lyricsText) reload();
      }
    } catch (e) {
      toast(e.message, 'err');
    }
  };

  const snapshot = async () => {
    if (!summary.hasClip) return toast('Analisis dulu sebelum snapshot', 'err');
    if ((dirty && !(await save())) || (metaDirty && (await saveMeta(), false))) return;
    setBusy('still');
    toast(`Membuat snapshot frame ${frame}…`, 'info');
    try {
      const j = await api.still(id, frame);
      toast(`Snapshot tersimpan: ${j.file}`, 'ok', {label: 'Lihat', run: () => api.open(j.file)});
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy('');
    }
  };

  const openRender = async () => {
    if (!summary.hasClip) return toast('Proyek belum dianalisis', 'err');
    if (dirty && !(await save())) return;
    if (metaDirty) await saveMeta();
    setShowRender(true);
  };

  const fixSync = async () => {
    if (!summary.hasClip) return toast('Proyek belum dianalisis', 'err');
    if (running) return toast('Penyelarasan sedang berjalan, tunggu selesai', 'info');
    setBusy('fix');
    try {
      if (metaDirty) await saveMeta();
      await startFixSync();
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy('');
    }
  };

  const activeExport = renders.list.find((r) => r.id === id && !r.stale && (!r.cloud || r.full) && ['queued', 'rendering'].includes(r.state));
  const exportPct = activeExport?.total ? Math.round((activeExport.frame / activeExport.total) * 100) : 0;

  const saveVideoToFolder = async () => {
    if (!summary.hasClip) return toast('Analisis lagu dulu sebelum menyimpan video', 'err');
    if (running) return toast('Tunggu proses penyelarasan selesai dulu', 'info');
    if (activeExport && (!activeExport.cloud || (!dirty && !metaDirty))) {
      renders.markDownload?.(activeExport.rid);
      setShowQueue(true);
      return toast(`Video sedang disiapkan (${exportPct}%) — akan otomatis ter-download saat selesai`, 'info');
    }
    setBusy('export');
    try {
      const hadUnsaved = dirty || metaDirty;
      if (dirty && !(await save())) return;
      if (metaDirty) await saveMeta();
      const ready = api.readyVideo(id);
      if (ready) {
        api.downloadVideo(ready);
        toast(`Mengunduh video ${ready}…`, 'ok');
        return;
      }
      const latest = !hadUnsaved ? await api.project(id).catch(() => summary) : null;
      if (!hadUnsaved && latest?.output?.fresh) {
        if (latest.output.cloudId) await api.downloadCloudVideo(latest.output.cloudId);
        else api.downloadVideo(latest.output.file);
        toast(`Mengunduh video ${latest.output.file}…`, 'ok');
        return;
      }
      const r = await api.render(id, {crf: 18});
      renders.markDownload?.(r.rid);
      renders.refresh();
      setShowQueue(true);
      toast('Menyiapkan file MP4 — akan otomatis ter-download ke browser saat selesai…', 'info');
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy('');
    }
  };

  const fullscreen = () => player.current?.requestFullscreen?.();

  // ---------- keyboard ----------
  useEffect(() => {
    const onKey = (e) => {
      const typing = ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName);
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (ctrl && k === 's') return e.preventDefault(), metaDirty && tab === 'project' ? saveMeta() : save();
      if (typing) return;
      if (ctrl && k === 'z' && !e.shiftKey) return e.preventDefault(), undo();
      if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) return e.preventDefault(), redo();
      if (ctrl) return;
      const step = e.shiftKey ? 0.1 : 0.01;
      switch (e.key) {
        case ' ':
          e.preventDefault();
          return togglePlay();
        case 'ArrowLeft':
          e.preventDefault();
          if (e.altKey) return selectFlat(flatIndex(sel.li, sel.wi) - 1, true);
          return seek(sec - (e.shiftKey ? 1 : 1 / FPS));
        case 'ArrowRight':
          e.preventDefault();
          if (e.altKey) return selectFlat(flatIndex(sel.li, sel.wi) + 1, true);
          return seek(sec + (e.shiftKey ? 1 : 1 / FPS));
        case 'Home':
          return seek(0);
        case 'End':
          return seek(DUR);
        case '[':
          return nudgeWord(-step);
        case ']':
          return nudgeWord(step);
        case '{':
          return nudgeWord(-0.1);
        case '}':
          return nudgeWord(0.1);
        default:
      }
      if (k === 'i') return setStartHere();
      if (k === 'o') return setEndHere();
      if (k === 't') return tapMode ? tap() : (setTapMode(true), toast('Mode Tap aktif: tekan T tepat saat kata terpilih dinyanyikan', 'info'));
      if (k === 'escape') return setTapMode(false);
      if (k === 'l') return setLoop((v) => !v);
      if (k === 'm') return setMuted((v) => !v);
      if (k === 'g') return setGuides((v) => !v);
      if (k === 'n') return setSnap((v) => !v);
      if (k === 'f') return setFollow((v) => !v);
      if (k === 'r') return openRender();
      if (e.key === '=' || e.key === '+') return setPps((v) => v * 1.25);
      if (e.key === '-') return setPps((v) => v / 1.25);
      if (e.key === '0') return fitTimeline();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    const warn = (e) => {
      if (dirty || metaDirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, metaDirty]);

  const leave = (target) => {
    if (dirty || metaDirty)
      return setConfirm({
        title: 'Ada perubahan belum disimpan',
        text: 'Tinggalkan proyek ini tanpa menyimpan? Perubahan timing / pengaturan akan hilang.',
        okLabel: 'Tinggalkan',
        danger: true,
        onOk: () => go(target),
      });
    go(target);
  };

  const lineNow = model_.findIndex((l) => l.words.length && l.words[0].start - 0.35 <= sec && sec <= (model_[l.li + 1]?.words[0]?.start ?? DUR));
  const theme = meta.theme === 'tiktok' && meta.customTheme ? meta.customTheme : THEMES[meta.theme] || THEMES.dawn;

  // =====================================================================
  return (
    <div className={`app ${tapMode ? 'tapping' : ''}`}>
      {/* ---------------- HEADER ---------------- */}
      <header className="topbar">
        <button className="home-btn" onClick={() => leave(null)} title="Kembali ke galeri">
          <Icon name="grid" size={17} />
        </button>
        <div className="switcher">
          <button className="sw-btn" onClick={() => setSwitcher((v) => !v)}>
            <span className="sw-dot" style={{background: `linear-gradient(135deg, ${theme.swatch[0]}, ${theme.swatch[1]})`}} />
            <span className="sw-text">
              <b>{meta.title || P0.title}</b>
              <small>
                {meta.artist || '—'} · {fmt(P0.start)} → {fmt(P0.end)}
              </small>
            </span>
            <Icon name="chevronDown" size={15} />
          </button>
          {switcher ? (
            <div className="menu sw-menu" onMouseLeave={() => setSwitcher(false)}>
              <div className="menu-label">Komposisi / proyek</div>
              {projects.map((p) => (
                <button key={p.id} className={p.id === id ? 'on' : ''} onClick={() => (setSwitcher(false), p.id !== id && leave(p.id))}>
                  <span className="sw-dot" style={{background: `linear-gradient(135deg, ${(THEMES[p.theme] || THEMES.dawn).swatch.join(',')})`}} />
                  <span className="sw-text">
                    <b>{p.title}</b>
                    <small>
                      {p.id} · {Math.round(p.end - p.start)} dtk
                    </small>
                  </span>
                </button>
              ))}
              <button onClick={() => (setSwitcher(false), leave(null))}>
                <Icon name="plus" size={15} /> Proyek baru di galeri
              </button>
            </div>
          ) : null}
        </div>
        <div className="comp-chip">
          <span className="dot live" /> {id}
          <span className="sep" />
          1080×1920
          <span className="sep" />
          {FPS} fps
          <span className="sep" />
          {DUR.toFixed(1)} dtk
        </div>
        <div className={`save-chip ${dirty || metaDirty ? 'dirty' : 'clean'}`}>
          {busy === 'save' ? 'Menyimpan…' : dirty || metaDirty ? '● Belum disimpan' : '✓ Tersimpan'}
        </div>
        <div className="top-actions">
          <IconBtn icon="undo" tip="Undo (Ctrl+Z)" onClick={undo} disabled={!hist.past.length} />
          <IconBtn icon="redo" tip="Redo (Ctrl+Y)" onClick={redo} disabled={!hist.future.length} />
          <span className="vsep" />
          <IconBtn
            icon="download"
            tip="Simpan perubahan & download video MP4 ke browser"
            onClick={saveVideoToFolder}
            disabled={!summary.hasClip || running || busy === 'export'}
            label={activeExport ? `Unduh ${exportPct}%` : busy === 'export' ? 'Menyiapkan…' : 'Simpan'}
          />
          <IconBtn icon="camera" tip="Snapshot frame ini ke PNG" onClick={snapshot} disabled={busy === 'still'} label="Snapshot" />
          <IconBtn icon="folder" tip="Buka folder output" onClick={() => api.open()} />
          <RenderQueueButton renders={renders} onClick={() => setShowQueue((v) => !v)} />
          <IconBtn
            icon="wand"
            tip="Perbaiki & sesuaikan kecepatan lirik per kata dengan lagu (tanpa render ulang)"
            onClick={fixSync}
            disabled={!summary.hasClip || running || busy === 'fix'}
            label={running ? 'Menyelaraskan…' : busy === 'fix' ? 'Memulai…' : 'Perbaiki'}
          />
          <button className="btn-render" onClick={openRender} title="Simpan lalu render MP4 (R)">
            <Icon name="render" size={17} /> Render
          </button>
          {auth?.user ? (
            <div className="user-wrap">
              <button className="user-pill compact" onClick={() => setShowUserMenu((v) => !v)} title={`${auth.user.name} (${auth.user.email})`}>
                <span className="user-av">{auth.user.name.slice(0, 1).toUpperCase()}</span>
              </button>
              {showUserMenu ? (
                <div className="menu user-menu" onMouseLeave={() => setShowUserMenu(false)}>
                  <div className="menu-label">
                    <b>{auth.user.name}</b>
                    <small>{auth.user.email}</small>
                  </div>
                  <button
                    onClick={() => {
                      setShowUserMenu(false);
                      auth.logout();
                    }}
                  >
                    <Icon name="logout" size={14} /> Keluar
                  </button>
                </div>
              ) : null}
            </div>
          ) : (
            <IconBtn icon="user" tip="Masuk / Daftar akun" onClick={() => auth?.open('login')} />
          )}
        </div>
      </header>

      {/* ---------------- KIRI ---------------- */}
      <aside className="panel left">
        <div className="tabs three">
          <button className={tab === 'lyrics' ? 'on' : ''} onClick={() => setTab('lyrics')}>
            <Icon name="list" size={15} /> Lirik
          </button>
          <button className={tab === 'project' ? 'on' : ''} onClick={() => setTab('project')}>
            <Icon name="settings" size={15} /> Proyek {metaDirty ? <i className="dot-dirty" /> : null}
          </button>
          <button className={tab === 'keys' ? 'on' : ''} onClick={() => setTab('keys')}>
            <Icon name="keyboard" size={15} /> Tombol
          </button>
        </div>
        {tab === 'lyrics' ? (
          <div className="lyric-list">
            {stale && summary.hasClip ? (
              <div className="banner warn">
                <Icon name="info" size={15} /> Lirik berubah sejak analisis terakhir.
                <button className="accent small" onClick={() => analyze({model, steps: 'timing'})} disabled={running}>
                  Susun ulang timing
                </button>
              </div>
            ) : null}
            {model_.map((l) => {
              const c = LINE_COLORS[l.li % LINE_COLORS.length];
              const a = l.words[0]?.start ?? 0;
              const b = l.words.at(-1)?.end ?? 0;
              return (
                <div key={l.li} className={`lyric-card ${sel.li === l.li ? 'sel' : ''} ${lineNow === l.li ? 'now' : ''}`} style={{'--c': c}}>
                  <div className="lc-head">
                    <span className="lc-num">{String(l.li + 1).padStart(2, '0')}</span>
                    <span className="lc-time">
                      {env.songTime(a)} – {env.songTime(b)}
                    </span>
                    {l.big ? <span className="badge">klimaks</span> : null}
                    <div className="lc-actions">
                      <button title="Geser baris −0.05 dtk" onClick={() => nudgeLine(l.li, -0.05)}>
                        −
                      </button>
                      <button title="Geser baris +0.05 dtk" onClick={() => nudgeLine(l.li, 0.05)}>
                        +
                      </button>
                      <button
                        title="Putar baris ini"
                        onClick={(e) => {
                          setSel({li: l.li, wi: 0});
                          seek(Math.max(0, a - 0.5));
                          player.current?.play(e);
                        }}
                      >
                        <Icon name="play" size={11} />
                      </button>
                    </div>
                  </div>
                  <div className="lc-words">
                    {l.words.map((w) => {
                      const k = flatIndex(w.li, w.wi);
                      const state = k < liveIdx ? 'past' : k === liveIdx ? 'live' : '';
                      return (
                        <span
                          key={w.wi}
                          className={`chip ${w.bg ? 'bg' : ''} ${state} ${sel.li === w.li && sel.wi === w.wi ? 'sel' : ''}`}
                          onClick={() => {
                            setSel({li: w.li, wi: w.wi});
                            seek(w.start);
                          }}
                        >
                          {w.text}
                        </span>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        ) : tab === 'project' ? (
          <ProjectPanel
            meta={meta}
            setMeta={setMeta}
            metaDirty={metaDirty}
            saveMeta={saveMeta}
            revert={() => setMeta(metaSaved)}
            summary={summary}
            model={model}
            setModel={setModel}
            analyze={analyze}
            running={running}
          />
        ) : (
          <Shortcuts />
        )}
      </aside>

      {/* ---------------- TENGAH: PREVIEW ---------------- */}
      <main className="stage">
        <div className="stage-bar">
          <span className="stage-title">Pratinjau</span>
          <span className="pill">{lineNow >= 0 ? `Baris ${lineNow + 1} / ${model_.length}` : 'Intro'}</span>
          <span className="pill">
            Bar {Math.max(1, Math.floor((sec - (P0.beatOffset || 0)) / (BEAT * 4)) + 1)} · {P0.bpm} BPM
          </span>
          <span className="pill theme-pill">
            <i style={{background: `linear-gradient(90deg, ${theme.swatch[0]}, ${theme.swatch[1]})`}} /> {theme.label}
          </span>
          <div className="grow" />
          <Toggle icon="guides" on={guides} onClick={() => setGuides((v) => !v)} tip="Garis bantu safe-area (G)" />
          <IconBtn icon="fullscreen" tip="Layar penuh" onClick={fullscreen} />
        </div>
        <div className="device-wrap">
          <div className="device">
            <Player
              ref={player}
              component={LyricVideo}
              inputProps={inputProps}
              durationInFrames={TOTAL}
              fps={FPS}
              compositionWidth={1080}
              compositionHeight={1920}
              playbackRate={rate}
              style={{width: '100%', height: '100%'}}
              controls={false}
              clickToPlay={!tapMode && !running && summary.hasClip}
              spaceKeyToPlayOrPause={false}
              acknowledgeRemotionLicense
            />
            {!playing && !running && summary.hasClip ? (
              <button className="device-play-fab" onClick={togglePlay} title="Putar pratinjau">
                <Icon name="play" size={26} />
              </button>
            ) : null}
            {guides ? (
              <div className="guides">
                <div className="safe" />
                <div className="cx" />
                <div className="cy" />
              </div>
            ) : null}
            {tapMode ? (
              <div className="tap-banner">
                <Icon name="tap" size={16} /> Tekan <kbd>T</kbd> saat “{selWord?.text}” dinyanyikan · <kbd>Esc</kbd> keluar
              </div>
            ) : null}
            {running || !summary.hasClip ? (
              <div className="analysis-overlay">
                {running ? (
                  <>
                    <div className="ring" style={{'--p': job.pct}}>
                      <span>{job.pct}%</span>
                    </div>
                    <b>Menganalisis lagu…</b>
                    <p>{job.msg}</p>
                    <button className="ghost small" onClick={cancelJob}>
                      Batalkan
                    </button>
                  </>
                ) : (
                  <>
                    <Icon name="wand" size={30} />
                    <b>{job?.state === 'error' ? 'Analisis gagal' : 'Belum dianalisis'}</b>
                    <p>{job?.state === 'error' ? job.error : summary.hasSource ? 'Jalankan analisis untuk memotong lagu & menyusun timing per kata.' : 'Unggah lagu dulu.'}</p>
                    {summary.hasSource ? (
                      <button className="accent solid" onClick={() => analyze({model, steps: 'all'})}>
                        <Icon name="wand" size={15} /> Analisis sekarang
                      </button>
                    ) : null}
                  </>
                )}
              </div>
            ) : null}
          </div>
        </div>
      </main>

      {/* ---------------- KANAN: INSPECTOR ---------------- */}
      <aside className="panel right">
        <Section title="Kata terpilih" icon="clock">
          {selWord ? (
            <>
              <div className="word-hero" style={{'--c': LINE_COLORS[sel.li % LINE_COLORS.length]}}>
                <div className="wh-text">{selWord.text}</div>
                <div className="wh-meta">
                  Baris {sel.li + 1} · kata {sel.wi + 1}/{model_[sel.li].words.length}
                  {selWord.bg ? ' · backing vocal' : ''}
                </div>
                <div className="wh-nav">
                  <button onClick={() => selectFlat(flatIndex(sel.li, sel.wi) - 1, true)}>‹ Sebelumnya</button>
                  <button onClick={() => selectFlat(flatIndex(sel.li, sel.wi) + 1, true)}>Berikutnya ›</button>
                </div>
              </div>
              <div className="fields">
                <TimeField env={env} label="Mulai" value={selWord.start} onChange={(v) => setWord(sel.li, sel.wi, v, Math.max(selWord.end, v + MIN_LEN))} />
                <TimeField env={env} label="Selesai" value={selWord.end} onChange={(v) => setWord(sel.li, sel.wi, Math.min(selWord.start, v - MIN_LEN), v)} />
              </div>
              <div className="dur">
                Durasi <b>{(selWord.end - selWord.start).toFixed(2)} dtk</b>
              </div>
              <div className="btn-row">
                <button className="ghost" onClick={setStartHere} title="Set mulai = playhead (I)">
                  <Icon name="startMark" size={15} /> Mulai di sini <kbd>I</kbd>
                </button>
                <button className="ghost" onClick={setEndHere} title="Set selesai = playhead (O)">
                  <Icon name="endMark" size={15} /> Selesai di sini <kbd>O</kbd>
                </button>
              </div>
              <div className="nudge-grid">
                {[-0.1, -0.05, -0.01, 0.01, 0.05, 0.1].map((d) => (
                  <button key={d} onClick={() => nudgeWord(d)}>
                    {d > 0 ? '+' : '−'}
                    {Math.abs(d).toFixed(2)}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <div className="muted">Pilih kata di timeline atau daftar lirik.</div>
          )}
        </Section>

        <Section title="Sinkron cepat" icon="tap">
          <p className="hint">
            Nyalakan <b>Tap-to-sync</b>, putar lagu (pelan 0.5× lebih mudah), lalu tekan <kbd>T</kbd> tepat setiap kata dinyanyikan. Kata otomatis
            maju ke berikutnya.
          </p>
          <button className={`wide ${tapMode ? 'danger' : 'accent'}`} onClick={() => setTapMode((v) => !v)}>
            <Icon name="tap" size={16} /> {tapMode ? 'Matikan Tap-to-sync' : 'Mulai Tap-to-sync'}
          </button>
          {tapMode ? (
            <button className="wide ghost" onClick={tap}>
              Ketuk sekarang <kbd>T</kbd>
            </button>
          ) : null}
        </Section>

        <Section title="Geser massal" icon="shift">
          <div className="mass">
            <span>Baris {sel.li + 1}</span>
            <div className="seg">
              <button onClick={() => nudgeLine(sel.li, -0.25)}>−0.25</button>
              <button onClick={() => nudgeLine(sel.li, -0.05)}>−0.05</button>
              <button onClick={() => nudgeLine(sel.li, 0.05)}>+0.05</button>
              <button onClick={() => nudgeLine(sel.li, 0.25)}>+0.25</button>
            </div>
          </div>
          <div className="mass">
            <span>Semua lirik</span>
            <div className="seg">
              <button onClick={() => nudgeAll(-0.1)}>−0.10</button>
              <button onClick={() => nudgeAll(-0.02)}>−0.02</button>
              <button onClick={() => nudgeAll(0.02)}>+0.02</button>
              <button onClick={() => nudgeAll(0.1)}>+0.10</button>
            </div>
          </div>
          <button className="wide ghost" onClick={reloadTiming}>
            <Icon name="reset" size={15} /> Muat ulang dari file tersimpan
          </button>
        </Section>

        <Section title="Analisis otomatis" icon="wand">
          <p className="hint">
            {P0.analysis?.whisperModel === 'browser-sync'
              ? 'Timing masih dibagi rata, belum mendengarkan lagu. Klik Perbaiki untuk mencocokkannya.'
              : P0.analysis
              ? `Terakhir: ${P0.analysis.matchedWords ?? '?'}/${P0.analysis.totalWords ?? '?'} kata terdengar jelas · vokal ${P0.analysis.separation || '?'} · Whisper ${P0.analysis.whisperModel || '?'}.`
              : 'Belum pernah dianalisis.'}
          </p>
          <div className="seg full">
            {MODELS.map(([v, l]) => (
              <button key={v} className={model === v ? 'on' : ''} onClick={() => setModel(v)}>
                {l}
              </button>
            ))}
          </div>
          <div className="btn-row">
            <button
              className="ghost"
              disabled={running || !summary.hasSource}
              onClick={() =>
                setConfirm({
                  title: 'Susun ulang timing?',
                  text: 'Timing semua kata akan diganti hasil analisis baru (editan manual yang sudah disimpan akan tertimpa; cadangan pertama disimpan di .studio/work).',
                  okLabel: 'Susun ulang',
                  onOk: () => analyze({model, steps: 'timing'}),
                })
              }
            >
              <Icon name="wand" size={15} /> Timing saja
            </button>
            <button
              className="ghost"
              disabled={running || !summary.hasSource}
              onClick={() =>
                setConfirm({
                  title: 'Analisis ulang semuanya?',
                  text: 'Lagu dipotong ulang, energi/tempo dihitung ulang, vokal dipisah ulang, lalu timing disusun ulang. Bisa memakan beberapa menit.',
                  okLabel: 'Analisis ulang',
                  onOk: () => analyze({model, steps: 'all'}),
                })
              }
            >
              <Icon name="reset" size={15} /> Semua
            </button>
          </div>
        </Section>
      </aside>

      {/* ---------------- TRANSPORT ---------------- */}
      <div className="transport">
        <div className="timecode">
          <div className="tc-main">{env.songTime(sec)}</div>
          <div className="tc-sub">
            {sec.toFixed(2)}s · frame {frame}/{TOTAL - 1}
          </div>
        </div>
        <div className="tp-buttons">
          <IconBtn icon="toStart" tip="Ke awal (Home)" onClick={() => seek(0)} />
          <IconBtn icon="back1s" tip="Mundur 1 dtk (Shift+←)" onClick={() => seek(sec - 1)} />
          <IconBtn icon="stepBack" tip="Mundur 1 frame (←)" onClick={() => seek(sec - 1 / FPS)} />
          <button className="play" onClick={togglePlay} title="Play / Pause (Spasi)">
            <Icon name={playing ? 'pause' : 'play'} size={22} />
          </button>
          <IconBtn icon="stepFwd" tip="Maju 1 frame (→)" onClick={() => seek(sec + 1 / FPS)} />
          <IconBtn icon="fwd1s" tip="Maju 1 dtk (Shift+→)" onClick={() => seek(sec + 1)} />
          <IconBtn icon="toEnd" tip="Ke akhir (End)" onClick={() => seek(DUR)} />
          <Toggle icon="loop" on={loop} onClick={() => setLoop((v) => !v)} tip="Ulangi baris terpilih (L)" />
        </div>
        <div className="tp-right">
          <div className="speed">
            {[0.25, 0.5, 0.75, 1].map((r) => (
              <button key={r} className={rate === r ? 'on' : ''} onClick={() => setRate(r)}>
                {r}×
              </button>
            ))}
          </div>
          <div className="vol">
            <IconBtn icon={muted || volume === 0 ? 'mute' : 'volume'} tip="Mute (M)" onClick={() => setMuted((v) => !v)} />
            <input type="range" min={0} max={1} step={0.01} value={muted ? 0 : volume} onChange={(e) => (setVolume(+e.target.value), setMuted(false))} />
          </div>
          <span className="vsep" />
          <Toggle icon="magnet" on={snap} onClick={() => setSnap((v) => !v)} tip="Snap ke ketukan & suku kata (N)" />
          <Toggle icon="follow" on={follow} onClick={() => setFollow((v) => !v)} tip="Timeline ikuti playhead (F)" />
          <IconBtn icon="zoomOut" tip="Perkecil timeline (−)" onClick={() => setPps((v) => v / 1.25)} disabled={fit} />
          <input className="zoom" type="range" min={fitPps} max={MAX_PPS} step="any" value={pps} onChange={(e) => setPps(+e.target.value)} />
          <IconBtn icon="zoomIn" tip="Perbesar timeline (+)" onClick={() => setPps((v) => v * 1.25)} />
          <button className={`fit-btn ${fit ? 'on' : ''}`} onClick={fitTimeline} title="Pas penuh: seluruh potongan selebar layar (0)">
            <Icon name="fullscreen" size={14} /> Pas
          </button>
        </div>
      </div>

      {/* ---------------- TIMELINE ---------------- */}
      <Timeline
        env={env}
        model={model_}
        timing={timing}
        setTiming={setTiming}
        commit={commit}
        sel={sel}
        setSel={setSel}
        sec={sec}
        seek={seek}
        pps={pps}
        setPps={setPps}
        onWidth={setTlWidth}
        snap={snap}
        follow={follow}
        playing={playing}
      />

      {showRender ? (
        <RenderDialog project={{...summary, title: meta.title || P0.title}} onClose={() => setShowRender(false)} onQueued={() => (renders.refresh(), setShowQueue(true))} />
      ) : null}
      {showQueue ? <RenderQueue renders={renders} onClose={() => setShowQueue(false)} /> : null}
      {confirm ? <Confirm {...confirm} onClose={() => setConfirm(null)} /> : null}
    </div>
  );
}

// =====================================================================
// PANEL PROYEK (seperti panel props di Remotion)
// =====================================================================
function ProjectPanel({meta, setMeta, metaDirty, saveMeta, revert, summary, running}) {
  const set = (k) => (e) => setMeta({...meta, [k]: e.target.value});
  const lines = meta.lyricsText.split(/\r?\n/).filter((l) => l.trim()).length;

  return (
    <div className="proj-panel">
      <label className="field">
        <span>Judul</span>
        <input value={meta.title} onChange={set('title')} />
      </label>
      <label className="field">
        <span>Penyanyi</span>
        <input value={meta.artist} onChange={set('artist')} />
      </label>
      <label className="field">
        <span>Kredit penutup</span>
        <input value={meta.credit} onChange={set('credit')} />
      </label>
      <div className="field">
        <span>Contoh gaya (link TikTok / upload)</span>
        <StyleReferenceBox
          initialUrl={meta.styleRefUrl || ''}
          compact
          onApplied={(res, refUrl) =>
            setMeta((m) => ({
              ...m,
              style: res.style || m.style,
              theme: res.customTheme ? 'tiktok' : m.theme,
              customTheme: res.customTheme || m.customTheme,
              customStyle: res.customStyle || m.customStyle,
              styleRefUrl: refUrl || m.styleRefUrl,
            }))
          }
        />
      </div>
      <div className="field">
        <span>Konsep & gaya video</span>
        <StylePicker value={meta.style} compact onChange={(style) => setMeta({...meta, style})} />
      </div>
      <div className="field">
        <span>Tema (langsung terlihat di pratinjau)</span>
        <ThemePicker value={meta.theme} customTheme={meta.customTheme} onChange={(theme) => setMeta({...meta, theme})} />
      </div>
      <div className="two tight">
        <label className="field">
          <span>Mulai di lagu</span>
          <input value={meta.start} onChange={set('start')} />
        </label>
        <label className="field">
          <span>Selesai di lagu</span>
          <input value={meta.end} onChange={set('end')} />
        </label>
      </div>
      <label className="field">
        <span>Bahasa vokal</span>
        <select value={meta.language} onChange={set('language')}>
          <option value="">Deteksi otomatis</option>
          <option value="en">Inggris</option>
          <option value="id">Indonesia</option>
          <option value="ko">Korea</option>
          <option value="ja">Jepang</option>
          <option value="es">Spanyol</option>
          <option value="ms">Melayu</option>
        </select>
      </label>
      <label className="field">
        <span>
          Lirik <em>{lines} baris · “!” = klimaks · (kurung) = backing vocal</em>
        </span>
        <textarea value={meta.lyricsText} onChange={set('lyricsText')} spellCheck={false} rows={10} />
      </label>
      <p className="hint">Mengubah potongan → analisis ulang penuh. Mengubah jumlah kata lirik → timing disusun ulang otomatis.</p>
      <div className="btn-row">
        <button className="ghost" onClick={revert} disabled={!metaDirty}>
          Batalkan
        </button>
        <button className="accent solid" onClick={saveMeta} disabled={!metaDirty || running}>
          <Icon name="save" size={15} /> Simpan pengaturan
        </button>
      </div>
      <div className="src-info">
        <Icon name="music" size={14} /> {summary.sourceName || 'Belum ada lagu'}
      </div>
    </div>
  );
}

// =====================================================================
// TIMELINE
// =====================================================================
const RULER_H = 30;
const WAVE_H = 70;
const LINE_H = 30;
const WORD_H = 46;

function Timeline({env, model, timing, setTiming, commit, sel, setSel, sec, seek, pps, setPps, onWidth, snap, follow, playing}) {
  const {DUR, vocal, beats, songTime} = env;
  const scroller = useRef(null);
  const canvas = useRef(null);
  const drag = useRef(null);
  const width = DUR * pps + 2 * TL_PAD;
  // lebar area timeline → editor menghitung zoom "pas penuh"
  useEffect(() => {
    const s = scroller.current;
    if (!s) return;
    const ro = new ResizeObserver(() => onWidth(s.clientWidth));
    ro.observe(s);
    onWidth(s.clientWidth);
    return () => ro.disconnect();
  }, [onWidth]);

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.min(width, 32000);
    c.width = w * dpr;
    c.height = WAVE_H * dpr;
    const g = c.getContext('2d');
    g.scale(dpr, dpr);
    g.clearRect(0, 0, w, WAVE_H);
    const mid = WAVE_H / 2;
    const grad = g.createLinearGradient(0, 0, 0, WAVE_H);
    grad.addColorStop(0, 'rgba(169,139,255,0.95)');
    grad.addColorStop(0.5, 'rgba(232,185,106,0.9)');
    grad.addColorStop(1, 'rgba(169,139,255,0.95)');
    g.fillStyle = grad;
    const step = Math.max(1, Math.floor(100 / pps));
    for (let i = 0; i < vocal.wave.length; i += step) {
      const x = i * vocal.hop * pps;
      const v = vocal.wave[i];
      const h = Math.max(1, v * (WAVE_H - 10));
      g.fillRect(x, mid - h / 2, Math.max(1, step * vocal.hop * pps - 0.5), h);
    }
    g.fillStyle = 'rgba(255,255,255,0.35)';
    vocal.onsets.forEach((t) => g.fillRect(t * pps, WAVE_H - 6, 1, 6));
  }, [pps, width, vocal]);

  useEffect(() => {
    const s = scroller.current;
    if (!s || !follow) return;
    const x = sec * pps;
    if (playing) {
      if (x > s.scrollLeft + s.clientWidth * 0.75 || x < s.scrollLeft) s.scrollLeft = x - s.clientWidth * 0.25;
    } else if (x > s.scrollLeft + s.clientWidth - 40 || x < s.scrollLeft + 10) {
      s.scrollLeft = x - s.clientWidth / 2;
    }
  }, [sec, pps, follow, playing]);

  useEffect(() => {
    const s = scroller.current;
    const onWheel = (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      setPps((v) => v * (e.deltaY < 0 ? 1.15 : 1 / 1.15));
    };
    s.addEventListener('wheel', onWheel, {passive: false});
    return () => s.removeEventListener('wheel', onWheel);
  }, [setPps]);

  const xToSec = (clientX) => {
    const s = scroller.current;
    const r = s.getBoundingClientRect();
    return clamp((clientX - r.left + s.scrollLeft - TL_PAD) / pps, 0, DUR);
  };

  const snapT = (t) => {
    if (!snap) return t;
    const tol = 7 / pps;
    let best = t;
    let bd = tol;
    for (const c of [...vocal.onsets, ...beats.map((b) => b.t), sec]) {
      const d = Math.abs(c - t);
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    return best;
  };

  const onRulerDown = (e) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    seek(xToSec(e.clientX));
    const move = (ev) => seek(xToSec(ev.clientX));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const onWordDown = (e, li, wi) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const off = e.clientX - rect.left;
    const mode = off < 7 ? 'l' : off > rect.width - 7 ? 'r' : 'move';
    const before = timing;
    const [s0, e0] = timing[li][wi];
    drag.current = {li, wi, mode, x0: e.clientX, s0, e0, moved: false};
    setSel({li, wi});
    const move = (ev) => {
      const d = drag.current;
      const dt = (ev.clientX - d.x0) / pps;
      if (Math.abs(ev.clientX - d.x0) > 2) d.moved = true;
      if (!d.moved) return;
      let ns = d.s0;
      let ne = d.e0;
      if (d.mode === 'move') {
        ns = snapT(d.s0 + dt);
        ne = ns + (d.e0 - d.s0);
      } else if (d.mode === 'l') ns = Math.min(snapT(d.s0 + dt), d.e0 - MIN_LEN);
      else ne = Math.max(snapT(d.e0 + dt), d.s0 + MIN_LEN);
      ns = clamp(r2(ns), 0, DUR - MIN_LEN);
      ne = clamp(r2(ne), ns + MIN_LEN, DUR);
      setTiming((cur) => {
        const nx = clone(cur);
        nx[li][wi] = [ns, ne];
        return nx;
      });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      const d = drag.current;
      if (d.moved) setTiming((cur) => (commit(cur, before), cur));
      else seek(s0);
      drag.current = null;
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const majorEvery = pps > 220 ? 0.5 : pps > 90 ? 1 : pps > 50 ? 2 : pps > 28 ? 5 : 10;
  const ticks = [];
  for (let t = 0; t <= DUR + 1e-6; t += majorEvery) ticks.push(t);

  return (
    <div className="timeline">
      <div className="tl-labels">
        <div style={{height: RULER_H}} className="tl-label head">
          Waktu lagu
        </div>
        <div style={{height: WAVE_H}} className="tl-label">
          <Icon name="wave" size={14} /> Vokal
        </div>
        <div style={{height: LINE_H}} className="tl-label">
          <Icon name="list" size={14} /> Baris
        </div>
        <div style={{height: WORD_H}} className="tl-label">
          <Icon name="sparkle" size={12} /> Kata
        </div>
      </div>
      <div className="tl-scroll" ref={scroller}>
        <div className="tl-content" style={{width}}>
          <div className="beats">
            {beats.map((b, i) => (
              <div key={i} className={`beat ${b.bar ? 'bar' : ''}`} style={{left: TL_PAD + b.t * pps}}>
                {b.bar && pps > 45 ? <span>{b.n}</span> : null}
              </div>
            ))}
          </div>
          <div className="ruler" style={{height: RULER_H}} onPointerDown={onRulerDown}>
            {ticks.map((t) => (
              <div key={t} className="tick" style={{left: TL_PAD + t * pps}}>
                <span>{songTime(t).replace(/\.\d+$/, majorEvery < 1 ? `.${songTime(t).split('.')[1][0]}` : '')}</span>
              </div>
            ))}
          </div>
          <div className="lane wave" style={{height: WAVE_H}} onPointerDown={onRulerDown}>
            <canvas ref={canvas} style={{position: 'absolute', left: TL_PAD, top: 0, width: Math.min(width, 32000) - 2 * TL_PAD, height: WAVE_H}} />
            {!vocal.wave.length ? <span className="lane-empty">Gelombang vokal muncul setelah analisis</span> : null}
          </div>
          <div className="lane lines" style={{height: LINE_H}}>
            {model.map((l) => {
              if (!l.words.length) return null;
              const a = l.words[0].start;
              const b = l.words.at(-1).end;
              const c = LINE_COLORS[l.li % LINE_COLORS.length];
              return (
                <div
                  key={l.li}
                  className={`line-block ${sel.li === l.li ? 'sel' : ''}`}
                  style={{left: TL_PAD + a * pps, width: Math.max(6, (b - a) * pps), '--c': c}}
                  onPointerDown={() => (setSel({li: l.li, wi: 0}), seek(a))}
                  title={`Baris ${l.li + 1}`}
                >
                  <b>{l.li + 1}</b>
                  {l.big ? ' ✦' : ''}
                </div>
              );
            })}
          </div>
          <div className="lane words" style={{height: WORD_H}}>
            {model.flatMap((l) =>
              l.words.map((w) => {
                const c = LINE_COLORS[l.li % LINE_COLORS.length];
                const isSel = sel.li === w.li && sel.wi === w.wi;
                const live = w.start <= sec && sec < w.end;
                return (
                  <div
                    key={`${w.li}-${w.wi}`}
                    className={`word-block ${w.bg ? 'bg' : ''} ${isSel ? 'sel' : ''} ${live ? 'live' : ''}`}
                    style={{left: TL_PAD + w.start * pps, width: Math.max(5, (w.end - w.start) * pps), '--c': c}}
                    onPointerDown={(e) => onWordDown(e, w.li, w.wi)}
                    title={`${w.text}  ${songTime(w.start)} → ${songTime(w.end)}`}
                  >
                    <i className="h l" />
                    <span>{w.text}</span>
                    <i className="h r" />
                  </div>
                );
              }),
            )}
          </div>
          <div className="playhead" style={{left: TL_PAD + sec * pps}}>
            <div className="ph-head" />
          </div>
        </div>
      </div>
    </div>
  );
}

// =====================================================================
function TimeField({env, label, value, onChange}) {
  const [txt, setTxt] = useState(value.toFixed(2));
  useEffect(() => setTxt(value.toFixed(2)), [value]);
  const apply = () => {
    const v = parseFloat(txt);
    if (Number.isFinite(v)) onChange(clamp(v, 0, env.DUR));
    else setTxt(value.toFixed(2));
  };
  return (
    <label className="tfield">
      <span>{label}</span>
      <div className="tf-row">
        <input value={txt} onChange={(e) => setTxt(e.target.value)} onBlur={apply} onKeyDown={(e) => e.key === 'Enter' && e.target.blur()} />
        <em>dtk</em>
      </div>
      <small>{env.songTime(value)}</small>
    </label>
  );
}

const KEYS = [
  ['Spasi', 'Play / pause'],
  ['← / →', 'Mundur / maju 1 frame'],
  ['Shift + ← / →', 'Mundur / maju 1 detik'],
  ['Alt + ← / →', 'Pilih kata sebelumnya / berikutnya'],
  ['Home / End', 'Ke awal / akhir'],
  ['I', 'Set awal kata = playhead'],
  ['O', 'Set akhir kata = playhead'],
  ['[  ]', 'Geser kata ±0.01 dtk'],
  ['Shift + [  ]', 'Geser kata ±0.1 dtk'],
  ['T', 'Tap-to-sync (ketuk saat kata dinyanyikan)'],
  ['Esc', 'Keluar mode tap / tutup dialog'],
  ['L', 'Ulangi baris terpilih'],
  ['M', 'Mute'],
  ['N', 'Snap on/off'],
  ['F', 'Timeline ikuti playhead'],
  ['G', 'Garis bantu safe-area'],
  ['R', 'Render MP4'],
  ['+ / −  · Ctrl+scroll', 'Zoom timeline'],
  ['0', 'Timeline pas penuh (seluruh potongan selebar layar)'],
  ['Ctrl + Z / Y', 'Undo / redo'],
  ['Ctrl + S', 'Simpan'],
];

function Shortcuts() {
  return (
    <div className="keys">
      {KEYS.map(([k, d]) => (
        <div key={k} className="key-row">
          <kbd>{k}</kbd>
          <span>{d}</span>
        </div>
      ))}
      <p className="hint" style={{marginTop: 14}}>
        Tips: seret blok kata di timeline untuk memindahkan, tarik tepinya untuk mengubah durasi. Snap menempelkan ke ketukan lagu & awal suku kata
        vokal.
      </p>
    </div>
  );
}
