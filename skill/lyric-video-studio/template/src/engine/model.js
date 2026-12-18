// Model bersama (dipakai video Remotion DAN editor):
// project.json + timing.json  →  baris kode, waktu per kata, log terminal, penutup.
import {THEMES} from './themes';

const VERBS = ['say', 'whisper', 'sing', 'echo', 'print', 'feel'];
const ICONS = ['☾', '✦', '⚡', '♥', '☀', '✧'];
const r2 = (x) => Math.round(x * 100) / 100;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

export const kebab = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'song';

export const camel = (s) => {
  const w = kebab(s).split('-').filter(Boolean);
  if (!w.length) return 'song';
  const out = w[0] + w.slice(1).map((x) => x[0].toUpperCase() + x.slice(1)).join('');
  return /^[0-9]/.test(out) ? `song${out}` : out;
};

// Pecah teks lirik jadi kata berurutan; kata di dalam (kurung) = backing vocal.
export const splitWords = (text) => {
  const words = [];
  String(text || '')
    .split(/(\([^)]*\))/)
    .forEach((seg) => {
      const bg = seg.startsWith('(');
      seg
        .replace(/[()]/g, ' ')
        .split(/\s+/)
        .filter(Boolean)
        .forEach((w) => words.push({w: w.replace(/"/g, "'"), bg}));
    });
  return words;
};

export const cleanLyrics = (lyrics) => (lyrics || []).filter((l) => splitWords(l.text).length > 0);

// Timing cadangan (sebelum analisis): baris dibagi rata sepanjang potongan.
export const evenTiming = (lyrics, dur) => {
  const ls = cleanLyrics(lyrics);
  const a = 0.8;
  const b = Math.max(a + 1, dur - 2.5);
  const slot = (b - a) / Math.max(1, ls.length);
  return ls.map((l, i) => {
    const ws = splitWords(l.text);
    const s0 = a + i * slot;
    const span = slot * 0.85;
    return ws.map((_, k) => [r2(s0 + (k * span) / ws.length), r2(s0 + ((k + 1) * span) / ws.length - 0.02)]);
  });
};

export const timingMatches = (lyrics, timing) => {
  const ls = cleanLyrics(lyrics);
  return Array.isArray(timing) && timing.length === ls.length && ls.every((l, i) => timing[i]?.length === splitWords(l.text).length);
};

// Satu baris lirik → satu baris kode, disusun SESUAI URUTAN NYANYI:
// backing vocal sebelum lirik utama → /* … */, sesudahnya → // …
export const lineCode = (text, i) => {
  const verb = VERBS[i % VERBS.length];
  const words = splitWords(text);
  const firstMain = words.findIndex((w) => !w.bg);
  let code = '  ';
  const ranges = [];
  const put = (k) => {
    ranges[k] = [code.length, code.length + words[k].w.length];
    code += words[k].w;
  };
  const idx = words.map((_, k) => k);
  const lead = firstMain < 0 ? [] : idx.filter((k) => words[k].bg && k < firstMain);
  const main = idx.filter((k) => !words[k].bg);
  const trail = firstMain < 0 ? idx : idx.filter((k) => words[k].bg && k > firstMain);
  if (lead.length) {
    code += '/* ';
    lead.forEach((k, j) => (j && (code += ' '), put(k)));
    code += ' */ ';
  }
  if (main.length) {
    code += `${verb}("`;
    main.forEach((k, j) => (j && (code += ' '), put(k)));
    code += '");';
  }
  if (trail.length) {
    code += main.length ? ' // ' : '// ';
    trail.forEach((k, j) => (j && (code += ' '), put(k)));
  }
  return {code, ranges, words, verb};
};

export const buildLines = (project, timing) => {
  const lyrics = cleanLyrics(project.lyrics);
  const dur = project.end - project.start;
  const fallback = evenTiming(lyrics, dur);
  return lyrics.map((o, i) => {
    const {code, ranges, words, verb} = lineCode(o.text, i);
    let wt = timing?.[i];
    if (!wt || wt.length !== words.length) wt = fallback[i];
    const line = {code, big: !!o.big};
    line.words = words.map((w, k) => ({a: ranges[k][0], b: ranges[k][1], start: wt[k][0], end: wt[k][1], text: w.w, bg: w.bg}));
    line.t = r2(Math.max(0, wt[0][0] - 0.35));
    line.sing = [wt[0][0], wt[wt.length - 1][1]];
    if (i % 3 === 1 && code.includes(`${verb}(`)) line.icon = {char: ICONS[i % ICONS.length], at: verb};
    return line;
  });
};

// Semua yang dibutuhkan komponen video, dari data proyek (+ timing yang sedang diedit).
export const buildContext = (data, timingOverride) => {
  const p = data.project;
  const dur = p.end - p.start;
  const fps = p.fps || 30;
  const bpm = p.bpm || 120;
  const LINES = buildLines(p, timingOverride || data.timing);
  const ends = LINES.flatMap((l) => l.words.map((w) => w.end));
  const lastEnd = ends.length ? Math.max(...ends) : dur - 3;
  const star = clamp(Math.max(lastEnd + 0.1, dur - 0.6), 1.5, dur - 0.3);
  let credit = lastEnd + 0.5;
  const pullBack = star - 0.55;
  if (pullBack - credit < 1.8) credit = 99; // tidak sempat mengetik kredit → cukup di title card
  const OUTRO = {credit, pullBack, collapse: star - 0.1, star};
  const bigLine = LINES.find((l) => l.big);
  const CLIMAX = Math.max(3.2, bigLine ? bigLine.t : LINES.length ? LINES[Math.floor(LINES.length * 0.75)].t : dur * 0.7);
  const fileName = p.fileName || `${kebab(p.title)}.ts`;
  const fn = camel(p.title);
  const PRELUDE = [
    `// ${p.title}${p.artist ? ` — ${p.artist}` : ''}`,
    `export async function ${fn}() {`,
    `  const mood = { bpm: ${Math.round(bpm)}, sky: "night" };`,
    '  let dream = true;',
  ];
  const at = (f) => r2(clamp(f, 1, dur - 1));
  const LOGS = [
    {t: 0.0, text: `~/${kebab(p.title)} $ npm run dev`, kind: 'cmd'},
    {t: 0.3, text: '▲ dev server ready in 312 ms', kind: 'info'},
    {t: 0.6, text: '→ Local:  http://localhost:3000/', kind: 'info'},
    {t: at(CLIMAX * 0.25), text: '[sys] dream.state → fading', kind: 'sys'},
    {t: at(CLIMAX * 0.45), text: `[hmr] update ${fileName} ✓ 27ms`, kind: 'info'},
    {t: at(CLIMAX * 0.62), text: '⚠ gravity detected · 9.81 m/s²', kind: 'warn'},
    {t: at(CLIMAX * 0.85), text: '[sys] cloud9.altitude → 0 m', kind: 'sys'},
    {t: at(CLIMAX + 1.4), text: `✓ ${fn} · all checks passed`, kind: 'ok'},
    {t: at(Math.min(lastEnd, dur - 1.5)), text: '✓ build complete', kind: 'ok'},
  ].sort((a, b) => a.t - b.t);
  return {
    id: p.id,
    title: p.title,
    credit: p.credit || '// made with ♥ by @yourname',
    fileName,
    start: p.start,
    dur,
    fps,
    bpm,
    beat: 60 / bpm,
    beatOffset: p.beatOffset ?? 0,
    audioUrl: data.audioUrl || null,
    energy: data.energy || {frames: 0, bass: [], mid: [], high: [], spec: []},
    vocal: data.vocal || null,
    LINES,
    CLIMAX,
    OUTRO,
    LOGS,
    PRELUDE,
    T: THEMES[p.theme] || THEMES.dawn,
  };
};
