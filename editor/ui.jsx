import React, {createContext, useCallback, useContext, useEffect, useRef, useState} from 'react';
import {Icon} from './icons';
import {THEMES, THEME_IDS} from '../src/engine/themes';
import {VIDEO_STYLES, STYLE_IDS} from '../src/engine/styles';
import {api, ago, mb} from './api';

// ------------------------------------------------------------ toast global
const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastHost({children}) {
  const [toasts, setToasts] = useState([]);
  const toast = useCallback((msg, kind = 'info', action) => {
    const id = Math.random();
    setToasts((t) => [...t, {id, msg, kind, action}]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), action ? 7000 : kind === 'err' ? 6000 : 3200);
  }, []);
  return (
    <ToastCtx.Provider value={toast}>
      {children}
      <div className="toasts">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            <Icon name={t.kind === 'err' ? 'close' : t.kind === 'ok' ? 'check' : 'sparkle'} size={15} />
            <span>{t.msg}</span>
            {t.action ? <button onClick={t.action.run}>{t.action.label}</button> : null}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

// ------------------------------------------------------------ tombol kecil
export function IconBtn({icon, tip, onClick, disabled, label, className = ''}) {
  return (
    <button className={`icon-btn ${label ? 'with-label' : ''} ${className}`} title={tip} onClick={onClick} disabled={disabled}>
      <Icon name={icon} size={17} />
      {label ? <span>{label}</span> : null}
    </button>
  );
}
export function Toggle({icon, on, onClick, tip}) {
  return (
    <button className={`icon-btn toggle ${on ? 'on' : ''}`} title={tip} onClick={onClick}>
      <Icon name={icon} size={17} />
    </button>
  );
}
export function Section({title, icon, children, right}) {
  return (
    <section className="section">
      <div className="section-title">
        <Icon name={icon} size={14} /> {title}
        {right ? <div className="grow" /> : null}
        {right}
      </div>
      {children}
    </section>
  );
}
export function Brand({sub = 'Lyric video studio'}) {
  return (
    <div className="brand">
      <div className="logo">
        <Icon name="sparkle" size={16} />
      </div>
      <div>
        <div className="brand-title">Lyric Studio</div>
        <div className="brand-sub">{sub}</div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------ modal
export function Modal({title, icon, onClose, children, footer, wide}) {
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose?.();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="modal-back" onPointerDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className={`modal ${wide ? 'wide' : ''}`}>
        <div className="modal-head">
          {icon ? <Icon name={icon} size={18} /> : null}
          <h2>{title}</h2>
          <div className="grow" />
          {onClose ? <IconBtn icon="close" tip="Tutup (Esc)" onClick={onClose} /> : null}
        </div>
        <div className="modal-body">{children}</div>
        {footer ? <div className="modal-foot">{footer}</div> : null}
      </div>
    </div>
  );
}

export function Confirm({title, text, okLabel = 'Ya', danger, onOk, onClose}) {
  return (
    <Modal
      title={title}
      icon={danger ? 'trash' : 'info'}
      onClose={onClose}
      footer={
        <>
          <button className="ghost" onClick={onClose}>
            Batal
          </button>
          <button className={danger ? 'danger solid' : 'accent solid'} onClick={() => (onOk(), onClose())}>
            {okLabel}
          </button>
        </>
      }
    >
      <p className="hint big">{text}</p>
    </Modal>
  );
}

// ------------------------------------------------------------ menu titik tiga
export function Menu({items, icon = 'more', tip = 'Lainnya'}) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const close = (e) => !ref.current?.contains(e.target) && setOpen(false);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [open]);
  return (
    <div className="menu-wrap" ref={ref}>
      <IconBtn icon={icon} tip={tip} onClick={(e) => (e.stopPropagation(), setOpen((v) => !v))} />
      {open ? (
        <div className="menu" onClick={(e) => e.stopPropagation()}>
          {items.filter(Boolean).map((it) => (
            <button key={it.label} className={it.danger ? 'danger' : ''} onClick={() => (setOpen(false), it.run())} disabled={it.disabled}>
              <Icon name={it.icon} size={15} /> {it.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------ pemilih tema
export function ThemePicker({value, onChange, customTheme}) {
  const items = customTheme ? [...THEME_IDS.map((id) => [id, THEMES[id]]), ['tiktok', customTheme]] : THEME_IDS.map((id) => [id, THEMES[id]]);
  return (
    <div className="theme-grid">
      {items.map(([id, t]) => (
        <button key={id} className={`theme-card ${value === id ? 'on' : ''}`} onClick={() => onChange(id)} type="button">
          <div
            className="theme-sw"
            style={{
              background: `radial-gradient(circle at 30% 30%, ${t.blobs[0][0]} 0, transparent 55%), radial-gradient(circle at 75% 70%, ${t.blobs[1][1]} 0, transparent 60%), linear-gradient(135deg, ${t.base[0]}, ${t.base[1]})`,
            }}
          >
            <span style={{background: `linear-gradient(90deg, ${t.swatch[0]}, ${t.swatch[1]})`}} />
          </div>
          <div className="theme-name">{t.label}</div>
        </button>
      ))}
    </div>
  );
}

// ------------------------------------------------------------ pemilih konsep / gaya video
export function StylePicker({value, onChange, compact = false}) {
  return (
    <div className={`style-grid ${compact ? 'compact' : ''}`}>
      {STYLE_IDS.map((id) => {
        const s = VIDEO_STYLES[id];
        return (
          <button key={id} className={`style-card ${value === id ? 'on' : ''}`} onClick={() => onChange(id)} type="button">
            <div className="style-top">
              <b>{s.label}</b>
              <span className="style-badge">{s.badge}</span>
            </div>
            {!compact ? <small>{s.desc}</small> : null}
          </button>
        );
      })}
    </div>
  );
}

// ------------------------------------------------------------ referensi gaya (link TikTok atau upload contoh file)
export function StyleReferenceBox({initialUrl = '', compact = false, onApplied}) {
  const toast = useToast();
  const [link, setLink] = useState(initialUrl);
  const [job, setJob] = useState(null);
  const ref = useRef(null);
  useEffect(() => () => ref.current && api.cancelStyle(ref.current).catch(() => {}), []);

  const runJob = async (starter, refUrl = '') => {
    try {
      let st = await starter();
      ref.current = st.token;
      setJob(st);
      while (st.state === 'running') {
        await new Promise((r) => setTimeout(r, 450));
        if (!ref.current) return;
        st = await api.styleState(st.token);
        setJob(st);
      }
      ref.current = null;
      if (st.state === 'done' && st.result) {
        onApplied?.(st.result, refUrl);
        toast('Gaya visual referensi berhasil diterapkan!', 'ok');
      } else if (st.state === 'error') {
        toast(st.error || 'Gagal menganalisis contoh gaya visual', 'err');
      }
    } catch (e) {
      ref.current = null;
      setJob((s) => (s ? {...s, state: 'error', error: e.message} : null));
      toast(e.message, 'err');
    }
  };

  const analyzeLink = () => {
    const u = link.trim();
    if (!/^https?:\/\/\S+$/i.test(u)) return toast('Tempel link TikTok lengkap, misal https://www.tiktok.com/@.../video/…', 'err');
    runJob(() => api.analyzeStyle(u), u);
  };

  const uploadFile = (f) => {
    if (!f) return;
    if (!/^(video|image)\//.test(f.type) && !/\.(mp4|mov|webm|mkv|avi|png|jpe?g|webp)$/i.test(f.name)) {
      return toast('Pilih file video (mp4, mov, webm) atau gambar (png, jpg, webp)', 'err');
    }
    runJob(() => api.uploadStyle(f), '');
  };

  const cancel = () => {
    if (ref.current) api.cancelStyle(ref.current).catch(() => {});
    ref.current = null;
    setJob(null);
  };

  const running = job?.state === 'running';
  return (
    <div className={`link-box ${compact ? 'compact' : ''} ${running ? 'busy' : ''}`}>
      <div className="link-row">
        <span className="link-ic">
          <Icon name="link" size={compact ? 14 : 16} />
        </span>
        <input
          value={link}
          onChange={(e) => setLink(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !running && analyzeLink()}
          placeholder={compact ? 'Tempel link TikTok / Google Drive…' : 'Tempel link video TikTok / Google Drive atau upload contoh gaya…'}
          disabled={running}
          spellCheck={false}
        />
        {!compact && /tiktok\.com/i.test(link) ? <span className="link-kind">TikTok</span> : null}
        {running ? (
          <button className="ghost small" type="button" onClick={cancel}>
            Batal
          </button>
        ) : (
          <div className="style-ref-btns">
            <button className="accent small link-go" type="button" onClick={analyzeLink} disabled={!link.trim()}>
              <Icon name="wand" size={compact ? 13 : 14} /> Ambil Gaya
            </button>
            <label className="ghost small style-up-btn" title="Upload contoh video atau gambar gaya visual">
              <input
                type="file"
                accept="video/*,image/*,.mp4,.mov,.webm,.mkv,.png,.jpg,.jpeg,.webp"
                onChange={(e) => {
                  uploadFile(e.target.files[0]);
                  e.target.value = '';
                }}
                hidden
              />
              <Icon name="upload" size={compact ? 13 : 14} /> Upload Contoh
            </label>
          </div>
        )}
      </div>
      {job ? (
        running ? (
          <div className="link-prog">
            <div className="rc-bar">
              <div style={{width: `${job.pct || 5}%`}} />
            </div>
            <span>
              {job.msg} <b>{job.pct || 0}%</b>
            </span>
          </div>
        ) : job.state === 'error' ? (
          <div className="link-err">
            <Icon name="info" size={compact ? 13 : 14} /> {job.error}
          </div>
        ) : job.state === 'done' && job.result ? (
          <div className="style-ref-ok">
            <div className="style-swatches">
              {(job.result.analysis?.palette || []).map((c, i) => (
                <i key={i} style={{background: c}} title={c} />
              ))}
            </div>
            <span>{job.result.analysis?.reason || 'Gaya visual referensi diterapkan'}</span>
          </div>
        ) : null
      ) : (
        <small className="link-note">Tempel link TikTok atau upload contoh video/gambar — palet warna, kontras & transisi akan dianalisis otomatis.</small>
      )}
    </div>
  );
}
export const themeBg = (id) => {
  const t = THEMES[id] || THEMES.dawn;
  return `radial-gradient(120% 80% at 20% 10%, ${t.blobs[0][0]}cc 0, transparent 55%), radial-gradient(100% 70% at 85% 95%, ${t.blobs[1][1]}bb 0, transparent 60%), radial-gradient(80% 60% at 70% 30%, ${t.blobs[2][0]}88 0, transparent 60%), linear-gradient(160deg, ${t.base[0]}, ${t.base[1]})`;
};

// ------------------------------------------------------------ antrean render (seperti Remotion)
export function useRenders() {
  const toast = useToast();
  const [list, setList] = useState([]);
  const prevRef = useRef(null);
  const autoDlRef = useRef(new Set());
  const markDownload = useCallback((rid) => {
    if (rid) autoDlRef.current.add(rid);
  }, []);
  const refresh = useCallback(
    () =>
      api
        .renders()
        .then((next) => {
          const prev = prevRef.current;
          if (prev) {
            for (const r of next) {
              const old = prev.get(r.rid);
              if (old && ['queued', 'rendering'].includes(old) && r.state === 'done') {
                if (autoDlRef.current.has(r.rid)) {
                  autoDlRef.current.delete(r.rid);
                  api.downloadVideo(r.file);
                  toast(`Video selesai & mulai diunduh: ${r.file}`, 'ok', {label: 'Unduh lagi', run: () => api.downloadVideo(r.file)});
                } else {
                  toast(r.cloud ? (r.auto ? 'MP4 sudah siap — klik Simpan untuk mengunduh' : `Video ${r.file} selesai!`) : `Video berhasil disimpan di ${r.file}!`, 'ok', {label: 'Download', run: () => api.downloadVideo(r.file)});
                }
              } else if (old && ['queued', 'rendering'].includes(old) && r.state === 'error') {
                autoDlRef.current.delete(r.rid);
                toast(`Render gagal (${r.title}): ${r.error}`, 'err');
              }
            }
          }
          prevRef.current = new Map(next.map((r) => [r.rid, r.state]));
          setList(next);
        })
        .catch(() => {}),
    [toast],
  );
  const active = list.some((r) => ['queued', 'rendering'].includes(r.state));
  useEffect(() => {
    refresh();
    window.addEventListener('ls-renders', refresh);
    return () => window.removeEventListener('ls-renders', refresh);
  }, [refresh]);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(refresh, 1000);
    return () => clearInterval(id);
  }, [active, refresh]);
  return {list, refresh, active, markDownload};
}

export function RenderQueueButton({renders, onClick}) {
  const running = renders.list.filter((r) => ['queued', 'rendering'].includes(r.state)).length;
  const cur = renders.list.find((r) => r.state === 'rendering');
  const pct = cur ? Math.round((cur.frame / (cur.total || 1)) * 100) : 0;
  return (
    <button className={`icon-btn with-label queue-btn ${running ? 'busy' : ''}`} onClick={onClick} title="Antrean render">
      <Icon name="queue" size={17} />
      <span>{cur ? `Render ${pct}%` : 'Antrean'}</span>
      {running ? <b className="count">{running}</b> : renders.list.length ? <b className="count dim">{renders.list.length}</b> : null}
    </button>
  );
}

export function RenderQueue({renders, onClose}) {
  const toast = useToast();
  const items = [...renders.list].reverse();
  return (
    <div className="drawer">
      <div className="drawer-head">
        <Icon name="queue" size={16} /> <b>Antrean render</b>
        <div className="grow" />
        <button className="ghost small" onClick={() => api.clearRenders().then(renders.refresh)}>
          Bersihkan
        </button>
        <IconBtn icon="close" tip="Tutup" onClick={onClose} />
      </div>
      {!items.length ? <div className="muted pad">Belum ada render. Klik “Render” di editor atau galeri.</div> : null}
      {items.map((r) => {
        const pct = r.total ? r.frame / r.total : 0;
        const el = ((r.finishedAt || Date.now()) - r.startedAt) / 1000;
        const eta = r.state === 'rendering' && pct > 0.03 ? el / pct - el : null;
        return (
          <div key={r.rid} className={`rq-item ${r.state}`}>
            <div className="rq-top">
              <span className={`rq-state ${r.state}`}>
                {{queued: 'Menunggu', rendering: 'Merender', done: 'Selesai', error: 'Gagal', cancelled: 'Dibatalkan'}[r.state]}
              </span>
              <b>{r.title}</b>
              <div className="grow" />
              {['queued', 'rendering'].includes(r.state) ? (
                <button className="ghost small" onClick={() => api.cancelRender(r.rid).then(renders.refresh)}>
                  Batal
                </button>
              ) : null}
            </div>
            <div className="rq-file">{r.file}</div>
            {r.state === 'rendering' || r.state === 'queued' ? (
              <>
                <div className="rc-bar">
                  <div style={{width: `${pct * 100}%`}} />
                </div>
                <div className="rc-meta">
                  <span>
                    Frame {r.frame}/{r.total}
                    {r.encoded ? ` · encode ${r.encoded}` : ''}
                  </span>
                  <span>{r.state === 'queued' ? 'antre' : eta !== null ? `± ${Math.max(1, Math.ceil(eta / 60))} menit lagi` : 'menyiapkan…'}</span>
                </div>
              </>
            ) : null}
            {r.state === 'done' ? (
              <div className="rq-actions">
                <span className="muted">{Math.round(el)} dtk</span>
                <div className="grow" />
                <button className="accent small" onClick={() => api.downloadVideo(r.file)}>
                  <Icon name="download" size={14} /> Download MP4
                </button>
                {r.cloud ? null : (
                  <button className="ghost small" onClick={() => api.open(r.file).catch((e) => toast(e.message, 'err'))}>
                    <Icon name="folder" size={14} /> Folder
                  </button>
                )}
              </div>
            ) : null}
            {r.state === 'error' ? <pre className="rq-err">{r.error}</pre> : null}
          </div>
        );
      })}
    </div>
  );
}

// ------------------------------------------------------------ dialog render
export function RenderDialog({project, onClose, onQueued}) {
  const toast = useToast();
  const [name, setName] = useState(project.id);
  const [crf, setCrf] = useState(18);
  const [scale, setScale] = useState(1);
  const go = async () => {
    try {
      await api.render(project.id, {name, crf, scale});
      toast(`“${project.title}” masuk antrean render`, 'ok');
      onQueued?.();
      onClose();
    } catch (e) {
      toast(e.message, 'err');
    }
  };
  return (
    <Modal
      title={`Render “${project.title}”`}
      icon="render"
      onClose={onClose}
      footer={
        <>
          <button className="ghost" onClick={onClose}>
            Batal
          </button>
          <button className="accent solid" onClick={go}>
            <Icon name="render" size={16} /> Masukkan ke antrean
          </button>
        </>
      }
    >
      <label className="field">
        <span>Nama file</span>
        <div className="input-suffix">
          <input value={name} onChange={(e) => setName(e.target.value.replace(/[^\w.-]/g, '-'))} />
          <em>.mp4 → folder out/</em>
        </div>
      </label>
      <div className="field">
        <span>Kualitas</span>
        <div className="seg big">
          {[
            [16, 'Maksimal'],
            [18, 'Tinggi'],
            [23, 'Sedang'],
            [28, 'Hemat'],
          ].map(([v, l]) => (
            <button key={v} className={crf === v ? 'on' : ''} onClick={() => setCrf(v)}>
              {l}
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        <span>Resolusi</span>
        <div className="seg big">
          {[
            [1, '1080×1920'],
            [0.6667, '720×1280'],
            [0.5, '540×960 (cepat)'],
          ].map(([v, l]) => (
            <button key={v} className={scale === v ? 'on' : ''} onClick={() => setScale(v)}>
              {l}
            </button>
          ))}
        </div>
      </div>
      <p className="hint">
        H.264 · {project.fps || 30} fps · {Math.round(project.end - project.start)} detik. Render berjalan di latar — kamu bisa lanjut mengedit proyek lain.
        {project.output ? ` File terakhir: ${project.output.file} (${mb(project.output.size)}, ${ago(project.output.at)}).` : ''}
      </p>
    </Modal>
  );
}
