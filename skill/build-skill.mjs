// Bangun ulang folder template skill dari kode studio terbaru, lalu buat lyric-video-studio.zip
//   node skill/build-skill.mjs
// Template TIDAK membawa lagu, lirik, atau proyek apa pun — hanya mesin + studio.
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKILL = path.join(ROOT, 'skill', 'lyric-video-studio');
const T = path.join(SKILL, 'template');
const ZIP = path.join(ROOT, 'skill', 'lyric-video-studio.zip');

fs.rmSync(T, {recursive: true, force: true});
const copy = (rel, dest = rel) => {
  const s = path.join(ROOT, rel);
  const d = path.join(T, dest);
  fs.mkdirSync(path.dirname(d), {recursive: true});
  fs.cpSync(s, d, {recursive: true});
};
['vite.config.js', 'src/index.jsx', 'src/engine', 'editor', 'studio', '.claude/launch.json'].forEach((f) => copy(f));
fs.rmSync(path.join(T, 'studio', '__pycache__'), {recursive: true, force: true});

// Root tanpa contoh HelloWorld
const root = fs
  .readFileSync(path.join(ROOT, 'src/Root.jsx'), 'utf8')
  .replace(/import \{HelloWorld\} from '\.\/HelloWorld';\n/, '')
  .replace(/\s*<Folder name="Contoh">[\s\S]*?<\/Folder>/, '');
fs.writeFileSync(path.join(T, 'src/Root.jsx'), root);
fs.writeFileSync(path.join(T, 'src/projects.json'), '[]\n');
fs.mkdirSync(path.join(T, 'public/projects'), {recursive: true});
fs.writeFileSync(path.join(T, 'public/projects/.gitkeep'), '');

// package.json bersih
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const clean = {
  name: 'lyric-video-studio',
  version: '1.0.0',
  private: true,
  description: 'Studio video lirik vertikal (Remotion) dengan timing per kata',
  scripts: {
    studio: 'vite --config vite.config.js',
    remotion: 'remotion studio src/index.jsx',
    lyric: 'node studio/cli.mjs',
  },
  dependencies: pkg.dependencies,
  devDependencies: pkg.devDependencies,
};
for (const k of Object.keys(clean.devDependencies)) if (!clean.devDependencies[k]) delete clean.devDependencies[k];
fs.writeFileSync(path.join(T, 'package.json'), JSON.stringify(clean, null, 2) + '\n');
fs.writeFileSync(path.join(T, '.gitignore'), fs.readFileSync(path.join(ROOT, '.gitignore')));
fs.writeFileSync(
  path.join(T, 'README.md'),
  `# Lyric Video Studio

\`\`\`
npm install
python -m pip install -r studio/requirements.txt
npm run studio          # http://localhost:5180  (galeri + editor)
npm run remotion        # Remotion Studio resmi
node studio/cli.mjs     # CLI: new / analyze / timing / still / render / list
\`\`\`
`,
);

// pastikan tidak ada lirik/audio ikut
const bad = [];
const walk = (d) =>
  fs.readdirSync(d, {withFileTypes: true}).forEach((e) => {
    const p = path.join(d, e.name);
    if (e.isDirectory()) return walk(p);
    if (/\.(mp3|wav|m4a|flac|ogg)$/i.test(e.name) || /lyrics?\.txt$/i.test(e.name) || e.name === 'project.json') bad.push(p);
  });
walk(T);
if (bad.length) throw new Error('File terlarang di template: ' + bad.join(', '));

// zip (via Python zipfile agar path pakai "/" — aman untuk Linux/claude.ai)
const py = process.env.LYRIC_PYTHON || (process.platform === 'win32' ? 'py' : 'python3');
const pyArgs = process.platform === 'win32' && !process.env.LYRIC_PYTHON ? ['-3'] : [];
fs.rmSync(ZIP, {force: true});
execFileSync(
  py,
  [
    ...pyArgs,
    '-c',
    `import os, sys, zipfile
src, out = sys.argv[1], sys.argv[2]
base = os.path.dirname(src)
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    for r, ds, fs in os.walk(src):
        ds[:] = [d for d in ds if d not in ('node_modules', '__pycache__')]
        for f in fs:
            p = os.path.join(r, f)
            z.write(p, os.path.relpath(p, base).replace(os.sep, '/'))
print(len(z.namelist()) if False else 'ok')`,
    SKILL,
    ZIP,
  ],
  {stdio: 'inherit'},
);
console.log(`✓ ${path.relative(ROOT, ZIP)}  (${(fs.statSync(ZIP).size / 1024).toFixed(0)} KB)`);
