import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from './icons';
import { api, ago, fmtShort, mb } from './api';
import { Confirm, IconBtn, Menu, RenderDialog, RenderQueue, RenderQueueButton, themeBg, useToast } from './ui';
import { THEMES } from '../src/engine/themes';
import NewProject from './NewProject';

const statusOf = (p) => {
  if (p.job?.state === 'running') return { key: 'run', cls: 'run', label: `Menganalisis ${p.job.pct}%` };
  if (p.job?.state === 'error') return { key: 'todo', cls: 'err', label: 'Analisis gagal' };
  if (!p.hasSource) return { key: 'todo', cls: 'draft', label: 'Belum ada lagu' };
  if (!p.hasClip || p.stale || p.status === 'needs-analysis') return { key: 'todo', cls: 'warn', label: 'Perlu analisis' };
  return { key: 'ready', cls: 'ok', label: 'Siap' };
};
const FILTERS = [
  ['all', 'Semua'],
  ['ready', 'Siap'],
  ['todo', 'Perlu analisis'],
  ['mp4', 'Sudah MP4'],
];
const greeting = () => {
  const h = new Date().getHours();
  return h < 11 ? 'Selamat pagi' : h < 15 ? 'Selamat siang' : h < 19 ? 'Selamat sore' : 'Selamat malam';
};

export default function Gallery({ go, renders, auth }) {
  const toast = useToast();
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [list, setList] = useState(null);
  const [env, setEnv] = useState(null);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('recent');
  const [filter, setFilter] = useState('all');
  const [view, setView] = useState(() => localStorage.getItem('gx-view') || 'grid');
  const [showNew, setShowNew] = useState(false);
  const [showQueue, setShowQueue] = useState(false);
  const [showEnv, setShowEnv] = useState(false);
  const [videoUp, setVideoUp] = useState(null);
  const [renderFor, setRenderFor] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [installPrompt, setInstallPrompt] = useState(null);
  const [isInstalled, setIsInstalled] = useState(() =>
    typeof window !== 'undefined' && (window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true),
  );
  const search = useRef(null);

  useEffect(() => {
    const onPrompt = (e) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    const onInstalled = () => {
      setIsInstalled(true);
      setInstallPrompt(null);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const installApp = async () => {
    if (installPrompt) {
      await installPrompt.prompt();
      const res = await installPrompt.userChoice.catch(() => null);
      if (res?.outcome === 'accepted') setInstallPrompt(null);
      return;
    }
    const isIos = /iPad|iPhone|iPod/.test(navigator.userAgent);
    toast(
      isIos
        ? 'Di iPhone/iPad: ketuk tombol Bagikan (Share) di Safari lalu pilih "Tambah ke Layar Utama"'
        : 'Di Chrome HP: ketuk menu titik tiga (⋮) di pojok kanan atas lalu pilih "Tambahkan ke layar utama" / "Install app"',
      'info',
    );
  };

  const refresh = useCallback(() => api.projects().then(setList).catch((e) => toast(e.message, 'err')), [toast]);
  useEffect(() => {
    refresh();
    api.env().then(setEnv).catch(() => { });
  }, [refresh]);
  useEffect(() => localStorage.setItem('gx-view', view), [view]);
  const running = list?.some((p) => p.job?.state === 'running');
  useEffect(() => {
    if (!running) return;
    const id = setInterval(refresh, 1500);
    return () => clearInterval(id);
  }, [running, refresh]);
  // pintasan: "/" cari, "N" video baru
  useEffect(() => {
    const k = (e) => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) || document.querySelector('.modal')) return;
      if (e.key === '/') (e.preventDefault(), search.current?.focus());
      if (e.key.toLowerCase() === 'n') setShowNew(true);
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);

  const askDelete = (p) =>
    setConfirm({
      title: `Hapus “${p.title}”?`,
      text: p.localOnly
        ? 'Proyek, audio, dan MP4-nya dihapus permanen dari akunmu di semua perangkat.'
        : 'Proyek dipindahkan ke folder .studio/trash (masih bisa dikembalikan manual). File MP4 di out/ tidak ikut terhapus.',
      okLabel: 'Hapus',
      danger: true,
      onOk: () =>
        api
          .remove(p.id)
          .then(refresh)
          .then(() => toast(p.localOnly ? `“${p.title}” dihapus` : `“${p.title}” dipindah ke .studio/trash`, 'ok'))
          .catch((e) => toast(e.message, 'err')),
    });
  const duplicate = (p) =>
    api
      .duplicate(p.id)
      .then(refresh)
      .then(() => toast('Proyek diduplikat', 'ok'))
      .catch((e) => toast(e.message, 'err'));

  const all = list || [];
  const counts = useMemo(
    () => ({
      all: all.length,
      ready: all.filter((p) => statusOf(p).key === 'ready').length,
      todo: all.filter((p) => statusOf(p).key !== 'ready').length,
      mp4: all.filter((p) => p.output).length,
    }),
    [all],
  );
  const shown = all
    .filter((p) => `${p.title} ${p.artist}`.toLowerCase().includes(q.toLowerCase()))
    .filter((p) => filter === 'all' || (filter === 'mp4' ? p.output : filter === 'ready' ? statusOf(p).key === 'ready' : statusOf(p).key !== 'ready'))
    .sort((a, b) => (sort === 'name' ? a.title.localeCompare(b.title) : (b.updatedAt || 0) - (a.updatedAt || 0)));
  const totalSec = all.reduce((a, p) => a + (p.end - p.start), 0);
  const totalWords = all.reduce((a, p) => a + (p.words || 0), 0);
  const last = [...all].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
  const mods = env?.modules || {};
  const envOk = env?.python && mods.imageio_ffmpeg;
  const envFull = envOk && mods.demucs && mods.stable_whisper;

  // pilih MP4 hasil render lalu simpan ke Vercel Blob untuk akun ini
  const pickVideo = (p) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'video/mp4,.mp4';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      if (file.size > 300 * 1024 * 1024) return toast('MP4 maksimal 300 MB', 'err');
      setVideoUp({ title: p.title, pct: 0 });
      try {
        await api.uploadVideo(p.id, file, (x) => setVideoUp({ title: p.title, pct: Math.round(x * 100) }));
        toast(`MP4 “${p.title}” tersimpan di cloud`, 'ok');
        await refresh();
      } catch (e) {
        toast(`Gagal menyimpan MP4: ${e.message}`, 'err');
      } finally {
        setVideoUp(null);
      }
    };
    input.click();
  };

  const actions = (p) => [
    { icon: 'edit', label: 'Buka editor', run: () => go(p.id) },
    { icon: 'render', label: 'Render MP4…', run: () => setRenderFor(p), disabled: !p.hasClip },
    { icon: 'copy', label: 'Duplikat', run: () => duplicate(p) },
    p.output?.cloudId
      ? { icon: 'download', label: 'Unduh MP4', run: () => api.downloadCloudVideo(p.id).catch((e) => toast(e.message, 'err')) }
      : p.output
        ? { icon: 'folder', label: 'Tampilkan MP4', run: () => api.open(p.output.file) }
        : null,
    p.localOnly || p.readonly
      ? { icon: 'upload', label: p.output ? 'Ganti MP4 di cloud…' : 'Simpan MP4 ke cloud…', run: () => pickVideo(p), disabled: !!videoUp }
      : null,
    { icon: 'trash', label: 'Hapus…', danger: true, run: () => askDelete(p), disabled: p.job?.state === 'running' },
  ];

  return (
    <div className="gx">
      {/* ================= HEADER ================= */}
      <header className="gx-top">
        <div className="gx-brand">
          <div className="gx-logo">
            <Icon name="sparkle" size={17} />
          </div>
          <div>
            <b>Lyric Studio</b>
            <span>Video lirik sinkron per kata</span>
          </div>
        </div>
        <div className="gx-search">
          <Icon name="list" size={15} />
          <input ref={search} placeholder="Cari judul atau penyanyi…" value={q} onChange={(e) => setQ(e.target.value)} />
          {q ? (
            <button onClick={() => setQ('')} title="Hapus pencarian">
              <Icon name="close" size={13} />
            </button>
          ) : (
            <kbd>/</kbd>
          )}
        </div>
        <div className="grow" />
        <div className="gx-env-wrap">
          <button className={`gx-env ${envFull ? 'ok' : envOk ? 'warn' : env ? 'bad' : ''}`} onClick={() => setShowEnv((v) => !v)} title="Status sistem analisis">
            <i />
            {!env ? 'Memeriksa…' : envFull ? 'Sistem siap' : envOk ? 'Mode dasar' : 'Perlu setup'}
            <Icon name="chevronDown" size={13} />
          </button>
          {showEnv && env ? (
            <div className="menu gx-env-pop" onMouseLeave={() => setShowEnv(false)}>
              <div className="menu-label">Komponen analisis</div>
              {[
                ['Python', !!env.python, env.python || env.error],
                ['ffmpeg', mods.imageio_ffmpeg, 'potong & konversi audio'],
                ['Demucs', mods.demucs && mods.torch, 'pemisah vokal (opsional, lebih akurat)'],
                ['Whisper', mods.stable_whisper, 'pendengar kata (opsional, timing per kata)'],
              ].map(([n, ok, d]) => (
                <div key={n} className="gx-env-row">
                  <span className={ok ? 'ok' : 'bad'}>
                    <Icon name={ok ? 'check' : 'close'} size={13} />
                  </span>
                  <div>
                    <b>{n}</b>
                    <small>{d}</small>
                  </div>
                </div>
              ))}
              <div className="gx-env-row dim">Node {env.node}</div>
            </div>
          ) : null}
        </div>
        <RenderQueueButton renders={renders} onClick={() => setShowQueue((v) => !v)} />
        {!isInstalled ? (
          <IconBtn icon="download" tip="Pasang sebagai aplikasi di HP / Desktop" onClick={installApp} label="Install App" />
        ) : null}
        <IconBtn icon="folder" tip="Buka folder hasil render (out/)" onClick={() => api.open()} />
        {auth?.user ? (
          <div className="user-wrap">
            <button className="user-pill" onClick={() => setShowUserMenu((v) => !v)} title={auth.user.email}>
              <span className="user-av">{auth.user.name.slice(0, 1).toUpperCase()}</span>
              <span className="user-nm">{auth.user.name}</span>
              <Icon name="chevronDown" size={13} />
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
          <div className="auth-btns">
            <button className="ghost small" onClick={() => auth?.open('login')}>
              Masuk
            </button>
            <button className="ghost small auth-reg-btn" onClick={() => auth?.open('register')}>
              Daftar
            </button>
          </div>
        )}
        <button className="btn-render" onClick={() => setShowNew(true)} title="Video baru (N)">
          <Icon name="plus" size={17} /> Video baru
        </button>
      </header>

      <div className="gx-scroll">
        <div className="gx-wrap">
          {/* ================= HERO ================= */}
          <section className="gx-hero">
            <div className="gx-hero-l">
              <div className="gx-eyebrow">
                <span className="gx-live" /> {greeting()} · {counts.all} proyek di studio
              </div>
              <h1>
                Video lirik yang <span className="grad-text">mengetik seirama</span> suara penyanyi
              </h1>
              <p>
                Unggah lagu, pilih potongan, tempel lirik. Studio memisahkan vokal, mendengarkan setiap kata, lalu menyusun timing per kata —
                tinggal rapikan di timeline dan render MP4 vertikal 1080×1920.
              </p>
              <div className="gx-cta">
                <button className="btn-render big" onClick={() => setShowNew(true)}>
                  <Icon name="plus" size={18} /> Buat video baru
                </button>
                {!isInstalled ? (
                  <button className="gx-continue" onClick={installApp}>
                    <Icon name="download" size={16} />
                    <span>
                      <small>Tanpa Play Store</small>
                      <b>Install Aplikasi</b>
                    </span>
                  </button>
                ) : null}
                {last ? (
                  <button className="gx-continue" onClick={() => go(last.id)}>
                    <span className="sw-dot" style={{ background: `linear-gradient(135deg, ${(THEMES[last.theme] || THEMES.dawn).swatch.join(',')})` }} />
                    <span>
                      <small>Lanjutkan</small>
                      <b>{last.title}</b>
                    </span>
                    <Icon name="chevronRight" size={16} />
                  </button>
                ) : null}
              </div>
              <ol className="gx-steps">
                {[
                  ['upload', 'Unggah lagu'],
                  ['scissors', 'Pilih potongan'],
                  ['text', 'Tempel lirik'],
                  ['wand', 'Analisis otomatis'],
                  ['edit', 'Rapikan timing'],
                  ['render', 'Render MP4'],
                ].map(([i, l], k) => (
                  <li key={l}>
                    <span className="n">{k + 1}</span>
                    <Icon name={i} size={14} />
                    {l}
                  </li>
                ))}
              </ol>
            </div>
            <HeroShowcase theme={last?.theme || 'dawn'} title={last?.title || 'Lyric Studio'} />
          </section>

          {/* ================= STATISTIK ================= */}
          <section className="gx-stats">
            {[
              ['film', counts.all, 'Proyek', 'video lirik tersimpan'],
              ['clock', fmtShort(totalSec), 'Total durasi', 'semua potongan lagu'],
              ['text', totalWords, 'Kata tersinkron', 'timing per kata'],
              ['render', counts.mp4, 'Sudah dirender', 'file MP4 tersimpan'],
            ].map(([ic, v, l, d]) => (
              <div key={l} className="gx-stat">
                <div className="gx-stat-ic">
                  <Icon name={ic} size={18} />
                </div>
                <div>
                  <b>{v}</b>
                  <span>{l}</span>
                  <small>{d}</small>
                </div>
              </div>
            ))}
          </section>

          {/* ================= DAFTAR PROYEK ================= */}
          <div className="gx-sec-head">
            <h2>
              Proyek <span>{shown.length}</span>
            </h2>
            {videoUp ? (
              <span className="gx-chip">
                <Icon name="upload" size={12} /> Mengunggah MP4 “{videoUp.title}” {videoUp.pct}%
              </span>
            ) : null}
            <div className="gx-filters">
              {FILTERS.map(([k, l]) => (
                <button key={k} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>
                  {l} <i>{counts[k]}</i>
                </button>
              ))}
            </div>
            <div className="grow" />
            <div className="gx-seg">
              <button className={sort === 'recent' ? 'on' : ''} onClick={() => setSort('recent')}>
                Terbaru
              </button>
              <button className={sort === 'name' ? 'on' : ''} onClick={() => setSort('name')}>
                A–Z
              </button>
            </div>
            <div className="gx-seg icons">
              <button className={view === 'grid' ? 'on' : ''} onClick={() => setView('grid')} title="Tampilan kartu">
                <Icon name="grid" size={15} />
              </button>
              <button className={view === 'list' ? 'on' : ''} onClick={() => setView('list')} title="Tampilan daftar">
                <Icon name="list" size={15} />
              </button>
            </div>
          </div>

          {list === null ? (
            <div className="gx-grid">
              {[0, 1, 2].map((i) => (
                <div key={i} className="gx-card skeleton" />
              ))}
            </div>
          ) : view === 'grid' ? (
            <div className="gx-grid">
              <button className="gx-new" onClick={() => setShowNew(true)}>
                <div className="gx-new-ic">
                  <Icon name="plus" size={30} />
                </div>
                <b>Buat video lirik baru</b>
                <span>Seret lagu MP3 / WAV / M4A · potongan hingga 3 menit</span>
                <kbd>N</kbd>
              </button>
              {shown.map((p) => (
                <ProjectCard key={p.id} p={p} go={go} onRender={() => setRenderFor(p)} onDelete={() => askDelete(p)} actions={actions(p)} />
              ))}
            </div>
          ) : (
            <div className="gx-list">
              {shown.map((p) => {
                const st = statusOf(p);
                const t = THEMES[p.theme] || THEMES.dawn;
                return (
                  <div key={p.id} className="gx-row" onDoubleClick={() => go(p.id)}>
                    <div className="gx-row-thumb" style={{ background: themeBg(p.theme) }} onClick={() => go(p.id)}>
                      <Icon name="play" size={14} />
                    </div>
                    <div className="gx-row-name">
                      <b>{p.title}</b>
                      <span>{p.artist || '—'}</span>
                    </div>
                    <span className="gx-chip">
                      <Icon name="scissors" size={12} /> {fmtShort(p.start)} → {fmtShort(p.end)}
                    </span>
                    <span className="gx-chip">{Math.round(p.end - p.start)} dtk</span>
                    <span className="gx-chip">
                      {p.lines} baris · {p.words} kata
                    </span>
                    <span className="gx-chip">
                      <i className="gx-sw" style={{ background: `linear-gradient(90deg, ${t.swatch[0]}, ${t.swatch[1]})` }} /> {t.label}
                    </span>
                    <span className={`gx-status ${st.cls}`}>{st.label}</span>
                    <span className="gx-when">{ago(p.updatedAt)}</span>
                    <button className="del-btn" onClick={() => askDelete(p)} disabled={p.job?.state === 'running'} title="Hapus proyek">
                      <Icon name="trash" size={14} />
                    </button>
                    <button className="ghost small" onClick={() => setRenderFor(p)} disabled={!p.hasClip}>
                      <Icon name="render" size={14} /> Render
                    </button>
                    <button className="accent small" onClick={() => go(p.id)}>
                      Edit
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {list && !shown.length ? (
            <div className="gx-empty">
              <Icon name="music" size={30} />
              <b>{q || filter !== 'all' ? 'Tidak ada proyek yang cocok' : 'Belum ada proyek'}</b>
              <span>{q ? `Pencarian “${q}” tidak menemukan apa pun.` : filter !== 'all' ? 'Coba filter lain.' : 'Mulai dengan mengunggah lagu pertamamu.'}</span>
              {q || filter !== 'all' ? (
                <button className="ghost" onClick={() => (setQ(''), setFilter('all'))}>
                  Tampilkan semua
                </button>
              ) : (
                <button className="btn-render" onClick={() => setShowNew(true)}>
                  <Icon name="plus" size={16} /> Buat video pertama
                </button>
              )}
            </div>
          ) : null}
        </div>
      </div>

      {showNew ? <NewProject onClose={() => setShowNew(false)} onCreated={(id) => (setShowNew(false), go(id))} /> : null}
      {renderFor ? <RenderDialog project={renderFor} onClose={() => setRenderFor(null)} onQueued={() => (renders.refresh(), setShowQueue(true))} /> : null}
      {confirm ? <Confirm {...confirm} onClose={() => setConfirm(null)} /> : null}
      {showQueue ? <RenderQueue renders={renders} onClose={() => setShowQueue(false)} /> : null}
    </div>
  );
}

// ------------------------------------------------------------ kartu proyek
function ProjectCard({ p, go, onRender, onDelete, actions }) {
  const st = statusOf(p);
  const t = THEMES[p.theme] || THEMES.dawn;
  const bars = useMemo(() => Array.from({ length: 22 }, (_, i) => 0.25 + 0.75 * Math.abs(Math.sin(i * 1.7 + p.id.length))), [p.id]);
  return (
    <div className="gx-card" style={{ '--a': t.swatch[0], '--b': t.swatch[1] }} onDoubleClick={() => go(p.id)}>
      <div className="gx-thumb" style={{ background: themeBg(p.theme) }} onClick={() => go(p.id)}>
        <div className="gx-phone">
          <div className="gx-phone-top">
            <i />
            <i />
            <i />
            <span>{p.id}.ts</span>
          </div>
          <div className="gx-code">
            <i style={{ width: '58%' }} />
            <i style={{ width: '76%', background: t.swatch[1] }} />
            <i style={{ width: '44%', background: t.swatch[0] }} />
            <i className="typing" style={{ width: '66%' }} />
          </div>
          <div className="gx-phone-title">{p.title}</div>
          <div className="gx-eq">
            {bars.map((h, i) => (
              <i key={i} style={{ height: `${h * 100}%`, animationDelay: `${(i % 7) * 0.09}s` }} />
            ))}
          </div>
        </div>
        <span className={`gx-status float ${st.cls}`}>
          {st.key === 'run' ? <span className="gx-spin" /> : <i />} {st.label}
        </span>
        {p.output ? (
          <span className="gx-mp4" title={`${p.output.file} · ${mb(p.output.size)}`}>
            <Icon name="film" size={12} /> MP4 · {mb(p.output.size)}
          </span>
        ) : null}
        {p.job?.state === 'running' ? (
          <div className="gx-prog">
            <div style={{ width: `${p.job.pct}%` }} />
          </div>
        ) : null}
        <div className="gx-hover">
          <span>
            <Icon name="edit" size={16} /> Buka editor
          </span>
        </div>
      </div>
      <div className="gx-body">
        <div className="gx-name">
          <div>
            <b title={p.title}>{p.title}</b>
            <span>{p.artist || '—'}</span>
          </div>
          <Menu items={actions} />
        </div>
        <div className="gx-facts">
          <div>
            <small>Potongan</small>
            <b>
              {fmtShort(p.start)}–{fmtShort(p.end)}
            </b>
          </div>
          <div>
            <small>Durasi</small>
            <b>{Math.round(p.end - p.start)} dtk</b>
          </div>
          <div>
            <small>Lirik</small>
            <b>
              {p.lines} baris · {p.words} kata
            </b>
          </div>
        </div>
        <div className="gx-theme">
          <i className="gx-sw" style={{ background: `linear-gradient(90deg, ${t.swatch[0]}, ${t.swatch[1]})` }} /> {t.label}
          {p.bpm ? <span>· {Math.round(p.bpm)} BPM</span> : null}
        </div>
      </div>
      <div className="gx-foot">
        <span className="gx-when">
          <Icon name="clock" size={12} /> {ago(p.updatedAt)}
        </span>
        <div className="grow" />
        <button className="del-btn" onClick={onDelete} disabled={p.job?.state === 'running'} title={p.job?.state === 'running' ? 'Tunggu analisis selesai' : 'Hapus proyek'}>
          <Icon name="trash" size={14} />
        </button>
        <button className="ghost small" onClick={onRender} disabled={!p.hasClip} title="Render MP4">
          <Icon name="render" size={14} /> Render
        </button>
        <button className="accent small" onClick={() => go(p.id)}>
          <Icon name="edit" size={13} /> Edit
        </button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------ ilustrasi hero (animasi CSS)
function HeroShowcase({ theme, title }) {
  const t = THEMES[theme] || THEMES.dawn;
  return (
    <div className="gx-show" style={{ '--a': t.swatch[0], '--b': t.swatch[1], background: themeBg(theme) }}>
      <div className="gx-show-glow" />
      <div className="gx-show-panel">
        <div className="gx-phone-top">
          <i />
          <i />
          <i />
          <span>lyric.ts</span>
          <em>LIVE</em>
        </div>
        <div className="gx-show-code">
          <div>
            <span className="k">export async function</span> <span className="f">studio</span>() {'{'}
          </div>
          <div className="dim">
            {'  '}
            <span className="k">const</span> mood = {'{'} sky: <span className="s">"night"</span> {'}'};
          </div>
          <div className="act">
            {'  '}
            <span className="f">sing</span>(<span className="s type">"every word on beat"</span>
            <span className="cur" />
          </div>
        </div>
        <div className="gx-show-title">{title}</div>
        <div className="gx-eq big">
          {Array.from({ length: 32 }, (_, i) => (
            <i key={i} style={{ height: `${25 + 75 * Math.abs(Math.sin(i * 0.9))}%`, animationDelay: `${(i % 8) * 0.08}s` }} />
          ))}
        </div>
      </div>
      <div className="gx-show-chip a">
        <Icon name="wave" size={13} /> vokal terpisah
      </div>
      <div className="gx-show-chip b">
        <Icon name="clock" size={13} /> timing per kata
      </div>
      <div className="gx-show-chip c">
        <Icon name="film" size={13} /> 1080×1920 · 30 fps
      </div>
    </div>
  );
}
