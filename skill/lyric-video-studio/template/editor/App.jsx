import React, {useEffect, useState} from 'react';
import Gallery from './Gallery';
import Editor from './Editor';
import {useRenders} from './ui';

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
  const [route, setRoute] = useState(readRoute);
  const renders = useRenders();
  useEffect(() => {
    const on = () => setRoute(readRoute());
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, []);
  useEffect(() => {
    document.title = route ? `${route} · Lyric Studio` : 'Lyric Studio';
  }, [route]);
  const go = (id) => {
    const url = id ? `/${id}` : '/';
    if (window.location.pathname !== url || window.location.hash) window.history.pushState(null, '', url);
    setRoute(id || null);
  };
  return route ? <Editor key={route} id={route} go={go} renders={renders} /> : <Gallery go={go} renders={renders} />;
}
