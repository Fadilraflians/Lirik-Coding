import React, {createContext, useContext, useMemo} from 'react';
import {AbsoluteFill, Audio, Easing, interpolate, interpolateColors, random, spring, useCurrentFrame, useVideoConfig} from 'remotion';
import {buildContext} from './model';

const W = 1080;
const H = 1920;
const MONO = "'Cascadia Code', 'JetBrains Mono', Consolas, monospace";
const SANS = "'Segoe UI', 'Inter', system-ui, sans-serif";
const FONT = 58;
const CHAR_W = FONT * 0.6;
const LINE_H = 104;
const GUTTER = 150;
const BAND_Y = 760; // posisi baris aktif di dalam panel
const PANEL_W = 1500;
const PANEL_H = 2000;
// Semua data proyek (baris, timing, tema, audio, energi) lewat context.
const ProjCtx = createContext(null);
const useProject = () => useContext(ProjCtx);

// warna sintaks kode (tetap, tidak ikut tema)
const COLORS = {
  gold: '#E8B96A',
  goldSoft: '#9C8456',
  violet: '#B49CFF',
  text: '#F4EFE6',
  dim: '#6B7280',
  warn: '#F2C14E',
  ok: '#8FD19E',
};

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ease = (x) => Easing.bezier(0.22, 1, 0.36, 1)(clamp(x));

// ---------- audio & waktu ----------
const useClock = () => {
  const frame = useCurrentFrame();
  const {fps, durationInFrames} = useVideoConfig();
  const P = useProject();
  const {CLIMAX} = P;
  const sec = frame / fps;
  const i = Math.min(P.energy.frames - 1, frame);
  const beatPos = (sec - P.beatOffset) / P.beat;
  const beatPhase = beatPos - Math.floor(beatPos);
  const pulse = beatPos < 0 ? 0 : Math.exp(-beatPhase * 5);
  // "dawn": 0 = malam/mimpi, 1 = sunrise/bangun
  const dawn = interpolate(sec, [0, CLIMAX - 3, CLIMAX + 0.2, CLIMAX + 6], [0, 0.25, 0.75, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  return {
    frame,
    fps,
    sec,
    dur: durationInFrames / fps,
    bass: P.energy.bass[i] ?? 0,
    mid: P.energy.mid[i] ?? 0,
    high: P.energy.high[i] ?? 0,
    spec: P.energy.spec[i] ?? [],
    pulse,
    beatPos,
    dawn,
  };
};

const sky = (dawn, night, day) => interpolateColors(dawn, [0, 1], [night, day]);

// ---------- penanda baris ----------
const lineState = (LINES, sec) => {
  let idx = -1;
  LINES.forEach((l, i) => {
    if (sec >= l.t) idx = i;
  });
  return idx;
};

// Ketikan yang mengikuti vokal: awalan diketik cepat sebelum vokal mulai,
// huruf lirik maju sebanding energi vokal antara sing[0] dan sing[1],
// lalu komentar backing vocal diketik cepat di ujung frase.
const vocalAt = (P, sec) => {
  const a = P.vocal?.activity;
  if (!a) return 0;
  return a[Math.max(0, Math.min(a.length - 1, Math.round(sec / P.vocal.hop)))] ?? 0;
};
const singSchedule = (line, P) => {
  const len = line.code.length;
  const [s, e] = line.sing;
  const lead = line.code.length - line.code.trimStart().length;
  const ls = line.lyricStart;
  const le = line.lyricEnd;
  const times = new Array(len).fill(line.t);
  // awalan  `verb("`  : dari t sampai s
  for (let c = lead; c < ls; c++) times[c] = line.t + ((c - lead + 1) / (ls - lead)) * (s - line.t) * 0.95;
  // lirik: waktu dipetakan lewat kumulatif energi vokal
  const singEnd = s + (e - s) * (len > le + 3 ? 0.82 : 0.95);
  const steps = Math.max(2, Math.round((singEnd - s) / 0.01));
  const cum = [0];
  for (let k = 0; k < steps; k++) cum.push(cum[k] + 0.08 + vocalAt(P, s + (k / steps) * (singEnd - s)));
  const total = cum[steps];
  let k = 0;
  const nLyric = le - ls;
  for (let c = ls; c < le; c++) {
    const target = ((c - ls + 1) / nLyric) * total;
    while (k < steps && cum[k + 1] < target) k++;
    times[c] = s + ((k + 1) / steps) * (singEnd - s);
  }
  // penutup `");` dan komentar
  const rest = len - le;
  for (let c = le; c < len; c++) times[c] = singEnd + ((c - le + 1) / rest) * Math.max(0.15, e - singEnd);
  return {times, typeDur: e - line.t, slot: e - line.t, end: e};
};

// Sinkron per kata: tiap kata diketik di rentang [start, end] saat ia dinyanyikan.
// Kata yang ditahan panjang → diketik pelan; kata cepat → muncul cepat.
const wordSchedule = (line) => {
  const len = line.code.length;
  const W = line.words;
  const times = new Array(len).fill(null);
  W.forEach(({a, b, start, end}) => {
    const n = b - a;
    const dur = Math.max(0.06, (end - start) * 0.85);
    for (let j = 0; j < n; j++) times[a + j] = start + (j / n) * dur;
  });
  const lead = line.code.length - line.code.trimStart().length;
  const first = W[0].a;
  // awalan (indentasi, `verb("`, `/* `) diketik cepat sebelum kata pertama
  for (let c = 0; c < first; c++) {
    times[c] = c < lead ? line.t : line.t + ((c - lead + 1) / (first - lead)) * (W[0].start - line.t) * 0.95;
  }
  // karakter penghubung (spasi, `");`, ` // `) ikut muncul tepat sebelum kata berikutnya
  for (let c = first; c < len; c++) {
    if (times[c] !== null) continue;
    const nextW = W.find((w) => w.a > c);
    times[c] = nextW ? nextW.start - 0.01 : W[W.length - 1].end;
  }
  for (let c = 1; c < len; c++) times[c] = Math.max(times[c], times[c - 1]);
  const end = W[W.length - 1].end;
  return {times, typeDur: end - line.t, slot: end - line.t, end};
};

const typeSchedule = (line, i, LINES, P) => {
  if (line.words) return wordSchedule(line);
  if (line.sing) return singSchedule(line, P);
  const next = LINES[i + 1]?.t ?? P.OUTRO.credit;
  const slot = next - line.t;
  const len = line.code.length;
  const typeDur = Math.min(slot * 0.72, len * 0.075 + 0.35);
  const lead = line.code.length - line.code.trimStart().length; // indentasi muncul instan
  const w = [];
  let acc = 0;
  for (let c = lead; c < len; c++) {
    const ch = line.code[c];
    const v = 0.55 + random(`ty${i}-${c}`) * 0.9 + (ch === ' ' ? 0.4 : 0);
    acc += v;
    w.push(acc);
  }
  const times = new Array(len).fill(line.t);
  for (let c = lead; c < len; c++) times[c] = line.t + (w[c - lead] / acc) * typeDur;
  return {times, typeDur, slot, end: line.t + typeDur};
};

const typedCount = (sched, sec) => {
  // pecahan untuk gerak kamera yang halus
  const {times} = sched;
  let n = 0;
  while (n < times.length && times[n] <= sec) n++;
  if (n === 0 || n >= times.length) return n;
  const a = times[n - 1];
  const b = times[n];
  return n - 1 + clamp((sec - a) / (b - a + 1e-6)) * 0.999 + 0.0001;
};

// ---------- syntax highlight ----------
const KW = new Set(['const', 'let', 'if', 'for', 'while', 'return', 'new', 'await', 'export', 'async', 'function', 'of']);
const tokenize = (code) => {
  const re = /(\/\/.*$|\/\*[\s\S]*?(?:\*\/|$))|("[^"]*"?)|([A-Za-z_]\w*)|(\d[\d.]*)|(\s+)|(.)/g;
  const out = [];
  let m;
  while ((m = re.exec(code))) {
    const [t, com, str, id, num] = m;
    let color = COLORS.dim;
    if (com) color = '#7C8597';
    else if (str) color = COLORS.gold;
    else if (num) color = '#FF9E7A';
    else if (id) {
      const nextCh = code[m.index + t.length];
      if (KW.has(id)) color = COLORS.violet;
      else if (id === 'true' || id === 'false') color = '#FF9E7A';
      else if (nextCh === '(') color = '#7FD8FF';
      else if (/^[A-Z]/.test(id)) color = '#FFD38A';
      else color = COLORS.text;
    } else if (/\s/.test(t)) color = 'transparent';
    out.push({t, color, italic: !!com});
  }
  return out;
};

const Code = ({code, n = code.length, glow = 0}) => {
  const toks = useMemo(() => tokenize(code), [code]);
  let left = Math.floor(n);
  return (
    <span>
      {toks.map((k, i) => {
        if (left <= 0) return null;
        const s = k.t.slice(0, left);
        left -= s.length;
        return (
          <span
            key={i}
            style={{
              color: k.color === 'transparent' ? undefined : k.color,
              fontStyle: k.italic ? 'italic' : 'normal',
              textShadow: glow ? `0 0 ${18 * glow}px ${k.color === 'transparent' ? 'transparent' : k.color}` : undefined,
              whiteSpace: 'pre',
            }}
          >
            {s}
          </span>
        );
      })}
    </span>
  );
};

// =====================================================================
// LAPISAN 1: langit aurora yang berubah dari malam ke sunrise
// =====================================================================
const Sky = () => {
  const P = useProject();
  const {frame, bass, mid, dawn, sec} = useClock();
  const base = sky(dawn, ...P.T.base);
  const blobs = [
    {x: 0.2, y: 0.18, r: 900, n: P.T.blobs[0][0], d: P.T.blobs[0][1], sp: 0.011},
    {x: 0.85, y: 0.35, r: 800, n: P.T.blobs[1][0], d: P.T.blobs[1][1], sp: 0.008},
    {x: 0.45, y: 0.75, r: 1000, n: P.T.blobs[2][0], d: P.T.blobs[2][1], sp: 0.006},
    {x: 0.1, y: 0.95, r: 700, n: P.T.blobs[3][0], d: P.T.blobs[3][1], sp: 0.013},
  ];
  return (
    <AbsoluteFill style={{background: base, overflow: 'hidden'}}>
      {blobs.map((b, i) => {
        const x = b.x * W + Math.sin(frame * b.sp + i) * 180;
        const y = b.y * H + Math.cos(frame * b.sp * 1.3 + i * 2) * 220;
        const r = b.r * (1 + bass * 0.18);
        const c = sky(dawn, b.n, b.d);
        return (
          <div
            key={i}
            style={{
              position: 'absolute',
              left: x - r / 2,
              top: y - r / 2,
              width: r,
              height: r,
              borderRadius: '50%',
              background: `radial-gradient(circle, ${c} 0%, transparent 65%)`,
              opacity: 0.38 + mid * 0.25,
              filter: 'blur(60px)',
              mixBlendMode: 'screen',
            }}
          />
        );
      })}
      {/* sinar matahari terbit dari bawah */}
      <div
        style={{
          position: 'absolute',
          left: -400,
          right: -400,
          bottom: -900 + dawn * 500,
          height: 1400,
          borderRadius: '50%',
          background: `radial-gradient(ellipse at 50% 50%, rgba(${P.T.sun[0]},${0.55 * dawn}) 0%, rgba(${P.T.sun[1]},${0.3 * dawn}) 35%, transparent 70%)`,
          filter: 'blur(30px)',
        }}
      />
      {/* god rays lembut dari atas */}
      {[0, 1, 2, 3, 4].map((k) => (
        <div
          key={k}
          style={{
            position: 'absolute',
            top: -300,
            left: 80 + k * 230 + Math.sin(sec * 0.4 + k) * 60,
            width: 90 + k * 25,
            height: H + 600,
            transform: `rotate(${-14 + k * 3}deg)`,
            transformOrigin: '50% 0',
            background: `linear-gradient(180deg, rgba(255,240,210,${0.1 + mid * 0.08}), transparent 75%)`,
            filter: 'blur(30px)',
            mixBlendMode: 'screen',
            opacity: 0.5 + 0.5 * Math.sin(sec * 0.7 + k * 1.7),
          }}
        />
      ))}
    </AbsoluteFill>
  );
};

// =====================================================================
// LAPISAN 2: bintang & bokeh dengan paralaks + bintang jatuh
// =====================================================================
const Starfield = () => {
  const P = useProject();
  const {frame, high, dawn, pulse} = useClock();
  const layers = [
    {n: 70, size: [1.5, 3.5], speed: 0.12, blur: 0, op: 0.9},
    {n: 26, size: [6, 14], speed: 0.35, blur: 3, op: 0.5},
    {n: 12, size: [30, 70], speed: 0.8, blur: 16, op: 0.22},
  ];
  const shooters = [3.4, 11.8, 19.5, 27.1, 33.0, 41.6];
  return (
    <AbsoluteFill style={{overflow: 'hidden'}}>
      {layers.map((L, li) =>
        new Array(L.n).fill(0).map((_, i) => {
          const k = `${li}-${i}`;
          const s = L.size[0] + random(`s${k}`) * (L.size[1] - L.size[0]);
          const x = (random(`x${k}`) * W + frame * L.speed * 0.4) % (W + 100) - 50;
          const y = (random(`y${k}`) * H - frame * L.speed + H * 4) % (H + 100) - 50;
          const tw = 0.5 + 0.5 * Math.sin(frame / (6 + random(`t${k}`) * 14) + i);
          const col = li === 0 ? '#FFFFFF' : sky(dawn, ...(li === 1 ? P.T.star1 : P.T.star2));
          return (
            <div
              key={k}
              style={{
                position: 'absolute',
                left: x,
                top: y,
                width: s * (1 + high * 0.5 * (li === 0 ? 1 : 0.3)),
                height: s * (1 + high * 0.5 * (li === 0 ? 1 : 0.3)),
                borderRadius: '50%',
                background: col,
                opacity: L.op * (li === 0 ? (0.3 + tw * 0.7) * (1 - dawn * 0.6) : 0.5 + tw * 0.5) * (1 + pulse * 0.3),
                filter: L.blur ? `blur(${L.blur}px)` : undefined,
                boxShadow: li === 0 ? `0 0 ${4 + high * 8}px #fff` : undefined,
              }}
            />
          );
        }),
      )}
      {shooters.map((t, i) => {
        const p = (frame / 30 - t) / 0.9;
        if (p < 0 || p > 1) return null;
        const x0 = 150 + random(`sx${i}`) * 700;
        const y0 = 120 + random(`sy${i}`) * 500;
        const x = x0 + p * 700;
        const y = y0 + p * 380;
        return (
          <div
            key={`sh${i}`}
            style={{
              position: 'absolute',
              left: x - 260,
              top: y,
              width: 260,
              height: 3,
              transform: 'rotate(28deg)',
              transformOrigin: '100% 50%',
              background: 'linear-gradient(90deg, transparent, rgba(255,255,255,0.9))',
              opacity: Math.sin(p * Math.PI),
              filter: 'drop-shadow(0 0 8px #fff)',
              borderRadius: 3,
            }}
          />
        );
      })}
    </AbsoluteFill>
  );
};

// =====================================================================
// LAPISAN 3: gelombang kejut tiap bar + cincin spektrum
// =====================================================================
const Shockwaves = () => {
  const {sec, dawn, spec, bass} = useClock();
  const cx = W / 2;
  const cy = 820;
  const P = useProject();
  const {LINES} = P;
  const rings = LINES.map((l) => ({t: l.t, big: l.big}));
  return (
    <AbsoluteFill style={{pointerEvents: 'none'}}>
      {/* cincin spektrum audio di belakang panel */}
      <svg width={W} height={H} style={{position: 'absolute', inset: 0, mixBlendMode: 'screen'}}>
        {spec.map((v, i) => {
          const N = spec.length * 2;
          return [i, N - 1 - i].map((j, s) => {
            const a = (j / N) * Math.PI * 2 - Math.PI / 2;
            const r0 = 330 + bass * 40;
            const r1 = r0 + 20 + v * 150;
            return (
              <line
                key={`${i}-${s}`}
                x1={cx + Math.cos(a) * r0}
                y1={cy + Math.sin(a) * r0}
                x2={cx + Math.cos(a) * r1}
                y2={cy + Math.sin(a) * r1}
                stroke={sky(dawn, ...P.T.ring)}
                strokeOpacity={0.1 + v * 0.55}
                strokeWidth={5}
                strokeLinecap="round"
              />
            );
          });
        })}
      </svg>
      {rings.map((r, i) => {
        const p = (sec - r.t) / (r.big ? 1.6 : 1.1);
        if (p < 0 || p > 1) return null;
        const rad = (r.big ? 1400 : 700) * ease(p);
        return (
          <div
            key={i}
            style={{
              position: 'absolute',
              left: cx - rad,
              top: cy - rad,
              width: rad * 2,
              height: rad * 2,
              borderRadius: '50%',
              border: `${r.big ? 10 : 4}px solid ${sky(dawn, ...P.T.wave)}`,
              opacity: (1 - p) * (r.big ? 0.9 : 0.45),
              filter: 'blur(1.5px)',
              boxShadow: `0 0 40px ${sky(dawn, ...P.T.waveGlow)}`,
            }}
          />
        );
      })}
    </AbsoluteFill>
  );
};

// =====================================================================
// LAPISAN 4: panel kode kaca 3D
// =====================================================================
const CAMS = [
  {rx: 14, ry: -10, rz: -6, z: 0},
  {rx: 9, ry: 8, rz: -3, z: 60},
  {rx: 18, ry: -4, rz: -9, z: -40},
  {rx: 6, ry: 12, rz: -2, z: 30},
  {rx: 15, ry: -13, rz: -7, z: 80},
  {rx: 11, ry: 4, rz: -5, z: -20},
];

const useCamera = () => {
  const P = useProject();
  const {LINES} = P;
  const {sec, fps, frame, bass, pulse} = useClock();
  const idx = lineState(LINES, sec);
  const from = CAMS[(idx + CAMS.length) % CAMS.length];
  const to = CAMS[(idx + 1) % CAMS.length];
  const t0 = LINES[Math.max(0, idx)]?.t ?? 0;
  const s = idx < 0 ? 0 : spring({frame: frame - t0 * fps, fps, config: {damping: 18, mass: 1.1}});
  const lerp = (k) => from[k] + (to[k] - from[k]) * s;
  const drift = (f, a) => Math.sin(frame / f) * a;
  return {
    rx: lerp('rx') + drift(47, 2),
    ry: lerp('ry') + drift(61, 3),
    rz: lerp('rz') + drift(53, 1.2),
    z: lerp('z') + bass * 40 + pulse * 18,
  };
};

const Panel = () => {
  const P = useProject();
  const {LINES, CLIMAX} = P;
  const {sec, frame, fps, dawn, pulse, bass} = useClock();
  const cam = useCamera();
  const idx = lineState(LINES, sec);
  const scheds = useMemo(() => LINES.map((l, i) => typeSchedule(l, i, LINES, P)), [LINES]);

  // kredit di akhir diperlakukan seperti baris tambahan
  const creditLine = {t: P.OUTRO.credit, code: P.credit};
  const creditSched = useMemo(() => typeSchedule({...creditLine}, LINES.length, LINES, P), [LINES]);
  const showCredit = sec >= P.OUTRO.credit;

  const all = [...P.PRELUDE.map((c) => ({code: c, pre: true})), ...LINES.slice(0, idx + 1)];
  if (showCredit) all.push(creditLine);
  const activeIdx = all.length - 1;
  const activeLine = showCredit ? creditLine : idx >= 0 ? LINES[idx] : null;
  const activeSched = showCredit ? creditSched : idx >= 0 ? scheds[idx] : null;
  const n = activeSched ? typedCount(activeSched, sec) : 0;

  // scroll vertikal ke baris aktif
  const lineStart = activeLine ? activeLine.t : 0;
  const sv = activeLine ? spring({frame: frame - lineStart * fps, fps, config: {damping: 20}}) : 1;
  const scrollY = BAND_Y - (activeIdx - 1 + sv) * LINE_H;

  // pan horizontal mengikuti kursor
  const panFor = (count) => -Math.max(0, GUTTER + count * CHAR_W - 960);
  const prevLen = idx > 0 ? LINES[idx - 1].code.length : 0;
  const pan = activeLine
    ? interpolate(sec - lineStart, [0, 0.4], [panFor(showCredit ? LINES.at(-1).code.length : prevLen), 0], {
        extrapolateRight: 'clamp',
        easing: Easing.out(Easing.cubic),
      }) + panFor(n)
    : 0;

  // glitch singkat di awal setiap baris
  const gl = activeLine ? clamp(1 - (sec - lineStart) / 0.18) : 0;
  const gx = gl ? (random(`g${frame}`) - 0.5) * 30 * gl : 0;

  // intro/outro transform
  const pull = interpolate(sec, [P.OUTRO.pullBack, P.OUTRO.collapse], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.inOut(Easing.cubic),
  });
  const vanish = interpolate(sec, [P.OUTRO.collapse - 0.1, P.OUTRO.collapse + 0.25], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const intro = interpolate(sec, [0, 0.9], [0, 1], {extrapolateRight: 'clamp', easing: Easing.out(Easing.cubic)});

  const climaxP = (sec - CLIMAX) / 1.2;
  const shake = climaxP > 0 && climaxP < 1 ? (1 - climaxP) * 18 : 0;
  const sx = shake ? (random(`sx${frame}`) - 0.5) * shake : 0;
  const sy = shake ? (random(`sy${frame}`) - 0.5) * shake : 0;

  const borderAngle = (frame * 2) % 360;
  const accent = sky(dawn, ...P.T.accent);
  const accent2 = sky(dawn, ...P.T.accent2);

  // percikan di kursor
  const cursorX = GUTTER + n * CHAR_W;
  const sparks = [];
  if (activeSched && activeLine) {
    activeSched.times.forEach((tt, c) => {
      const age = sec - tt;
      if (age < 0 || age > 0.45 || activeLine.code[c] === ' ') return;
      for (let k = 0; k < 3; k++) {
        const id = `${activeLine.t}-${c}-${k}`;
        const vx = (random(`vx${id}`) - 0.3) * 260;
        const vy = -120 - random(`vy${id}`) * 260;
        sparks.push({
          x: GUTTER + (c + 0.5) * CHAR_W + vx * age,
          y: vy * age + 900 * age * age,
          o: 1 - age / 0.45,
          s: 3 + random(`ss${id}`) * 5,
        });
      }
    });
  }

  // autocomplete
  let popup = null;
  if (activeLine?.ac) {
    const ws = activeLine.code.indexOf(activeLine.ac.word);
    const we = ws + activeLine.ac.word.length;
    const doneT = activeSched.times[Math.min(we, activeSched.times.length - 1)] ?? activeLine.t;
    if (n > ws + 0.5 && sec < doneT + 0.25) {
      const typed = activeLine.code.slice(ws, Math.max(ws, Math.floor(n)));
      popup = {x: GUTTER + ws * CHAR_W, typed, opts: activeLine.ac.options};
    }
  }

  // ikon aksen
  let icon = null;
  if (activeLine?.icon) {
    const at = activeLine.code.indexOf(activeLine.icon.at);
    const it = activeSched.times[at] ?? activeLine.t;
    const age = sec - it;
    if (age > 0 && age < 1.6) {
      const sp = spring({frame: frame - it * fps, fps, config: {damping: 9}});
      icon = {x: GUTTER + (at + activeLine.icon.at.length / 2) * CHAR_W, s: sp, o: interpolate(age, [1.1, 1.6], [1, 0], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'}), ch: activeLine.icon.char};
    }
  }

  const cursorOn = Math.floor(frame / 12) % 2 === 0 || (activeSched && sec < activeSched.end);
  const bandGlow = 0.35 + pulse * 0.45 + (activeLine?.big ? clamp(1 - (sec - CLIMAX) / 2) * 1.2 : 0);

  return (
    <AbsoluteFill style={{perspective: 1500, perspectiveOrigin: '50% 42%'}}>
      <div
        style={{
          position: 'absolute',
          left: -60 + sx,
          top: 0 + sy,
          width: PANEL_W,
          height: PANEL_H,
          transformStyle: 'preserve-3d',
          transformOrigin: '50% 42%',
          transform: `translate3d(${gx}px, ${-40 - pull * 120}px, ${cam.z - pull * 900 - (1 - intro) * 600}px) rotateX(${cam.rx + pull * 24}deg) rotateY(${cam.ry * (1 - pull) + pull * 6}deg) rotateZ(${cam.rz * (1 - pull)}deg) scaleY(${vanish})`,
          opacity: interpolate(sec, [0, 0.4], [0, 1], {extrapolateRight: 'clamp'}) * (vanish > 0.02 ? 1 : 0),
        }}
      >
        {/* bingkai kaca dengan border gradien berputar */}
        <div
          style={{
            position: 'absolute',
            inset: 0,
            borderRadius: 48,
            boxShadow: `0 60px 160px rgba(0,0,0,0.65), 0 0 ${80 + bass * 80}px ${accent}55`,
          }}
        >
          {/* cincin border saja (dimask), supaya gradien tidak tembus ke kaca */}
          <div
            style={{
              position: 'absolute',
              inset: 0,
              borderRadius: 48,
              padding: 4,
              background: `conic-gradient(from ${borderAngle}deg, ${accent}, transparent 25%, ${accent2} 50%, transparent 75%, ${accent})`,
              WebkitMask: 'linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)',
              WebkitMaskComposite: 'xor',
              maskComposite: 'exclude',
            }}
          />
          <div
            style={{
              position: 'absolute',
              inset: 4,
              borderRadius: 45,
              background: 'linear-gradient(160deg, rgba(22,20,40,0.82) 0%, rgba(10,10,20,0.78) 55%, rgba(18,10,22,0.85) 100%)',
              overflow: 'hidden',
            }}
          >
            {/* header */}
            <div
              style={{
                position: 'absolute',
                left: 0,
                right: 0,
                top: 0,
                height: 110,
                display: 'flex',
                alignItems: 'center',
                gap: 22,
                padding: '0 50px',
                borderBottom: '1px solid rgba(255,255,255,0.07)',
                fontFamily: MONO,
                fontSize: 30,
                color: COLORS.dim,
              }}
            >
              {['#FF5F57', '#FEBC2E', '#28C840'].map((c) => (
                <div key={c} style={{width: 22, height: 22, borderRadius: 11, background: c, opacity: 0.85}} />
              ))}
              <div
                style={{
                  marginLeft: 30,
                  padding: '12px 26px',
                  borderRadius: 14,
                  background: 'rgba(255,255,255,0.06)',
                  color: COLORS.text,
                }}
              >
                <span style={{color: '#3178C6', fontWeight: 700, marginRight: 14}}>TS</span>
                {P.fileName}
              </div>
              <div style={{marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 14, color: '#FF6B8B'}}>
                <div
                  style={{
                    width: 16,
                    height: 16,
                    borderRadius: 8,
                    background: '#FF3D6E',
                    boxShadow: `0 0 ${10 + pulse * 20}px #FF3D6E`,
                    opacity: 0.5 + pulse * 0.5,
                  }}
                />
                LIVE
              </div>
            </div>

            {/* band baris aktif */}
            <div
              style={{
                position: 'absolute',
                left: 0,
                right: 0,
                top: BAND_Y - 18,
                height: LINE_H + 10,
                background: `linear-gradient(90deg, ${accent}10, ${accent}33 30%, ${accent}18 70%, transparent)`,
                borderTop: `2px solid ${accent}${Math.round(clamp(bandGlow * 0.7) * 255).toString(16).padStart(2, '0')}`,
                borderBottom: `1px solid ${accent}44`,
                boxShadow: `0 0 ${60 * bandGlow}px ${accent}66, inset 0 0 ${40 * bandGlow}px ${accent}33`,
              }}
            />
            {/* kilauan yang menyapu band */}
            {activeLine ? (
              <div
                style={{
                  position: 'absolute',
                  top: BAND_Y - 18,
                  height: LINE_H + 10,
                  left: interpolate(sec - activeLine.t, [0, 0.7], [-400, PANEL_W + 200], {extrapolateRight: 'clamp'}),
                  width: 160,
                  background: 'linear-gradient(90deg, transparent, rgba(255,236,200,0.16), transparent)',
                  filter: 'blur(10px)',
                }}
              />
            ) : null}

            {/* kolom kode */}
            <div style={{position: 'absolute', left: 0, top: 0, transform: `translate(${pan}px, ${scrollY}px)`}}>
              {all.map((l, i) => {
                const d = activeIdx - i;
                const isActive = d === 0 && !l.pre;
                const lineNo = i + 1;
                const op = isActive ? 1 : clamp(0.78 - d * 0.1, 0.1, 0.8);
                const blur = isActive ? 0 : Math.min(6, d * 0.9);
                const count = isActive ? n : l.code.length;
                const rgb = isActive && gl > 0;
                return (
                  <div
                    key={i}
                    style={{
                      position: 'absolute',
                      top: i * LINE_H,
                      left: 0,
                      height: LINE_H,
                      display: 'flex',
                      alignItems: 'center',
                      fontFamily: MONO,
                      fontSize: isActive ? FONT : FONT * 0.92,
                      fontWeight: isActive ? 600 : 400,
                      opacity: op,
                      filter: blur ? `blur(${blur}px)` : undefined,
                      whiteSpace: 'pre',
                    }}
                  >
                    <div
                      style={{
                        width: GUTTER - 30,
                        marginRight: 30,
                        textAlign: 'right',
                        color: isActive ? accent : '#4B5165',
                        fontSize: 34,
                        borderRight: `4px solid ${isActive ? accent : i % 3 === 0 ? '#3FB95055' : 'transparent'}`,
                        paddingRight: 20,
                      }}
                    >
                      {lineNo}
                    </div>
                    <div
                      style={{
                        position: 'relative',
                        textShadow: rgb ? `${-8 * gl}px 0 rgba(255,40,90,0.8), ${8 * gl}px 0 rgba(40,220,255,0.8)` : undefined,
                      }}
                    >
                      <Code code={l.code} n={count} glow={isActive ? 0.5 + pulse * 0.5 : 0} />
                      {isActive ? (
                        <span
                          style={{
                            display: 'inline-block',
                            width: 5,
                            height: FONT * 1.05,
                            marginLeft: 3,
                            verticalAlign: 'middle',
                            background: '#fff',
                            opacity: cursorOn ? 1 : 0,
                            boxShadow: `0 0 18px ${accent}, 0 0 40px ${accent}`,
                          }}
                        />
                      ) : null}
                    </div>
                  </div>
                );
              })}

              {/* pantulan baris aktif */}
              {activeLine ? (
                <div
                  style={{
                    position: 'absolute',
                    top: activeIdx * LINE_H + LINE_H * 0.95,
                    left: GUTTER,
                    fontFamily: MONO,
                    fontSize: FONT,
                    fontWeight: 600,
                    transform: 'scaleY(-0.55)',
                    transformOrigin: '0 0',
                    opacity: 0.16,
                    filter: 'blur(2px)',
                    whiteSpace: 'pre',
                  }}
                >
                  <Code code={activeLine.code} n={n} />
                </div>
              ) : null}

              {/* percikan */}
              {sparks.map((p, k) => (
                <div
                  key={k}
                  style={{
                    position: 'absolute',
                    left: p.x,
                    top: activeIdx * LINE_H + LINE_H / 2 + p.y,
                    width: p.s,
                    height: p.s,
                    borderRadius: '50%',
                    background: '#FFE7B3',
                    opacity: p.o,
                    boxShadow: `0 0 12px ${accent}`,
                  }}
                />
              ))}

              {/* ikon aksen */}
              {icon ? (
                <div
                  style={{
                    position: 'absolute',
                    left: icon.x - 60,
                    top: activeIdx * LINE_H - 120,
                    width: 120,
                    height: 120,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: 86,
                    color: '#FFE2A8',
                    transform: `scale(${icon.s}) rotate(${(1 - icon.s) * -40}deg)`,
                    opacity: icon.o,
                    textShadow: `0 0 30px ${accent}, 0 0 60px ${accent}`,
                  }}
                >
                  {icon.ch}
                </div>
              ) : null}

              {/* popup autocomplete */}
              {popup ? (
                <div
                  style={{
                    position: 'absolute',
                    left: popup.x - 20,
                    top: activeIdx * LINE_H + LINE_H + 14,
                    width: 520,
                    borderRadius: 20,
                    background: 'rgba(16,16,30,0.92)',
                    border: `1px solid ${accent}66`,
                    boxShadow: `0 30px 60px rgba(0,0,0,0.6), 0 0 30px ${accent}33`,
                    fontFamily: MONO,
                    fontSize: 36,
                    padding: 10,
                  }}
                >
                  {popup.opts.map((o, k) => (
                    <div
                      key={o}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 18,
                        padding: '12px 18px',
                        borderRadius: 12,
                        background: k === 0 ? `${accent}33` : 'transparent',
                        color: k === 0 ? COLORS.text : '#9AA0B4',
                      }}
                    >
                      <span style={{color: k === 0 ? accent : '#7C6BD6', fontSize: 30}}>{k === 0 ? 'ƒ' : '◇'}</span>
                      <span>
                        <b style={{color: k === 0 ? '#fff' : undefined}}>{o.slice(0, popup.typed.length)}</b>
                        {o.slice(popup.typed.length)}
                      </span>
                      <span style={{marginLeft: 'auto', fontSize: 24, color: '#5D6275'}}>{k === 0 ? 'method' : 'const'}</span>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </AbsoluteFill>
  );
};

// =====================================================================
// LAPISAN 5: ledakan glyph saat klimaks
// =====================================================================
const GlyphBurst = () => {
  const P = useProject();
  const {CLIMAX} = P;
  const {sec, dawn} = useClock();
  const p = (sec - CLIMAX) / 1.8;
  if (p < 0 || p > 1) return null;
  const chars = '{}();=>*✦01<>/[]☀✧';
  return (
    <AbsoluteFill style={{pointerEvents: 'none'}}>
      {new Array(56).fill(0).map((_, i) => {
        const a = random(`ga${i}`) * Math.PI * 2;
        const v = 500 + random(`gv${i}`) * 900;
        const e = ease(p);
        const x = W / 2 + Math.cos(a) * v * e;
        const y = 820 + Math.sin(a) * v * e + 300 * p * p;
        const ch = chars[Math.floor(random(`gc${i}`) * chars.length)];
        return (
          <div
            key={i}
            style={{
              position: 'absolute',
              left: x,
              top: y,
              fontFamily: MONO,
              fontSize: 30 + random(`gs${i}`) * 50,
              color: sky(dawn, ...P.T.glyph),
              opacity: 1 - p,
              transform: `rotate(${(random(`gr${i}`) - 0.5) * 720 * p}deg)`,
              textShadow: '0 0 20px #FFC36E',
            }}
          >
            {ch}
          </div>
        );
      })}
    </AbsoluteFill>
  );
};

// =====================================================================
// LAPISAN 6: HUD atas + terminal kaca bawah
// =====================================================================
const Hud = () => {
  const P = useProject();
  const {CLIMAX} = P;
  const {sec, dawn, pulse, frame} = useClock();
  const dream = Math.round(interpolate(sec, [0, CLIMAX], [100, 0], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'}));
  const mm = String(Math.floor((P.start + sec) / 60)).padStart(1, '0');
  const ss = String(Math.floor((P.start + sec) % 60)).padStart(2, '0');
  const accent = sky(dawn, ...P.T.accent);
  const chip = {
    padding: '14px 24px',
    borderRadius: 40,
    background: 'rgba(12,12,24,0.55)',
    border: '1px solid rgba(255,255,255,0.12)',
    display: 'flex',
    alignItems: 'center',
    gap: 14,
  };
  const intro = interpolate(sec, [0.6, 1.4], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'});
  const out = interpolate(sec, [P.OUTRO.pullBack, P.OUTRO.collapse], [1, 0], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'});
  return (
    <AbsoluteFill style={{opacity: intro * out, fontFamily: MONO, fontSize: 28, color: COLORS.text}}>
      <div style={{position: 'absolute', top: 90, left: 70, right: 70, display: 'flex', gap: 18, alignItems: 'center'}}>
        <div style={chip}>
          <div style={{width: 14, height: 14, borderRadius: 7, background: '#FF3D6E', opacity: Math.floor(frame / 15) % 2 ? 1 : 0.3}} />
          {mm}:{ss}
        </div>
        <div style={chip}>
          <span style={{color: accent}}>♪</span> {P.bpm} BPM
          <span style={{display: 'inline-flex', gap: 5, marginLeft: 6}}>
            {[0, 1, 2, 3].map((b) => (
              <span
                key={b}
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: 5,
                  background: Math.floor(Math.max(0, (sec - P.beatOffset) / P.beat)) % 4 === b ? accent : 'rgba(255,255,255,0.18)',
                  boxShadow: Math.floor(Math.max(0, (sec - P.beatOffset) / P.beat)) % 4 === b ? `0 0 ${8 + pulse * 10}px ${accent}` : undefined,
                }}
              />
            ))}
          </span>
        </div>
        <div style={{...chip, marginLeft: 'auto', flexDirection: 'column', alignItems: 'stretch', gap: 8, padding: '12px 24px'}}>
          <div style={{fontSize: 22, color: '#A9AEC2', display: 'flex', justifyContent: 'space-between', gap: 20}}>
            <span>DREAM</span>
            <span style={{color: dream > 0 ? '#C8B6FF' : COLORS.ok}}>{dream > 0 ? `${dream}%` : 'OFF'}</span>
          </div>
          <div style={{width: 220, height: 8, borderRadius: 4, background: 'rgba(255,255,255,0.1)', overflow: 'hidden'}}>
            <div
              style={{
                width: `${dream}%`,
                height: '100%',
                background: 'linear-gradient(90deg, #6E4BFF, #D46BFF)',
                boxShadow: '0 0 12px #A27BFF',
              }}
            />
          </div>
        </div>
      </div>
      <Terminal accent={accent} />
    </AbsoluteFill>
  );
};

const Terminal = ({accent}) => {
  const P = useProject();
  const {sec, spec, frame} = useClock();
  const shown = P.LOGS.filter((l) => sec >= l.t).slice(-5);
  const kindColor = {cmd: COLORS.text, info: '#9AA0B4', sys: '#B9A6FF', warn: COLORS.warn, ok: COLORS.ok};
  const spin = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'[Math.floor(frame / 3) % 10];
  return (
    <div
      style={{
        position: 'absolute',
        left: 70,
        right: 70,
        bottom: 110,
        borderRadius: 28,
        background: 'linear-gradient(180deg, rgba(14,14,28,0.78), rgba(8,8,16,0.88))',
        border: '1px solid rgba(255,255,255,0.12)',
        boxShadow: `0 30px 90px rgba(0,0,0,0.55), 0 0 40px ${accent}22`,
        padding: '28px 38px 30px',
        overflow: 'hidden',
      }}
    >
      <div style={{display: 'flex', alignItems: 'center', gap: 30, fontSize: 22, color: '#6E7489', marginBottom: 18}}>
        <span style={{color: COLORS.text, borderBottom: `3px solid ${accent}`, paddingBottom: 6}}>TERMINAL</span>
        <span>OUTPUT</span>
        <span>PROBLEMS 0</span>
        <div style={{marginLeft: 'auto', display: 'flex', alignItems: 'flex-end', gap: 4, height: 36}}>
          {spec.map((v, i) => (
            <div
              key={i}
              style={{
                width: 7,
                height: 4 + v * 32,
                borderRadius: 3,
                background: `linear-gradient(180deg, ${accent}, #6E4BFF)`,
                opacity: 0.5 + v * 0.5,
              }}
            />
          ))}
        </div>
      </div>
      <div style={{fontSize: 27, lineHeight: 1.7, minHeight: 46 * 5}}>
        {shown.map((l, i) => {
          const age = sec - l.t;
          const chars = Math.floor(clamp(age / 0.35) * l.text.length);
          return (
            <div key={l.t} style={{color: kindColor[l.kind], opacity: i === shown.length - 1 ? 1 : 0.75, whiteSpace: 'pre'}}>
              {l.text.slice(0, chars)}
            </div>
          );
        })}
        <div style={{color: '#6E7489'}}>
          {spin} watching for changes<span style={{opacity: Math.floor(frame / 10) % 2 ? 1 : 0}}>_</span>
        </div>
      </div>
    </div>
  );
};

// =====================================================================
// LAPISAN 7: intro kelopak mata terbuka, flash, title card, overlay sinema
// =====================================================================
const Eyelids = () => {
  const {sec} = useClock();
  // buka, kedip sekali, lalu terbuka penuh
  const open = interpolate(sec, [0, 0.55, 0.75, 0.85, 1.05, 1.5], [0, 0.55, 0.55, 0.1, 0.8, 1], {
    extrapolateRight: 'clamp',
    easing: Easing.inOut(Easing.quad),
  });
  if (open >= 1) return null;
  const gap = open * (H / 2 + 300);
  const lid = (top) => (
    <div
      style={{
        position: 'absolute',
        left: -300,
        width: W + 600,
        height: H,
        borderRadius: '50%',
        background: '#000',
        top: top ? -H + H / 2 - gap : H / 2 + gap,
        boxShadow: '0 0 120px 80px #000',
      }}
    />
  );
  return (
    <AbsoluteFill style={{pointerEvents: 'none'}}>
      {lid(true)}
      {lid(false)}
    </AbsoluteFill>
  );
};

const Flash = () => {
  const P = useProject();
  const {LINES, CLIMAX} = P;
  const {sec, pulse} = useClock();
  const climax = interpolate(sec, [CLIMAX - 0.04, CLIMAX + 0.05, CLIMAX + 0.45], [0, 0.75, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const sunrise = interpolate(sec, [P.OUTRO.collapse - 0.05, P.OUTRO.star, P.OUTRO.star + 0.6], [0, 1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  // kebocoran cahaya pada bar 4, 8, 12
  const leaks = [4, 8].map((b) => LINES[b]?.t).filter(Boolean);
  return (
    <AbsoluteFill style={{pointerEvents: 'none'}}>
      {leaks.map((t, i) => {
        const p = (sec - t) / 1.4;
        if (p < 0 || p > 1) return null;
        return (
          <div
            key={i}
            style={{
              position: 'absolute',
              top: -200,
              left: -800 + p * 2400,
              width: 700,
              height: H + 400,
              transform: 'rotate(18deg)',
              background: 'linear-gradient(90deg, transparent, rgba(255,140,90,0.35), rgba(255,220,160,0.45), transparent)',
              filter: 'blur(40px)',
              mixBlendMode: 'screen',
              opacity: Math.sin(p * Math.PI),
            }}
          />
        );
      })}
      <AbsoluteFill style={{background: '#FFF6E6', opacity: climax}} />
      <AbsoluteFill
        style={{background: 'radial-gradient(circle at 50% 50%, #FFFFFF 0%, #FFE2A8 40%, #FF9F6B 100%)', opacity: sunrise}}
      />
      <AbsoluteFill style={{background: `radial-gradient(circle at 50% 45%, rgba(255,255,255,${pulse * 0.05}), transparent 60%)`}} />
    </AbsoluteFill>
  );
};

const TitleCard = () => {
  const P = useProject();
  const {sec, frame, fps, dur} = useClock();
  const t0 = P.OUTRO.star;
  if (sec < t0 - 0.05) return null;
  const p = clamp((sec - t0) / (dur - t0));
  const s = spring({frame: frame - t0 * fps, fps, config: {damping: 14}});
  const fadeOut = interpolate(sec, [dur - 0.45, dur], [1, 0], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'});
  return (
    <AbsoluteFill style={{justifyContent: 'center', alignItems: 'center', opacity: fadeOut}}>
      <AbsoluteFill style={{background: 'radial-gradient(circle at 50% 50%, #2A1418 0%, #0A0608 70%)', opacity: clamp((sec - t0) / 0.25)}} />
      {/* bintang 4 sudut */}
      <svg width={600} height={600} style={{position: 'absolute', top: H / 2 - 520, transform: `scale(${0.4 + s * 0.6}) rotate(${p * 40}deg)`}}>
        <defs>
          <radialGradient id="g">
            <stop offset="0" stopColor="#FFF" />
            <stop offset="0.3" stopColor="#FFD38A" stopOpacity="0.8" />
            <stop offset="1" stopColor="#FF9F6B" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx={300} cy={300} r={240} fill="url(#g)" opacity={0.45} />
        <path d="M300 60 L322 278 L540 300 L322 322 L300 540 L278 322 L60 300 L278 278 Z" fill="#FFF3D6" />
      </svg>
      <div
        style={{
          position: 'relative',
          top: 140,
          fontFamily: SANS,
          fontWeight: 800,
          fontSize: 104,
          letterSpacing: 4 + s * 14,
          whiteSpace: 'nowrap',
          textAlign: 'center',
          color: '#FFF3DF',
          textShadow: '0 0 40px rgba(255,190,110,0.8), 0 0 100px rgba(255,120,80,0.5)',
          opacity: s,
          transform: `translateY(${(1 - s) * 60}px)`,
        }}
      >
        {P.title.toUpperCase()}
      </div>
      <div
        style={{
          position: 'relative',
          top: 180,
          fontFamily: MONO,
          fontSize: 34,
          color: '#E8B96A',
          opacity: clamp((sec - t0 - 0.2) / 0.3),
          letterSpacing: 4,
        }}
      >
        {P.credit.replace('// ', '')}
      </div>
    </AbsoluteFill>
  );
};

const CinemaOverlay = () => {
  const {frame} = useClock();
  return (
    <AbsoluteFill style={{pointerEvents: 'none'}}>
      {/* grain film */}
      <svg width={W} height={H} style={{position: 'absolute', inset: 0, opacity: 0.09, mixBlendMode: 'overlay'}}>
        <filter id="n">
          <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed={frame % 50} />
        </filter>
        <rect width="100%" height="100%" filter="url(#n)" />
      </svg>
      {/* vignette */}
      <AbsoluteFill style={{background: 'radial-gradient(ellipse at 50% 45%, transparent 55%, rgba(0,0,0,0.65) 100%)'}} />
      {/* letterbox tipis */}
      <div style={{position: 'absolute', top: 0, left: 0, right: 0, height: 40, background: '#000'}} />
      <div style={{position: 'absolute', bottom: 0, left: 0, right: 0, height: 40, background: '#000'}} />
    </AbsoluteFill>
  );
};

// =====================================================================
// props: data = hasil loadProject(id) (Remotion: lewat calculateMetadata), timing = override live dari editor
export const LyricVideo = ({data, timing}) => {
  const ctx = useMemo(() => (data ? buildContext(data, timing) : null), [data, timing]);
  if (!ctx) return <AbsoluteFill style={{background: '#000'}} />;
  return (
    <ProjCtx.Provider value={ctx}>
      <LyricVideoInner />
    </ProjCtx.Provider>
  );
};

const LyricVideoInner = () => {
  const P = useProject();
  const {fps} = useVideoConfig();
  const {sec, dur} = useClock();
  const dreamBlur = interpolate(sec, [0, 1.5], [18, 0], {extrapolateRight: 'clamp'});
  return (
    <AbsoluteFill style={{background: '#000'}}>
      {P.audioUrl ? (
        <Audio
          src={P.audioUrl}
          volume={(f) => interpolate(f / fps, [0, 0.3, dur - 0.8, dur], [0, 1, 1, 0], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'})}
        />
      ) : null}
      <AbsoluteFill style={{filter: dreamBlur > 0.1 ? `blur(${dreamBlur}px)` : undefined}}>
        <Sky />
        <Starfield />
        <Shockwaves />
        <Panel />
        <GlyphBurst />
        <Hud />
      </AbsoluteFill>
      <Flash />
      <TitleCard />
      <Eyelids />
      <CinemaOverlay />
    </AbsoluteFill>
  );
};
