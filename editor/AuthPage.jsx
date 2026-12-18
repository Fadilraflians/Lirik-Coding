import React, {useState} from 'react';
import {Icon} from './icons';
import {api} from './api';
import {useToast} from './ui';

const REMEMBER_KEY = 'ls_remember_creds';
const readSavedCreds = () => {
  try {
    const raw = localStorage.getItem(REMEMBER_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw);
    return d?.email ? {email: d.email, password: d.password || ''} : null;
  } catch {
    return null;
  }
};

export default function AuthPage({onSuccess}) {
  const toast = useToast();
  const [saved] = useState(readSavedCreds);
  const [mode, setMode] = useState('login'); // 'login' | 'register'
  const [name, setName] = useState('');
  const [email, setEmail] = useState(() => saved?.email || '');
  const [password, setPassword] = useState(() => saved?.password || '');
  const [confirm, setConfirm] = useState('');
  const [remember, setRemember] = useState(() => !!saved);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const isReg = mode === 'register';

  const switchMode = (next) => {
    setMode(next);
    setErr('');
  };

  const submit = async (e) => {
    e?.preventDefault();
    setErr('');
    if (isReg && name.trim().length < 2) return setErr('Nama lengkap minimal 2 karakter');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setErr('Masukkan alamat email yang valid');
    if (password.length < 6) return setErr('Password minimal 6 karakter');
    if (isReg && password !== confirm) return setErr('Konfirmasi password tidak cocok');

    setBusy(true);
    try {
      const res = isReg ? await api.authRegister({name, email, password}) : await api.authLogin({email, password});
      if (remember) {
        localStorage.setItem(REMEMBER_KEY, JSON.stringify({email: email.trim(), password}));
      } else {
        localStorage.removeItem(REMEMBER_KEY);
      }
      toast(isReg ? `Selamat datang, ${res.user.name}!` : `Berhasil masuk sebagai ${res.user.name}`, 'ok');
      onSuccess?.(res.user);
    } catch (e2) {
      setErr(e2.message || 'Gagal memproses akun');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-shell">
        <section className="auth-showcase">
          <div className="gx-brand">
            <div className="gx-logo">
              <Icon name="sparkle" size={18} />
            </div>
            <div>
              <b>Lyric Studio</b>
              <span>Video lirik coding sinkron per kata</span>
            </div>
          </div>

          <div className="auth-hero">
            <div className="gx-eyebrow">
              <span className="gx-live" /> Studio Video Lirik AI
            </div>
            <h1>
              Ubah lirik lagu jadi <span className="grad-text">kode sinematik</span>
            </h1>
            <p>
              Masuk atau buat akun untuk mengakses galeri proyek, mengatur sinkronisasi per kata, memilih gaya visual TikTok / IDE 3D, dan mengunduh video MP4.
            </p>
            <div className="auth-code-card">
              <div className="gx-phone-top">
                <i />
                <i />
                <i />
                <span>lyric-studio.ts</span>
                <em>READY</em>
              </div>
              <div className="gx-show-code">
                <div>
                  <span className="k">export async function</span> <span className="f">createLyric</span>() {'{'}
                </div>
                <div className="dim">
                  {'  '}
                  <span className="k">const</span> style = <span className="s">"ide-cinema"</span>;
                </div>
                <div className="act">
                  {'  '}
                  <span className="f">when</span>(music).<span className="f">said</span>(<span className="s">"sync every word"</span>);
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="auth-card">
          <div className="auth-card-head">
            <div className="gx-logo small-logo">
              <Icon name="sparkle" size={16} />
            </div>
            <div>
              <h2>{isReg ? 'Buat Akun Baru' : 'Masuk ke Studio'}</h2>
              <small>{isReg ? 'Daftar gratis untuk mulai menggunakan Lyric Studio' : 'Silakan masuk untuk melanjutkan ke halaman utama'}</small>
            </div>
          </div>

          <div className="auth-tabs">
            <button type="button" className={!isReg ? 'on' : ''} onClick={() => switchMode('login')}>
              Masuk
            </button>
            <button type="button" className={isReg ? 'on' : ''} onClick={() => switchMode('register')}>
              Registrasi
            </button>
          </div>

          <form className="auth-form" onSubmit={submit}>
            {isReg ? (
              <label className="field">
                <span>Nama lengkap</span>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Contoh: Fadil Rafliansyah"
                  autoComplete="name"
                  autoFocus
                />
              </label>
            ) : null}

            <label className="field">
              <span>Email</span>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="nama@email.com"
                autoComplete="email"
                autoFocus={!isReg}
              />
            </label>

            <label className="field">
              <span>Password</span>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimal 6 karakter"
                autoComplete={isReg ? 'new-password' : 'current-password'}
              />
            </label>

            {isReg ? (
              <label className="field">
                <span>Konfirmasi password</span>
                <input
                  type="password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  placeholder="Ketik ulang password"
                  autoComplete="new-password"
                />
              </label>
            ) : null}

            <label className="auth-remember">
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
              <span>Ingat login (isi email & password otomatis)</span>
            </label>

            {err ? (
              <div className="auth-err">
                <Icon name="info" size={14} /> {err}
              </div>
            ) : null}

            <button className="accent solid auth-submit" type="submit" disabled={busy}>
              <Icon name={isReg ? 'plus' : 'user'} size={16} />
              {busy ? 'Memproses…' : isReg ? 'Daftar & Masuk' : 'Masuk ke Halaman Utama'}
            </button>

            <p className="hint auth-switch-note">
              {isReg ? 'Sudah punya akun? ' : 'Belum punya akun? '}
              <button type="button" className="auth-link" onClick={() => switchMode(isReg ? 'login' : 'register')}>
                {isReg ? 'Masuk di sini' : 'Registrasi sekarang'}
              </button>
            </p>
          </form>
        </section>
      </div>
    </div>
  );
}
