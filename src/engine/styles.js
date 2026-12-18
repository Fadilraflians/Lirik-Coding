// Daftar konsep/gaya visual video lirik yang tersedia di editor & renderer.
export const VIDEO_STYLES = {
  'ide-cinema': {
    id: 'ide-cinema',
    label: 'IDE Code Sinematik',
    desc: 'Editor IDE 3D miring dengan lampu atas, autocomplete popup, refleksi teks, partikel & terminal.',
    badge: 'IDE',
  },
  'tiktok-4phase': {
    id: 'tiktok-4phase',
    label: 'TikTok 4 Transisi',
    desc: 'Lirik coding 3D dengan 4 transisi fase (highlight box, hujan, bokeh & finale konfeti).',
    badge: '4 Transisi',
  },
  'code-3d': {
    id: 'code-3d',
    label: 'Code Editor 3D',
    desc: 'Panel editor kode miring 3D, ketik per kata, terminal & visualizer radial.',
    badge: 'Klasik',
  },
  'kinetic-minimal': {
    id: 'kinetic-minimal',
    label: 'Minimalis Kinetik',
    desc: 'Tipografi besar di tengah layar, transisi halus & gelombang minimal.',
    badge: 'Estetik',
  },
  'neon-karaoke': {
    id: 'neon-karaoke',
    label: 'Karaoke Neon',
    desc: 'Lirik tengah dengan highlight kata menyala & spektrum bar energik.',
    badge: 'Energik',
  },
  'cinematic-glow': {
    id: 'cinematic-glow',
    label: 'Sinematik Glow',
    desc: 'Gaya subtitle sinematik dengan cahaya lembut & header judul elegan.',
    badge: 'Sinematik',
  },
};

export const STYLE_IDS = Object.keys(VIDEO_STYLES);
