# Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `Python dengan numpy & scipy tidak ditemukan` | Several Pythons installed (e.g. Laragon/XAMPP). Set `LYRIC_PYTHON="C:\...\Python312\python.exe"` or `.studio/settings.json` → `{"python": "..."}`. Install deps with *that* interpreter: `<python> -m pip install -r studio/requirements.txt`. |
| `Module parse failed: 'import' and 'export' may appear only with 'sourceType: module'` when rendering | `package.json` has `"type": "commonjs"` (npm can add it). Remove the `type` field. |
| Vite/esbuild "binary not found" after `npm install` | Install scripts were blocked. Run `npm rebuild esbuild` or `npm install --foreground-scripts`. |
| Timing early/late by seconds from some line on | Whisper missed words → interpolation drifted. Re-run with `--model medium`, check the lyrics match the cut exactly (no missing/extra/duplicated lines), then fix remaining lines in the studio (drag blocks, or tap-to-sync at 0.5×). |
| Last line appears twice / extra line | The lyrics file contains a line not sung in the cut. Remove it, then `analyze <id> --steps timing`. |
| Words collapse to tiny 0.08 s blocks | Alignment failed in that region; set those words manually (I/O keys at the playhead) or tap-to-sync. |
| Demucs very slow | CPU only; ~1–3 min per 48 s. Use `--no-separate` for a quick HPSS fallback (less accurate). |
| Render stuck at "Bundling" first time | Remotion downloads Chrome Headless Shell (~100 MB) on first render; needs internet once. |
| `Proyek belum dianalisis` on render | `clip.mp3` missing → run analysis first. |
| Studio page reloads constantly | `vite.config.js` must ignore `public/projects`, `.studio`, `out`, `src/projects.json` in `server.watch.ignored`. |
| New project shows "Unexpected token <… not valid JSON" | Vite only knows public/ files present at start; the studio serves /projects/* itself (vite.config.js serveProjectFile). Make sure that middleware is present. |
| Preview or MP4 has no sound | project.json needs "clip": "clip.mp3" (written by analysis). Re-run analysis or add the field. |
| New project not in Remotion Studio | `node studio/cli.mjs index` rewrites `src/projects.json`. |

Analysis is resumable: `--steps timing` reuses the separated vocals if the source and cut haven't changed (`.studio/work/<id>/cache.json`).
| "Ambil MP3" / `fetch` fails: *yt-dlp belum terpasang* | `pip install "yt-dlp[default]"` into the same Python the studio uses (`node studio/cli.mjs env` shows it). |
| Link fetch fails on YouTube (*Sign in to confirm*, *n challenge*, 403) | Update yt-dlp: `python -m pip install -U "yt-dlp[default]"` — YouTube changes often. Node is used as the JS runtime automatically. Private/age-restricted videos can't be fetched → ask the user for the file. |
| Link fetch says *tidak didukung* | The site isn't supported by yt-dlp, or the link is a page, not a video. Ask for a direct video link or the audio file. |
