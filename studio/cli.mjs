#!/usr/bin/env node
// Lyric Video Studio — CLI (dipakai Claude / terminal tanpa membuka studio)
//
//   node studio/cli.mjs env
//   node studio/cli.mjs list
//   node studio/cli.mjs new --title "Judul" --artist "Penyanyi" --audio "C:/lagu.mp3" --start 2:33 --end 3:21 --lyrics lirik.txt [--theme dawn] [--credit "// by @aku"] [--lang en]
//   node studio/cli.mjs fetch <link YouTube/TikTok/…>        (unduh audio → MP3; --audio juga boleh berupa link)
//   node studio/cli.mjs analyze <id> [--model small|base|medium] [--steps all|timing]
//   node studio/cli.mjs set <id> --theme neon --title "…" --lyrics lirik-baru.txt --start 1:00 --end 1:45
//   node studio/cli.mjs timing <id>            (ringkasan timing per baris, tanpa teks lirik)
//   node studio/cli.mjs still <id> <frame>     (PNG ke out/stills)
//   node studio/cli.mjs render <id> [--name file] [--crf 18] [--scale 1]
//   node studio/cli.mjs delete <id>            (pindah ke .studio/trash)
import fs from 'node:fs';
import * as core from './core.mjs';

const [, , cmd, ...rest] = process.argv;
const pos = [];
const opt = {};
for (let i = 0; i < rest.length; i++) {
  if (rest[i].startsWith('--')) {
    const k = rest[i].slice(2);
    const v = rest[i + 1] && !rest[i + 1].startsWith('--') ? rest[++i] : true;
    opt[k] = v;
  } else pos.push(rest[i]);
}
const out = (o) => console.log(typeof o === 'string' ? o : JSON.stringify(o, null, 2));
const bar = (pct, w = 28) => '█'.repeat(Math.round((pct / 100) * w)).padEnd(w, '░');
const readLyrics = (v) => (fs.existsSync(v) ? fs.readFileSync(v, 'utf8') : String(v).replace(/\\n/g, '\n'));

// --audio boleh berupa file atau link (YouTube, TikTok, SoundCloud, …) → diunduh jadi MP3 dulu
const isUrl = (v) => /^https?:\/\//i.test(String(v || ''));
const download = async (url) => {
  let last = -1;
  const {done} = core.startFetch(url, (j) => {
    if (j.state === 'running' && j.pct !== last) {
      last = j.pct;
      process.stderr.write(`\r${bar(j.pct)} ${String(j.pct).padStart(3)}%  ${j.msg.padEnd(40).slice(0, 40)}`);
    }
  });
  const j = await done;
  process.stderr.write('\n');
  if (j.state !== 'done') throw new Error(j.error || 'Gagal mengunduh');
  return j.result;
};
const resolveAudio = async (a) => (isUrl(a) ? (await download(a)).file : a);

const run = async () => {
  switch (cmd) {
    case 'env':
      return out(core.checkEnv());
    case 'list':
      return out(
        core.listProjects().map((p) => ({
          id: p.id,
          title: p.title,
          cut: `${core.fmtTime(p.start)} → ${core.fmtTime(p.end)}`,
          lines: p.lines,
          words: p.words,
          theme: p.theme,
          ready: p.hasClip && p.timingOk,
          output: p.output?.file || null,
        })),
      );
    case 'fetch': {
      const r = await download(pos[0]);
      return out({file: r.file, title: r.title, artist: r.artist, duration: r.duration, source: r.source});
    }
    case 'new': {
      if (!opt.audio || (!isUrl(opt.audio) && !fs.existsSync(opt.audio))) throw new Error('--audio <file lagu atau link> wajib dan harus ada');
      if (!opt.lyrics) throw new Error('--lyrics <file.txt> wajib (satu baris lirik per baris; awali "!" untuk baris klimaks)');
      const audioFile = await resolveAudio(opt.audio);
      const p = core.createProject({
        title: opt.title,
        artist: opt.artist,
        start: opt.start,
        end: opt.end,
        theme: opt.theme,
        credit: opt.credit,
        language: opt.lang,
        lyricsText: readLyrics(opt.lyrics),
      });
      core.setSource(p.id, {fromPath: audioFile});
      out({created: p.id, lines: p.lines, words: p.words, next: `node studio/cli.mjs analyze ${p.id}`});
      return;
    }
    case 'set': {
      const patch = {};
      for (const k of ['title', 'artist', 'credit', 'theme', 'start', 'end']) if (opt[k]) patch[k] = opt[k];
      if (opt.lang) patch.language = opt.lang;
      if (opt.lyrics) patch.lyricsText = readLyrics(opt.lyrics);
      const r = core.updateProject(pos[0], patch);
      if (opt.audio) core.setSource(pos[0], {fromPath: await resolveAudio(opt.audio)});
      return out({ok: true, id: r.id, needsAnalysis: opt.audio ? 'all' : r.needsAnalysis});
    }
    case 'analyze': {
      const id = pos[0];
      let last = -1;
      const job = await core.startAnalysis(id, {model: opt.model || 'small', steps: opt.steps || 'all', separate: !opt['no-separate']}, (j) => {
        if (j.pct !== last) {
          last = j.pct;
          process.stdout.write(`\r${bar(j.pct)} ${String(j.pct).padStart(3)}%  ${j.msg.padEnd(60).slice(0, 60)}`);
        }
      });
      process.stdout.write('\n');
      if (job.state !== 'done') throw new Error(job.error || 'Analisis gagal');
      const p = core.getProject(id);
      core.writeIndex();
      return out({ok: true, id, bpm: p.bpm, matchedWords: p.analysis?.matchedWords, totalWords: p.analysis?.totalWords, seconds: p.analysis?.seconds});
    }
    case 'timing': {
      const t = core.getTiming(pos[0]);
      t.forEach((l, i) =>
        console.log(
          `${String(i + 1).padStart(2)}  ${l[0][0].toFixed(2).padStart(6)} → ${l.at(-1)[1].toFixed(2).padStart(6)}  | kata: ${l.length} | durasi: ${l.map(([a, b]) => (b - a).toFixed(2)).join(' ')}`,
        ),
      );
      return;
    }
    case 'still':
      core.writeIndex();
      return out(await core.renderStill(pos[0], +pos[1] || 0));
    case 'render': {
      core.writeIndex();
      const r = await new Promise((resolve) => {
        let last = -1;
        core.queueRender(pos[0], {name: opt.name, crf: opt.crf, scale: opt.scale}, (job) => {
          const pct = Math.round((job.frame / (job.total || 1)) * 100);
          if (pct !== last && job.state === 'rendering') {
            last = pct;
            process.stdout.write(`\r${bar(pct)} ${String(pct).padStart(3)}%  frame ${job.frame}/${job.total}`);
          }
          if (['done', 'error', 'cancelled'].includes(job.state)) resolve(job);
        });
      });
      process.stdout.write('\n');
      if (r.state !== 'done') throw new Error(r.error || 'Render gagal');
      return out({ok: true, file: r.file, seconds: Math.round((r.finishedAt - r.startedAt) / 1000)});
    }
    case 'delete':
      return out(core.trashProject(pos[0]));
    case 'index':
      return out(core.writeIndex());
    default:
      console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 13).join('\n').replace(/^\/\/ ?/gm, ''));
  }
};

run().catch((e) => {
  console.error(`✗ ${e.message}`);
  process.exit(1);
});
