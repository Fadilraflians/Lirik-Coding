import React, {useEffect, useState} from 'react';
import Gallery from './Gallery';
import Editor from './Editor';
import AuthPage from './AuthPage';
import {api} from './api';
import {useRenders, useToast} from './ui';

// Rute bersih:  localhost:5180/            = galeri
//               localhost:5180/<id-proyek> = editor proyek
const readRoute = () => {
  // tautan lama  /#/p/<id>  → ubah jadi  /<id>
  const old = window.location.hash.match(/^#\/p\/([\w-]+)/);
  if (old) window.history.replaceState(null, '', `/${old[1]}`);
  const m = window.location.pathname.match(/^\/([a-z0-9][a-z0-9-]*)\/?$/);
  return m ? m[1] : null;
};

export default function App() {
  const toast = useToast();
  const [route, setRoute] = useState(readRoute);
  const [user, setUser] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const renders = useRenders();
  useEffect(() => {
    api
      .authMe()
      .then((r) => setUser(r?.user || null))
      .catch(() => {})
      .finally(() => setAuthReady(true));
  }, []);
  useEffect(() => {
    const on = (e) => toast(e.detail, 'err');
    window.addEventListener('ls-cloud-error', on);
    return () => window.removeEventListener('ls-cloud-error', on);
  }, [toast]);
  useEffect(() => {
    const on = () => setRoute(readRoute());
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, []);
  useEffect(() => {
    if (!user) {
      document.title = 'Masuk · Lyric Studio';
      return;
    }
    document.title = route ? `${route} · Lyric Studio` : 'Lyric Studio';
  }, [route, user]);
  const go = (id) => {
    const url = id ? `/${id}` : '/';
    if (window.location.pathname !== url || window.location.hash) window.history.pushState(null, '', url);
    setRoute(id || null);
  };
  const logout = async () => {
    await api.authLogout().catch(() => {});
    setUser(null);
    toast('Anda telah keluar dari akun', 'info');
  };

  if (!authReady) {
    return (
      <div className="center-msg">
        <div className="spinner" />
        <p>Memuat Lyric Studio…</p>
      </div>
    );
  }

  if (!user) {
    return <AuthPage onSuccess={(u) => setUser(u)} />;
  }

  const auth = {user, logout};
  return route ? <Editor key={route} id={route} go={go} renders={renders} auth={auth} /> : <Gallery go={go} renders={renders} auth={auth} />;
}
