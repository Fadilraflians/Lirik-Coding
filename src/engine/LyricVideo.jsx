import React, {createContext, useContext, useMemo} from 'react';
import {AbsoluteFill, Audio, Easing, interpolate, interpolateColors, random, spring, useCurrentFrame, useVideoConfig} from 'remotion';
import {buildContext, camel} from './model';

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
    const dur = Math.min(Math.max(0.06, (end - start) * 0.85), Math.max(0.45, n * 0.18));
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
const KW = new Set(['const', 'let', 'if', 'else', 'for', 'while', 'return', 'new', 'await', 'export', 'async', 'function', 'of', 'throw', 'when', 'Error', 'say', 'whisper', 'sing', 'echo', 'print', 'feel', 'said']);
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
// Gaya alternatif: Minimalis Kinetik, Karaoke Neon, Sinematik Glow
const activeWordsForLine = (line) => {
  if (!line?.words?.length) return (line?.text || '').split(/\s+/).filter(Boolean).map((w, i, arr) => {
    const [s, e] = line.sing || [line.t, line.t + 2];
    const d = Math.max(0.2, e - s) / Math.max(1, arr.length);
    return {word: w, start: s + i * d, end: s + (i + 1) * d};
  });
  return line.words.map((w) => ({
    word: w.text ?? w.word ?? line.code.slice(w.a, w.b),
    start: w.start,
    end: w.end,
  }));
};

const KineticMinimalStage = () => {
  const P = useProject();
  const {sec, dawn, spec, pulse, bass, dur} = useClock();
  const idx = lineState(P.LINES, sec);
  const cur = idx >= 0 ? P.LINES[idx] : null;
  const prev = idx > 0 ? P.LINES[idx - 1] : null;
  const next = idx + 1 < P.LINES.length ? P.LINES[idx + 1] : null;
  const accent = sky(dawn, P.T.accent[0], P.T.accent[1]);
  const waveCol = sky(dawn, P.T.wave[0], P.T.wave[1]);
  const words = cur ? activeWordsForLine(cur) : [];
  const pct = clamp(sec / Math.max(1, dur));

  return (
    <AbsoluteFill style={{padding: '150px 88px 130px', justifyContent: 'space-between', alignItems: 'center'}}>
      {/* Header minimal */}
      <div style={{width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontFamily: SANS}}>
        <div>
          <div style={{fontSize: 32, fontWeight: 700, color: '#F8FAFC', letterSpacing: -0.5}}>{P.title}</div>
          <div style={{fontSize: 22, color: 'rgba(248,250,252,0.58)', marginTop: 4}}>{Math.round(P.bpm)} BPM</div>
        </div>
        <div style={{fontFamily: MONO, fontSize: 24, color: accent, padding: '8px 18px', borderRadius: 999, border: '1px solid rgba(255,255,255,0.14)', background: 'rgba(10,12,22,0.45)'}}>
          {`${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`}
        </div>
      </div>

      {/* Lirik utama di tengah */}
      <div style={{width: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 36, textAlign: 'center'}}>
        <div style={{fontFamily: SANS, fontSize: 38, fontWeight: 500, color: 'rgba(255,255,255,0.22)', minHeight: 54}}>
          {prev ? prev.text : ''}
        </div>
        <div
          style={{
            fontFamily: SANS,
            fontSize: cur?.climax ? 76 : 66,
            fontWeight: 800,
            lineHeight: 1.24,
            letterSpacing: -1.5,
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'center',
            gap: '12px 18px',
            transform: `scale(${1 + pulse * 0.02 + bass * 0.02})`,
          }}
        >
          {cur ? (
            words.map((w, k) => {
              const p = clamp((sec - w.start) / clamp((w.end - w.start) * 0.45, 0.06, 0.26));
              const active = sec >= w.start && sec <= w.end + 0.15;
              return (
                <span
                  key={`${idx}-${k}`}
                  style={{
                    color: active ? accent : p > 0 ? '#FFFFFF' : 'rgba(255,255,255,0.28)',
                    opacity: 0.35 + p * 0.65,
                    transform: `translateY(${(1 - ease(p)) * 18}px)`,
                    filter: p < 0.7 ? `blur(${(1 - p) * 4}px)` : undefined,
                    textShadow: active ? `0 0 32px ${accent}` : 'none',
                  }}
                >
                  {w.word}
                </span>
              );
            })
          ) : (
            <span style={{color: 'rgba(255,255,255,0.38)', fontSize: 42, fontWeight: 500}}>{P.title}</span>
          )}
        </div>
        <div style={{fontFamily: SANS, fontSize: 36, fontWeight: 500, color: 'rgba(255,255,255,0.2)', minHeight: 54}}>
          {next ? next.text : ''}
        </div>
      </div>

      {/* Waveform tipis + progress bar */}
      <div style={{width: '100%', display: 'flex', flexDirection: 'column', gap: 20, alignItems: 'center'}}>
        <div style={{display: 'flex', alignItems: 'flex-end', justifyContent: 'center', gap: 10, height: 70}}>
          {Array.from({length: 24}).map((_, i) => {
            const v = spec[i] ?? 0.12;
            return (
              <div
                key={i}
                style={{
                  width: 10,
                  height: Math.max(8, v * 68),
                  borderRadius: 99,
                  background: i % 2 === 0 ? accent : waveCol,
                  opacity: 0.45 + v * 0.55,
                }}
              />
            );
          })}
        </div>
        <div style={{width: '100%', height: 6, borderRadius: 99, background: 'rgba(255,255,255,0.12)', overflow: 'hidden'}}>
          <div style={{width: `${pct * 100}%`, height: '100%', background: `linear-gradient(90deg, ${accent}, ${waveCol})`}} />
        </div>
      </div>
    </AbsoluteFill>
  );
};

const NeonKaraokeStage = () => {
  const P = useProject();
  const {sec, dawn, spec, pulse, bass} = useClock();
  const idx = lineState(P.LINES, sec);
  const cur = idx >= 0 ? P.LINES[idx] : null;
  const next = idx + 1 < P.LINES.length ? P.LINES[idx + 1] : null;
  const accent = sky(dawn, P.T.accent[0], P.T.accent[1]);
  const accent2 = sky(dawn, P.T.accent2[0], P.T.accent2[1]);
  const glow = sky(dawn, P.T.waveGlow[0], P.T.waveGlow[1]);
  const words = cur ? activeWordsForLine(cur) : [];

  return (
    <AbsoluteFill style={{padding: '130px 72px 120px', justifyContent: 'space-between', alignItems: 'center'}}>
      {/* Neon perspective floor grid */}
      <div
        style={{
          position: 'absolute',
          left: -160,
          right: -160,
          bottom: -80,
          height: 620,
          backgroundImage: `linear-gradient(${glow}33 2px, transparent 2px), linear-gradient(90deg, ${glow}33 2px, transparent 2px)`,
          backgroundSize: '72px 72px',
          transform: 'perspective(540px) rotateX(62deg)',
          opacity: 0.35 + bass * 0.4,
          pointerEvents: 'none',
        }}
      />

      {/* Top badge */}
      <div
        style={{
          fontFamily: MONO,
          fontSize: 26,
          letterSpacing: 3,
          color: '#FFFFFF',
          padding: '12px 26px',
          borderRadius: 999,
          background: 'rgba(8,10,20,0.6)',
          border: `1.5px solid ${accent}`,
          boxShadow: `0 0 28px ${glow}66`,
          textTransform: 'uppercase',
        }}
      >
        ♪ {P.title}
      </div>

      {/* Karaoke lyrics */}
      <div style={{width: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 40, textAlign: 'center', zIndex: 2}}>
        <div
          style={{
            fontFamily: SANS,
            fontSize: cur?.climax ? 78 : 68,
            fontWeight: 900,
            lineHeight: 1.3,
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'center',
            gap: '14px 16px',
          }}
        >
          {cur ? (
            words.map((w, k) => {
              const sung = sec >= w.start;
              const active = sec >= w.start && sec <= w.end + 0.12;
              return (
                <span
                  key={`${idx}-${k}`}
                  style={{
                    padding: '4px 14px',
                    borderRadius: 16,
                    color: active ? '#0B0B14' : sung ? '#FFFFFF' : 'rgba(255,255,255,0.34)',
                    background: active ? `linear-gradient(135deg, ${accent}, ${accent2})` : 'transparent',
                    boxShadow: active ? `0 0 36px ${glow}` : 'none',
                    transform: active ? `scale(${1.08 + pulse * 0.04})` : 'scale(1)',
                  }}
                >
                  {w.word}
                </span>
              );
            })
          ) : (
            <span style={{color: accent, textShadow: `0 0 30px ${glow}`}}>READY...</span>
          )}
        </div>
        {next ? (
          <div style={{fontFamily: SANS, fontSize: 34, fontWeight: 600, color: 'rgba(255,255,255,0.32)'}}>{next.text}</div>
        ) : null}
      </div>

      {/* Spectrum equalizer */}
      <div style={{display: 'flex', alignItems: 'flex-end', justifyContent: 'center', gap: 12, height: 150, zIndex: 2}}>
        {Array.from({length: 24}).map((_, i) => {
          const v = spec[i] ?? 0.15;
          return (
            <div
              key={i}
              style={{
                width: 22,
                height: Math.max(14, v * 145),
                borderRadius: 8,
                background: `linear-gradient(180deg, ${accent2}, ${accent})`,
                boxShadow: `0 0 18px ${glow}88`,
              }}
            />
          );
        })}
      </div>
    </AbsoluteFill>
  );
};

const CinematicGlowStage = () => {
  const P = useProject();
  const {sec, dawn, bass} = useClock();
  const idx = lineState(P.LINES, sec);
  const cur = idx >= 0 ? P.LINES[idx] : null;
  const accent = sky(dawn, P.T.accent[0], P.T.accent[1]);
  const glow = sky(dawn, P.T.waveGlow[0], P.T.waveGlow[1]);
  const words = cur ? activeWordsForLine(cur) : [];
  const lineAge = cur ? clamp((sec - cur.t) / 0.45) : 0;

  return (
    <AbsoluteFill style={{padding: '150px 96px 190px', justifyContent: 'space-between', alignItems: 'center'}}>
      {/* Ambient center orb */}
      <div
        style={{
          position: 'absolute',
          top: '36%',
          left: '50%',
          width: 720,
          height: 720,
          borderRadius: '50%',
          transform: `translate(-50%, -50%) scale(${0.95 + bass * 0.18})`,
          background: `radial-gradient(circle, ${glow}44 0%, transparent 68%)`,
          filter: 'blur(24px)',
          pointerEvents: 'none',
        }}
      />

      {/* Top aesthetic title */}
      <div style={{textAlign: 'center', fontFamily: SANS}}>
        <div style={{fontSize: 22, letterSpacing: 6, color: accent, textTransform: 'uppercase', opacity: 0.9}}>
          {P.credit ? P.credit.replace(/^\/\/\s*/, '') : 'LYRIC VISUAL'}
        </div>
        <div style={{fontSize: 40, fontWeight: 700, color: '#FFF7EB', marginTop: 10, letterSpacing: 1}}>{P.title}</div>
      </div>

      {/* Subtitle-style lyric block */}
      <div
        style={{
          width: '100%',
          textAlign: 'center',
          marginTop: 260,
          opacity: cur ? ease(lineAge) : 0.4,
          transform: `translateY(${(1 - ease(lineAge)) * 22}px)`,
        }}
      >
        <div
          style={{
            fontFamily: SANS,
            fontSize: cur?.climax ? 64 : 56,
            fontWeight: 600,
            lineHeight: 1.38,
            letterSpacing: 0.5,
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'center',
            gap: '8px 15px',
          }}
        >
          {cur ? (
            words.map((w, k) => {
              const sung = sec >= w.start;
              return (
                <span
                  key={`${idx}-${k}`}
                  style={{
                    color: sung ? '#FFF9F0' : 'rgba(255,249,240,0.35)',
                    textShadow: sung ? `0 2px 28px ${glow}` : 'none',
                  }}
                >
                  {w.word}
                </span>
              );
            })
          ) : (
            <span style={{color: 'rgba(255,249,240,0.45)', fontSize: 38, letterSpacing: 4}}>• • •</span>
          )}
        </div>
      </div>
    </AbsoluteFill>
  );
};

const DEFAULT_TIKTOK_PHASES = [
  {bg: '#050609', text: '#EBFFF3', accent: '#12E87A', accent2: '#7CFFCB', isLight: false},
  {bg: '#060514', text: '#ECF4FF', accent: '#5B4BFF', accent2: '#E04FFF', isLight: false},
  {bg: '#0D0512', text: '#FFF2FA', accent: '#FF2A85', accent2: '#FFB84D', isLight: false},
  {bg: '#F7ECF1', text: '#1C1624', accent: '#FF4791', accent2: '#5B6CFF', isLight: true},
];

const TikTokTransitionsStage = () => {
  const P = useProject();
  const {sec, dur, frame, bass, pulse} = useClock();
  const phases = P.customStyle?.phases?.length === 4 ? P.customStyle.phases : DEFAULT_TIKTOK_PHASES;
  const pct = clamp(sec / Math.max(1, dur));

  // 4 fase transisi sepanjang durasi lagu: 0..0.25, 0.25..0.50, 0.50..0.75, 0.75..1.0
  const phaseIdx = Math.min(3, Math.floor(pct * 4));
  const curP = phases[phaseIdx];
  const prevP = phases[Math.max(0, phaseIdx - 1)];
  const localP = pct * 4 - phaseIdx;
  const tr = clamp((localP - 0.0) / 0.14); // transisi halus di awal tiap fase
  const bg = phaseIdx === 0 ? curP.bg : interpolateColors(tr, [0, 1], [prevP.bg, curP.bg]);
  const textCol = phaseIdx === 0 ? curP.text : interpolateColors(tr, [0, 1], [prevP.text, curP.text]);
  const acc = phaseIdx === 0 ? curP.accent : interpolateColors(tr, [0, 1], [prevP.accent, curP.accent]);
  const acc2 = phaseIdx === 0 ? curP.accent2 : interpolateColors(tr, [0, 1], [prevP.accent2, curP.accent2]);
  const isLight = curP.isLight && (phaseIdx === 0 || tr > 0.45);

  const schedules = useMemo(() => P.LINES.map((ln, i) => typeSchedule(ln, i, P.LINES, P)), [P]);
  const activeIdx = lineState(P.LINES, sec);
  const focusIdx = Math.max(0, activeIdx);

  // Kamera 3D bergeser sudut & zoom di setiap transisi (4 transisi visual)
  const camTargets = [
    {rx: 8, ry: -9, rz: -4, sc: 1.18 + bass * 0.04},
    {rx: 12, ry: -13, rz: -6, sc: 1.04 + bass * 0.03},
    {rx: 10, ry: 11, rz: 4.5, sc: 1.08 + bass * 0.04},
    {rx: 4, ry: -3, rz: -1.5, sc: 0.94 + pulse * 0.02},
  ];
  const c0 = camTargets[Math.max(0, phaseIdx - 1)];
  const c1 = camTargets[phaseIdx];
  const rx = phaseIdx === 0 ? c1.rx : interpolate(ease(tr), [0, 1], [c0.rx, c1.rx]);
  const ry = phaseIdx === 0 ? c1.ry : interpolate(ease(tr), [0, 1], [c0.ry, c1.ry]);
  const rz = phaseIdx === 0 ? c1.rz : interpolate(ease(tr), [0, 1], [c0.rz, c1.rz]);
  const sc = phaseIdx === 0 ? c1.sc : interpolate(ease(tr), [0, 1], [c0.sc, c1.sc]);

  // Flash tipis saat pergantian fase
  const transFlash = phaseIdx > 0 ? Math.max(0, 1 - localP / 0.1) * 0.45 : 0;

  // Scroll agar baris aktif selalu di area tengah layar
  const lineH = 114;
  const scrollY = 780 - focusIdx * lineH;

  // Daftar palet warna-warni untuk fase 4 pastel / highlight
  const syntaxCols = isLight
    ? ['#6D28D9', '#DB2777', '#2563EB', '#D97706', '#059669']
    : [textCol, acc2, '#C4B5FD', '#93C5FD', textCol];

  return (
    <AbsoluteFill style={{background: bg, overflow: 'hidden'}}>
      {/* Ambient glow belakang */}
      <div
        style={{
          position: 'absolute',
          inset: -120,
          background: isLight
            ? `radial-gradient(circle at 30% 25%, ${acc}22, transparent 55%), radial-gradient(circle at 75% 75%, ${acc2}22, transparent 55%)`
            : `radial-gradient(circle at 50% 45%, ${acc}2e 0%, transparent 62%), radial-gradient(circle at 20% 80%, ${acc2}20 0%, transparent 55%)`,
          pointerEvents: 'none',
        }}
      />

      {/* Efek Fase 1: Bintang halus */}
      {phaseIdx === 0 ? (
        <AbsoluteFill style={{pointerEvents: 'none'}}>
          {Array.from({length: 28}).map((_, i) => {
            const x = ((i * 197) % 1040) + 20;
            const y = ((i * 313 + frame * 0.4) % 1880) + 20;
            const op = 0.25 + 0.5 * Math.abs(Math.sin(sec * 2 + i));
            return <div key={i} style={{position: 'absolute', left: x, top: y, width: 4, height: 4, borderRadius: 4, background: acc2, opacity: op}} />;
          })}
        </AbsoluteFill>
      ) : null}

      {/* Efek Fase 2: Garis hujan & tetesan cyber */}
      {phaseIdx === 1 ? (
        <AbsoluteFill style={{pointerEvents: 'none', opacity: 0.42}}>
          {Array.from({length: 26}).map((_, i) => {
            const x = ((i * 143) % 1060) + 10;
            const y = ((i * 251 + frame * 26) % 2100) - 120;
            return (
              <div
                key={i}
                style={{
                  position: 'absolute',
                  left: x,
                  top: y,
                  width: 2,
                  height: 46 + (i % 4) * 18,
                  background: `linear-gradient(180deg, transparent, ${acc2})`,
                  transform: 'rotate(8deg)',
                }}
              />
            );
          })}
        </AbsoluteFill>
      ) : null}

      {/* Efek Fase 3: Bokeh lembut melayang */}
      {phaseIdx === 2 ? (
        <AbsoluteFill style={{pointerEvents: 'none'}}>
          {Array.from({length: 14}).map((_, i) => {
            const x = ((i * 223) % 980) + 40 + Math.sin(sec * 0.9 + i) * 24;
            const y = ((i * 347 - frame * 2.2) % 1920 + 1920) % 1920;
            const sz = 44 + (i % 4) * 26;
            return (
              <div
                key={i}
                style={{
                  position: 'absolute',
                  left: x,
                  top: y,
                  width: sz,
                  height: sz,
                  borderRadius: '50%',
                  background: i % 2 === 0 ? `${acc}38` : `${acc2}33`,
                  border: `1px solid ${i % 2 === 0 ? acc : acc2}55`,
                  filter: 'blur(2px)',
                }}
              />
            );
          })}
        </AbsoluteFill>
      ) : null}

      {/* Efek Fase 4: Konfeti & hati melayang */}
      {phaseIdx === 3 ? (
        <AbsoluteFill style={{pointerEvents: 'none'}}>
          {Array.from({length: 26}).map((_, i) => {
            const x = ((i * 179) % 1020) + 30 + Math.sin(sec * 2 + i) * 18;
            const y = ((i * 271 + frame * (5 + (i % 4))) % 2050) - 80;
            const col = ['#FF4F9A', '#6366F1', '#F59E0B', '#10B981', '#EC4899'][i % 5];
            const heart = i % 4 === 0;
            return heart ? (
              <div key={i} style={{position: 'absolute', left: x, top: y, fontSize: 24 + (i % 3) * 6, color: '#FF4F9A', opacity: 0.72, transform: `rotate(${(i % 2 ? 1 : -1) * 14}deg)`}}>
                ♥
              </div>
            ) : (
              <div
                key={i}
                style={{
                  position: 'absolute',
                  left: x,
                  top: y,
                  width: 14,
                  height: 7,
                  borderRadius: 3,
                  background: col,
                  opacity: 0.75,
                  transform: `rotate(${(frame * 4 + i * 40) % 360}deg)`,
                }}
              />
            );
          })}
        </AbsoluteFill>
      ) : null}

      {/* Panel Lirik Coding 3D */}
      <AbsoluteFill
        style={{
          justifyContent: 'flex-start',
          alignItems: 'center',
          transform: `perspective(1100px) rotateX(${rx}deg) rotateY(${ry}deg) rotateZ(${rz}deg) scale(${sc})`,
        }}
      >
        <div
          style={{
            width: 960,
            transform: `translateY(${scrollY}px)`,
            display: 'flex',
            flexDirection: 'column',
            gap: 18,
            fontFamily: MONO,
          }}
        >
          {P.LINES.map((ln, li) => {
            const sched = schedules[li];
            const nChars = Math.floor(typedCount(sched, sec));
            const started = sec >= ln.t - 0.05;
            if (!started && li > focusIdx + 1) return null;
            const isCur = li === focusIdx;
            const lineOpacity = isCur ? 1 : li < focusIdx ? (phaseIdx === 3 ? 0.85 : 0.48) : 0.16;
            const shown = started ? ln.code.slice(0, nChars) : '';
            const toks = tokenize(shown);
            const words = ln.words || [];
            const boxCol = li % 2 === 0 ? acc : acc2;
            const activeW = words.find((w) => sec >= w.start && sec <= w.end + 0.12);

            // Pecah token syntax sambil menandai kata lirik yang di-highlight / wavy
            let charOffset = 0;
            const pieces = toks.map((tk) => {
              const sPos = charOffset;
              const ePos = charOffset + tk.t.length;
              charOffset = ePos;
              const hitIdx = words.findIndex((w) => sPos < w.b && ePos > w.a);
              const hitW = hitIdx >= 0 ? words[hitIdx] : null;
              const isSung = hitW ? sec >= hitW.start : false;
              const isWordActive = hitW && activeW === hitW;
              const isHighlight = hitW && isSung && (hitIdx === words.length - 1 || (hitW.text?.length >= 6 && hitIdx % 2 === 1));
              const isWavy = hitW && isSung && !isHighlight && (phaseIdx === 1 || phaseIdx === 3) && hitIdx === Math.max(0, words.length - 2);
              const color =
                tk.color === COLORS.violet
                  ? isLight
                    ? '#7C3AED'
                    : acc2
                  : tk.color === COLORS.gold
                    ? isLight
                      ? '#D97706'
                      : acc
                    : tk.color === COLORS.text
                      ? textCol
                      : isLight
                        ? '#64748B'
                        : tk.color;
              return {...tk, color, isHighlight, isWavy, isWordActive};
            });

            return (
              <div
                key={li}
                style={{
                  minHeight: 96,
                  display: 'flex',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  fontSize: 42,
                  fontWeight: 700,
                  lineHeight: 1.35,
                  opacity: lineOpacity,
                  padding: '8px 18px',
                  borderRadius: 14,
                  background: isCur ? (isLight ? 'rgba(255,71,145,0.08)' : 'rgba(255,255,255,0.04)') : 'transparent',
                  border: isCur ? `1px solid ${isLight ? 'rgba(255,71,145,0.25)' : `${acc}38`}` : '1px solid transparent',
                }}
              >
                {pieces.map((pc, pi) => (
                  <span
                    key={pi}
                    style={{
                      position: 'relative',
                      display: 'inline-block',
                      whiteSpace: 'pre',
                      padding: pc.isHighlight ? '1px 10px' : 0,
                      margin: pc.isHighlight ? '0 3px' : 0,
                      borderRadius: 9,
                      color: pc.isHighlight ? (isLight ? '#181420' : '#FFFFFF') : pc.color,
                      background: pc.isHighlight ? (isLight ? `${boxCol}66` : boxCol) : 'transparent',
                      border: pc.isHighlight ? `2px solid ${boxCol}` : 'none',
                      boxShadow: pc.isHighlight && !isLight ? `0 0 26px ${boxCol}aa` : 'none',
                      textShadow: !isLight && (pc.isWordActive || isCur) ? `0 0 18px ${acc}88` : 'none',
                      fontStyle: pc.italic ? 'italic' : 'normal',
                    }}
                  >
                    {pc.t}
                    {pc.isWavy ? (
                      <svg width="100%" height="10" viewBox="0 0 120 10" preserveAspectRatio="none" style={{position: 'absolute', left: 0, bottom: -5}}>
                        <path d="M0 5 Q 10 0, 20 5 T 40 5 T 60 5 T 80 5 T 100 5 T 120 5" fill="none" stroke={acc2} strokeWidth="3" />
                      </svg>
                    ) : null}
                  </span>
                ))}
                {isCur ? (
                  <span
                    style={{
                      display: 'inline-block',
                      width: 4,
                      height: 46,
                      marginLeft: 4,
                      background: isLight ? '#1C1624' : '#FFFFFF',
                      boxShadow: isLight ? 'none' : `0 0 16px ${acc}`,
                      opacity: Math.sin(sec * 10) > -0.2 ? 1 : 0.25,
                    }}
                  />
                ) : null}
              </div>
            );
          })}
        </div>
      </AbsoluteFill>

      {/* Indikator transisi fase & judul */}
      <div
        style={{
          position: 'absolute',
          top: 64,
          left: 64,
          right: 64,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          fontFamily: MONO,
          fontSize: 22,
          color: isLight ? 'rgba(28,22,36,0.7)' : 'rgba(255,255,255,0.68)',
        }}
      >
        <span>{`// ${P.title}`}</span>
        <span style={{padding: '6px 14px', borderRadius: 999, border: `1px solid ${acc}66`, background: isLight ? 'rgba(255,255,255,0.65)' : 'rgba(0,0,0,0.45)', color: isLight ? '#1C1624' : acc2}}>
          {`FASE ${phaseIdx + 1}/4`}
        </span>
      </div>

      {/* Flash transisi antar fase */}
      {transFlash > 0.01 ? <AbsoluteFill style={{background: isLight ? '#FFFFFF' : acc, opacity: transFlash, pointerEvents: 'none'}} /> : null}
    </AbsoluteFill>
  );
};

const IdeCinemaStage = () => {
  const P = useProject();
  const {sec, dur, frame, bass, high, pulse, spec} = useClock();
  const ide = P.customStyle?.ide || {};
  const ultraDark = !!ide.ultraDark;
  const bg = ide.bg || '#111418';
  const bg2 = ide.bg2 || '#1B1E23';
  const acc = ide.accent || P.T.accent?.[1] || '#E5C07B';
  const acc2 = ide.accent2 || P.T.accent?.[0] || '#98A8F8';
  const txt = ide.text || '#F5EFE6';

  const schedules = useMemo(() => P.LINES.map((ln, i) => typeSchedule(ln, i, P.LINES, P)), [P]);
  const activeIdx = lineState(P.LINES, sec);
  const focusIdx = Math.max(0, activeIdx);
  const curLine = P.LINES[focusIdx];
  const curSched = schedules[focusIdx];
  const curChars = curSched ? typedCount(curSched, sec) : 0;
  const curWords = curLine ? activeWordsForLine(curLine) : [];
  const activeWordObj = curWords.find((w) => sec >= w.start && sec <= w.end + 0.15) || curWords[Math.max(0, curWords.findIndex((w) => sec < w.start))];
  const nextWord1 = curWords[Math.min(curWords.length - 1, Math.max(0, curWords.indexOf(activeWordObj) + 1))];
  const nextLineWord = P.LINES[focusIdx + 1]?.text?.split(/\s+/)[0] || 'melody';

  // Panjang baris yang sudah diketik untuk pan kamera horizontal agar kursor tetap di tengah
  const typingX = Math.max(0, curChars - (ultraDark ? 8 : 10)) * (ultraDark ? 20 : 16);
  const panX = -clamp(typingX, 0, ultraDark ? 340 : 260) + Math.sin(sec * 0.45) * 12;
  const lineH = ultraDark ? 106 : 98;
  const preludeCount = 5;
  const targetY = (ultraDark ? 680 : 580) - (preludeCount + focusIdx) * lineH;
  const pct = clamp(sec / Math.max(1, dur));
  const compBlocks = Math.round(pct * 16);

  return (
    <AbsoluteFill style={{background: ultraDark ? bg : `radial-gradient(ellipse at 50% 35%, ${bg2} 0%, ${bg} 78%, #07080A 100%)`, overflow: 'hidden'}}>
      {/* Cahaya ambient hangat di atas */}
      <div
        style={{
          position: 'absolute',
          top: -160,
          left: '15%',
          width: 760,
          height: 520,
          borderRadius: '50%',
          background: `radial-gradient(circle, ${acc}26 0%, transparent 68%)`,
          filter: 'blur(36px)',
          pointerEvents: 'none',
        }}
      />

      {/* Partikel salju / debu hangat jatuh lembut */}
      {!ultraDark ? (
        <AbsoluteFill style={{pointerEvents: 'none'}}>
          {Array.from({length: 34}).map((_, i) => {
            const x = ((i * 173) % 1040) + 20 + Math.sin(sec * 1.1 + i) * 16;
            const y = ((i * 281 + frame * (1.8 + (i % 3) * 0.7)) % 1980) - 30;
            const sz = 4 + (i % 4) * 2.2;
            return (
              <div
                key={i}
                style={{
                  position: 'absolute',
                  left: x,
                  top: y,
                  width: sz,
                  height: sz,
                  borderRadius: '50%',
                  background: i % 5 === 0 ? acc : '#FFF6E8',
                  opacity: 0.16 + (i % 4) * 0.08,
                  filter: sz > 7 ? 'blur(1.5px)' : undefined,
                }}
              />
            );
          })}
        </AbsoluteFill>
      ) : null}

      {/* Jendela Editor IDE 3D Miring */}
      <div
        style={{
          position: 'absolute',
          left: ultraDark ? -20 : 44,
          right: ultraDark ? -260 : -220,
          top: ultraDark ? 120 : 90,
          bottom: ultraDark ? 120 : 430,
          borderRadius: 18,
          background: ultraDark ? 'rgba(5,6,9,0.98)' : 'linear-gradient(165deg, rgba(24,27,33,0.92), rgba(14,16,21,0.96))',
          border: ultraDark ? 'none' : `1px solid ${acc}33`,
          boxShadow: ultraDark ? 'none' : `0 40px 120px rgba(0,0,0,0.75), 0 0 60px ${acc}14`,
          transform: ultraDark
            ? `perspective(1100px) rotateX(8deg) rotateY(-10deg) rotateZ(-4.5deg) scale(${1.18 + bass * 0.025})`
            : `perspective(1200px) rotateX(6deg) rotateY(-8deg) rotateZ(-3.2deg) scale(${1.02 + bass * 0.015})`,
          transformOrigin: '45% 45%',
          overflow: 'hidden',
        }}
      >
        {/* Tab & Breadcrumb VS Code */}
        <div
          style={{
            height: 58,
            padding: '0 26px',
            display: 'flex',
            alignItems: 'center',
            gap: 14,
            background: ultraDark ? 'rgba(6,7,10,0.9)' : 'rgba(12,14,18,0.85)',
            borderBottom: '1px solid rgba(255,255,255,0.06)',
            fontFamily: SANS,
            fontSize: 22,
          }}
        >
          <span style={{padding: '3px 8px', borderRadius: 5, background: '#3178C6', color: '#fff', fontSize: 15, fontWeight: 700}}>TS</span>
          <span style={{color: txt, fontWeight: 600}}>{P.fileName}</span>
          <span style={{width: 8, height: 8, borderRadius: 8, background: acc}} />
          <span style={{marginLeft: 18, color: ultraDark ? '#FF4F79' : 'rgba(255,255,255,0.36)', fontSize: 19}}>{`>  fn  `}</span>
          <span style={{color: ultraDark ? '#F6C177' : 'rgba(255,255,255,0.5)', fontSize: 19}}>{camel(P.title)}</span>
        </div>

        {/* Area Kode + Pan Kamera */}
        <div
          style={{
            position: 'relative',
            padding: '36px 40px',
            transform: `translate(${panX}px, ${targetY}px)`,
            fontFamily: MONO,
          }}
        >
          {/* Prelude kode */}
          {[
            {n: 1, text: P.credit || '// lyric studio', color: 'rgba(255,255,255,0.26)', dim: true},
            {n: 2, text: `▷ Run | Debug | ${P.LINES.length} lines`, color: 'rgba(255,255,255,0.22)', small: true},
            {n: 3, text: `export async function ${camel(P.title)}() {`, color: acc2, dim: true},
            {n: 4, text: `  const mood = new Vibe(${Math.round(P.bpm)});`, color: acc, dim: true},
            {n: 5, text: `  await audio.sync();`, color: '#A5B4FC', dim: true},
          ].map((pr) => (
            <div key={pr.n} style={{height: pr.small ? 44 : lineH, display: 'flex', alignItems: 'center', gap: 28, opacity: pr.dim ? 0.52 : 0.75, filter: ultraDark && focusIdx > 1 ? 'blur(2.5px)' : undefined}}>
              <span style={{width: 42, textAlign: 'right', fontSize: 24, color: 'rgba(255,255,255,0.25)'}}>{pr.n}</span>
              <span style={{fontSize: pr.small ? 22 : 38, color: pr.color, whiteSpace: 'nowrap'}}>{pr.text}</span>
            </div>
          ))}

          {/* Baris Lirik sebagai Kode */}
          {P.LINES.map((ln, li) => {
            const sched = schedules[li];
            const nChars = Math.floor(typedCount(sched, sec));
            const isCur = li === focusIdx;
            const started = sec >= ln.t - 0.05;
            const shown = started ? ln.code.slice(0, nChars) : '';
            const tokens = tokenize(shown);
            const past = li < focusIdx;
            const dist = Math.abs(li - focusIdx);
            const dofBlur = ultraDark && !isCur ? Math.min(4.5, dist * 1.4) : 0;
            const isFatal = !!ln.big;

            return (
              <div
                key={li}
                style={{
                  position: 'relative',
                  height: lineH,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 28,
                  padding: '0 14px',
                  marginLeft: -14,
                  borderRadius: 10,
                  background: isCur ? (isFatal ? 'rgba(255,50,90,0.08)' : 'rgba(255,255,255,0.045)') : 'transparent',
                  borderTop: isCur ? `1px solid ${isFatal ? '#FF386444' : `${acc}33`}` : '1px solid transparent',
                  borderBottom: isCur ? `1px solid ${isFatal ? '#FF386433' : `${acc}22`}` : '1px solid transparent',
                  opacity: isCur ? 1 : past ? 0.56 : 0.16,
                  filter: dofBlur > 0.3 ? `blur(${dofBlur}px)` : undefined,
                }}
              >
                {/* Nomor baris + indikator git gutter hijau */}
                <span
                  style={{
                    width: 44,
                    textAlign: 'right',
                    fontSize: 26,
                    color: isCur ? (isFatal ? '#FF4F79' : acc) : 'rgba(255,255,255,0.28)',
                    borderLeft: isCur || past ? `3.5px solid ${isFatal ? '#FF3864' : '#22C55E'}` : '3.5px solid transparent',
                    paddingLeft: 8,
                  }}
                >
                  {String(preludeCount + li + 1).padStart(2, '0')}
                </span>

                {/* Teks kode + kursor + refleksi */}
                <div style={{position: 'relative', display: 'inline-flex', alignItems: 'center', whiteSpace: 'nowrap', fontSize: ultraDark ? 50 : 44, fontWeight: 700}}>
                  {tokens.map((tk, ti) => (
                    <span
                      key={ti}
                      style={{
                        color:
                          isFatal && ti > 1
                            ? '#FF3E78'
                            : tk.color === COLORS.gold
                              ? acc
                              : tk.color === COLORS.violet
                                ? acc2
                                : tk.color === COLORS.text
                                  ? txt
                                  : tk.color,
                        textShadow: isCur ? `0 0 26px ${isFatal ? '#FF3864aa' : `${acc}66`}` : 'none',
                      }}
                    >
                      {tk.t}
                    </span>
                  ))}
                  {isCur ? (
                    <span
                      style={{
                        display: 'inline-block',
                        width: 4.5,
                        height: 52,
                        marginLeft: 4,
                        background: '#FFF9ED',
                        boxShadow: `0 0 20px ${isFatal ? '#FF3864' : acc}`,
                        opacity: Math.sin(sec * 10) > -0.2 ? 1 : 0.25,
                      }}
                    />
                  ) : null}

                  {/* Garis merah error squiggle untuk baris klimaks */}
                  {isFatal && shown.length > 6 ? (
                    <svg width="100%" height="10" viewBox="0 0 240 10" preserveAspectRatio="none" style={{position: 'absolute', left: 0, bottom: -4, opacity: 0.9}}>
                      <path d="M0 5 Q 6 0, 12 5 T 24 5 T 36 5 T 48 5 T 60 5 T 72 5 T 84 5 T 96 5 T 108 5 T 120 5 T 132 5 T 144 5 T 156 5 T 168 5 T 180 5 T 192 5 T 204 5 T 216 5 T 228 5 T 240 5" fill="none" stroke="#FF2E63" strokeWidth="2.5" />
                    </svg>
                  ) : null}

                  {/* Refleksi cermin lembut di bawah baris aktif */}
                  {isCur && shown.length > 0 ? (
                    <div
                      style={{
                        position: 'absolute',
                        left: 0,
                        top: 52,
                        transform: 'scaleY(-0.72)',
                        opacity: ultraDark ? 0.26 : 0.18,
                        filter: 'blur(2.2px)',
                        color: isFatal ? '#FF3E78' : acc,
                        pointerEvents: 'none',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {shown}
                    </div>
                  ) : null}

                  {/* Popup Autocomplete IDE di bawah kursor */}
                  {!ultraDark && isCur && activeWordObj && nChars > 4 && nChars < ln.code.length - 1 ? (
                    <div
                      style={{
                        position: 'absolute',
                        left: Math.max(80, shown.length * 16),
                        top: 66,
                        width: 380,
                        borderRadius: 10,
                        background: 'rgba(22,24,30,0.96)',
                        border: `1px solid ${acc}44`,
                        boxShadow: '0 18px 44px rgba(0,0,0,0.65)',
                        padding: '8px 0',
                        fontFamily: SANS,
                        fontSize: 22,
                        zIndex: 5,
                      }}
                    >
                      {[
                        {ic: 'ƒ', label: activeWordObj.word, kind: 'lyric', on: true},
                        {ic: '◇', label: nextWord1?.word || nextLineWord, kind: 'const', on: false},
                        {ic: '◇', label: `${Math.round(P.bpm)}bpm`, kind: 'sync', on: false},
                      ].map((item, k) => (
                        <div
                          key={k}
                          style={{
                            padding: '7px 14px',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 10,
                            background: item.on ? `${acc}26` : 'transparent',
                            color: item.on ? '#FFF7E8' : 'rgba(255,255,255,0.62)',
                          }}
                        >
                          <span style={{color: item.on ? acc : acc2, fontFamily: MONO, fontSize: 19}}>{item.ic}</span>
                          <span style={{flex: 1, overflow: 'hidden', textOverflow: 'ellipsis'}}>{item.label}</span>
                          <span style={{fontSize: 16, opacity: 0.5, fontFamily: MONO}}>{item.kind}</span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>

                {/* Hint kanan baris aktif */}
                {isCur ? (
                  <span style={{marginLeft: 28, fontSize: 20, color: isFatal ? '#FF4F79' : 'rgba(255,255,255,0.2)', whiteSpace: 'nowrap'}}>
                    {isFatal ? 'fatal: uncaught emotion' : '• Uncommitted changes'}
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>

        {/* Ikon not musik bersinar di dekat baris aktif */}
        {!ultraDark ? (
          <div
            style={{
              position: 'absolute',
              left: '26%',
              top: '44%',
              fontSize: 44,
              color: acc,
              textShadow: `0 0 28px ${acc}`,
              opacity: 0.55 + pulse * 0.45,
              transform: `translateY(${Math.sin(sec * 2.5) * 10}px) scale(${0.95 + pulse * 0.12})`,
              pointerEvents: 'none',
            }}
          >
            ♪
          </div>
        ) : null}
      </div>

      {/* Untaian Lampu Hangat di Atas */}
      {!ultraDark ? (
        <div style={{position: 'absolute', top: 64, left: 48, right: 48, display: 'flex', justifyContent: 'space-between', alignItems: 'center', pointerEvents: 'none'}}>
          {Array.from({length: 22}).map((_, i) => {
            const dip = Math.sin((i / 21) * Math.PI) * 14;
            const glowOn = 0.5 + 0.5 * Math.sin(sec * 3 + i * 0.8 + high * 2);
            return (
              <div
                key={i}
                style={{
                  width: 9,
                  height: 9,
                  borderRadius: 9,
                  transform: `translateY(${dip}px)`,
                  background: i % 2 === 0 ? acc : '#FFF2D6',
                  boxShadow: `0 0 ${10 + glowOn * 14}px ${acc}`,
                  opacity: 0.45 + glowOn * 0.5,
                }}
              />
            );
          })}
        </div>
      ) : null}

      {/* Bingkai Garis Tipis Vintage + Berlian Atas/Bawah */}
      {!ultraDark ? (
        <div style={{position: 'absolute', inset: 28, border: `1px solid ${acc}44`, borderRadius: 6, pointerEvents: 'none'}}>
          <div style={{position: 'absolute', top: -7, left: '50%', transform: 'translateX(-50%) rotate(45deg)', width: 12, height: 12, background: bg, border: `1.5px solid ${acc}`}} />
          <div style={{position: 'absolute', bottom: -7, left: '50%', transform: 'translateX(-50%) rotate(45deg)', width: 12, height: 12, background: bg, border: `1.5px solid ${acc}`}} />
        </div>
      ) : null}

      {/* Terminal Bawah bergaya VS Code */}
      {!ultraDark ? (
        <div
          style={{
            position: 'absolute',
            left: 88,
            right: 88,
            bottom: 92,
            borderRadius: 14,
            background: 'rgba(13,15,19,0.94)',
            border: '1px solid rgba(255,255,255,0.1)',
            boxShadow: '0 24px 60px rgba(0,0,0,0.7)',
            padding: '18px 26px 22px',
            fontFamily: MONO,
          }}
        >
          <div style={{display: 'flex', alignItems: 'center', gap: 22, fontSize: 17, color: 'rgba(255,255,255,0.42)', borderBottom: '1px solid rgba(255,255,255,0.08)', paddingBottom: 10, marginBottom: 14}}>
            <span style={{color: txt, borderBottom: `2px solid ${acc}`, paddingBottom: 8, marginBottom: -11}}>TERMINAL</span>
            <span>OUTPUT</span>
            <span>PROBLEMS 0</span>
            <span>PORTS</span>
            <div style={{flex: 1}} />
            <span style={{color: acc, fontSize: 16}}>♪ playing</span>
            <div style={{display: 'flex', alignItems: 'flex-end', gap: 3, height: 20}}>
              {Array.from({length: 14}).map((_, i) => {
                const v = spec[i] ?? 0.15;
                return <div key={i} style={{width: 4, height: Math.max(3, v * 20), borderRadius: 2, background: acc}} />;
              })}
            </div>
          </div>
          <div style={{fontSize: 20, lineHeight: 1.65, color: 'rgba(255,255,255,0.78)'}}>
            <div>
              <span style={{color: acc}}>~/{P.id}</span> <span style={{color: 'rgba(255,255,255,0.45)'}}>$</span> npm run dev
            </div>
            <div style={{color: acc, fontSize: 18}}>▲ dev server ready in 412 ms</div>
            <div style={{color: 'rgba(255,255,255,0.55)', fontSize: 18}}>
              → Local: <span style={{color: txt}}>http://localhost:3000/</span>
            </div>
            <div style={{color: acc2, fontSize: 18}}>
              [hmr] update {P.fileName}:{preludeCount + focusIdx + 1} ✓ 27ms
            </div>
            <div style={{display: 'flex', alignItems: 'center', gap: 10, color: 'rgba(255,255,255,0.5)', fontSize: 18, marginTop: 4}}>
              <span>compiling</span>
              <div style={{display: 'flex', gap: 4}}>
                {Array.from({length: 16}).map((_, i) => (
                  <span key={i} style={{width: 11, height: 14, borderRadius: 2, background: i < compBlocks ? acc : 'rgba(255,255,255,0.1)'}} />
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : null}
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
  const isStandaloneStage = P.style === 'tiktok-4phase' || P.style === 'ide-cinema';
  const stage =
    P.style === 'kinetic-minimal' ? (
      <KineticMinimalStage />
    ) : P.style === 'neon-karaoke' ? (
      <NeonKaraokeStage />
    ) : P.style === 'cinematic-glow' ? (
      <CinematicGlowStage />
    ) : (
      <>
        <Panel />
        <GlyphBurst />
        <Hud />
      </>
    );
  return (
    <AbsoluteFill style={{background: '#000'}}>
      {P.audioUrl ? (
        <Audio
          src={P.audioUrl}
          volume={(f) => interpolate(f / fps, [0, 0.3, dur - 0.8, dur], [0, 1, 1, 0], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'})}
        />
      ) : null}
      {isStandaloneStage ? (
        P.style === 'ide-cinema' ? (
          <IdeCinemaStage />
        ) : (
          <TikTokTransitionsStage />
        )
      ) : (
        <>
          <AbsoluteFill style={{filter: dreamBlur > 0.1 ? `blur(${dreamBlur}px)` : undefined}}>
            <Sky />
            <Starfield />
            <Shockwaves />
            {stage}
          </AbsoluteFill>
          <Flash />
          <TitleCard />
          <Eyelids />
          <CinemaOverlay />
        </>
      )}
    </AbsoluteFill>
  );
};
