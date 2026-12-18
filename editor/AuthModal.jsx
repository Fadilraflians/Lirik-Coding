import React, {useState} from 'react';
import {Icon} from './icons';
import {api} from './api';
import {Modal, useToast} from './ui';

export default function AuthModal({mode: initialMode = 'login', onClose, onSuccess}) {
  const toast = useToast();
  const [mode, setMode] = useState(initialMode); // 'login' | 'register'
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const isReg = mode === 'register';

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
      toast(isReg ? `Selamat datang, ${res.user.name}!` : `Berhasil masuk sebagai ${res.user.name}`, 'ok');
      onSuccess?.(res.user);
      onClose?.();
    } catch (e2) {
      setErr(e2.message || 'Gagal memproses akun');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={isReg ? 'Daftar akun Lyric Studio' : 'Masuk ke Lyric Studio'}
      icon="user"
      onClose={busy ? null : onClose}
      footer={
        <>
          <button className="ghost" type="button" onClick={onClose} disabled={busy}>
            Nanti saja
          </button>
          <button className="accent solid" type="submit" form="auth-form" disabled={busy}>
            <Icon name={isReg ? 'plus' : 'user'} size={15} />
            {busy ? 'Memproses…' : isReg ? 'Daftar sekarang' : 'Masuk'}
          </button>
        </>
      }
    >
      <div className="auth-tabs">
        <button type="button" className={!isReg ? 'on' : ''} onClick={() => (setMode('login'), setErr(''))}>
          Masuk
        </button>
        <button type="button" className={isReg ? 'on' : ''} onClick={() => (setMode('register'), setErr(''))}>
          Daftar Akun
        </button>
      </div>

      <form id="auth-form" className="auth-form" onSubmit={submit}>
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
            <span>Ulangi password</span>
            <input
              type="password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder="Ketik ulang password"
              autoComplete="new-password"
            />
          </label>
        ) : null}

        {err ? (
          <div className="auth-err">
            <Icon name="info" size={14} /> {err}
          </div>
        ) : null}

        <p className="hint" style={{marginTop: 4}}>
          {isReg
            ? 'Sudah punya akun? '
            : 'Belum punya akun? '}
          <button
            type="button"
            className="auth-link"
            onClick={() => (setMode(isReg ? 'login' : 'register'), setErr(''))}
          >
            {isReg ? 'Masuk di sini' : 'Daftar gratis sekarang'}
          </button>
        </p>
      </form>
    </Modal>
  );
}
