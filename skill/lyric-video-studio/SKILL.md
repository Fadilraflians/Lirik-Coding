---
name: lyric-video-studio
description: Build vertical (1080x1920, 9:16) "live-coding" lyric videos from a song the user supplies, with every lyric word typed in sync with the singer's voice (per-word timing via vocal separation + Whisper alignment), audio-reactive effects, color themes, a Remotion-like multi-project studio/editor (timeline, waveform, drag-to-sync, tap-to-sync, render queue) and MP4 rendering with Remotion. Use whenever the user wants a lyric video, lyric edit, "video lirik", karaoke-style/typing-lyrics video, TikTok/Reels/Shorts lyric clip, or to sync lyrics to a song cut (e.g. "from 2:33 to 3:21"), or wants to open/fix/re-render an existing lyric-video project.
---

# Lyric Video Studio

Creates code-editor-style lyric videos where each word is **typed exactly while it is sung** (fast singing → fast typing, held notes → slow typing), on a 3D glass code panel over an animated sky, with beat-reactive shockwaves, spectrum HUD, terminal log, climax flash and a title card. One studio holds **many videos** (like Remotion compositions).

Reply to the user in their language (the original author speaks Indonesian).

## Hard rules
1. **Lyrics come from the user only.** Never write, complete, "fix" or transcribe song lyrics yourself (not from memory, not from Whisper output, not from the web). Ask the user to paste the lyrics for the exact cut. Whisper's transcript is used internally for *timing numbers only*; never print it.
2. Never echo lyrics back in chat; refer to lines by number ("baris 3").
3. Use only audio the user provides: a file, or a link (YouTube/TikTok/SoundCloud/…) the user pasted themselves — the studio can download that link with yt-dlp and convert it to MP3. Never search for or pick a song/link on your own, and remind the user to use audio they have the right to use.
4. Don't publish anything; the output is a local MP4 in `out/`.

## Environment check (do this first)
- Needs **Node ≥ 18** and **Python 3.9–3.12**. Run `node -v`, `python --version` (on Windows also `py -0p` — several Pythons may exist; the studio auto-picks one that has numpy+scipy, override with env `LYRIC_PYTHON`).
- Chrome for rendering is downloaded automatically by Remotion on first render (needs internet once).
- If this is a sandbox without the user's files or without internet (e.g. claude.ai code execution), explain the limits: analysis (Demucs/Whisper ~2 GB of models) and Remotion rendering need a real machine. Offer to set the project up in their local folder via Claude Code instead.

## Setup (once per machine/folder)
Copy the template into the user's chosen folder and install:
```bash
# from this skill folder
cp -r template/. "<target-folder>/"          # Windows PowerShell: Copy-Item -Recurse template\* "<target>"
cd "<target-folder>"
npm install
python -m pip install -r studio/requirements.txt   # Windows: py -3.12 -m pip install -r studio/requirements.txt
node studio/cli.mjs env                          # verify: python + numpy/scipy/imageio_ffmpeg/demucs/torch/stable_whisper/yt_dlp
```
Or run `scripts/setup.ps1 -Target <folder>` (Windows) / `bash scripts/setup.sh <folder>` (macOS/Linux).
Demucs + stable-ts are optional but strongly recommended (without them timing falls back to vocal-energy interpolation and is much less exact). First analysis downloads the htdemucs and Whisper models.

If the folder already contains this studio (`studio/cli.mjs` exists), skip setup.

## Workflow for a new video
1. **Collect** from the user: the audio file path **or a link they paste** (YouTube, TikTok, SoundCloud, … — `--audio` accepts a URL and downloads it to MP3 via yt-dlp; `node studio/cli.mjs fetch <url>` downloads only and prints title/artist/duration), the cut (`start`/`end`, e.g. `2:33`–`3:21`, max 3 min), the lyrics of that cut (pasted by them), title, artist, optional theme (`dawn` night→dawn, `neon`, `ocean`, `ember`, `mono`), credit text (`// made with ♥ by @handle`), vocal language code (`en`, `id`, …).
2. **Write the lyrics file** exactly as given: one line per on-screen line, in sung order; backing vocals in `(parentheses)`; prefix the climax line with `!`. Only include lines actually audible in the cut, each once (duplicates were a real past bug).
3. **Create + analyze**:
   ```bash
   node studio/cli.mjs new --title "…" --artist "…" --audio "<path-or-link>" --start 2:33 --end 3:21 --lyrics lyrics.txt --theme dawn --lang en
   node studio/cli.mjs analyze <id> --model small      # base=fast, small=recommended, medium=best for fast/rap vocals
   ```
   Analysis output reports `matchedWords/totalWords` (words Whisper heard clearly; the rest are interpolated by syllables in voiced regions and snapped to vocal onsets). <60% matched → suggest `--model medium` or manual tweaks in the studio.
4. **Verify timing before rendering** — this is where quality is won:
   - `node studio/cli.mjs timing <id>` lists each line's start→end and per-word durations (no text).
   - Render stills at line starts and mid-lines: `node studio/cli.mjs still <id> <frame>` (frame = seconds × 30) and look at them. Check: text typed up to the word being sung, no line appearing twice, the last line finishes before the title card, nothing clipped off-screen.
   - If a line is early/late, fix the numbers in `public/projects/<id>/timing.json` (array per line of `[start,end]` per word, seconds from cut start) or let the user fix it in the studio.
5. **Render**: `node studio/cli.mjs render <id>` → `out/<id>.mp4` (H.264, CRF 18). 48 s ≈ 3–6 min on a laptop. Options: `--crf 23` smaller, `--scale 0.5` fast preview.
6. Give the user the file path and tell them how to fine-tune in the studio.

## The studio (visual editor, Remotion-like)
`npm run studio` → http://localhost:5180 (gallery) · http://localhost:5180/<project-id> (editor)
- **Gallery**: all projects as cards (status, cut, theme, MP4 badge), search/sort, duplicate, delete (to `.studio/trash`), render, “Video baru” wizard (drop audio **or paste a YouTube/TikTok link → “Ambil MP3”** → drag the gold cut on the waveform and listen → paste lyrics → pick theme & Whisper accuracy → auto-analysis with progress).
- **Editor** per project: live Remotion Player preview; lyric list with karaoke highlight; timeline with vocal waveform, syllable onsets, beat/bar grid, draggable/resizable word blocks with snapping; inspector (exact start/end, nudges, “start/end here” I/O), tap-to-sync (T), mass shift per line/all, project panel (title, artist, credit, theme live-preview, cut, lyrics → re-analysis), re-analysis (timing only / all), snapshot PNG, render dialog (quality/resolution) + background render queue, project switcher, undo/redo, shortcuts.
- `npm run remotion` opens the official Remotion Studio; every project is a composition with id = project id.

## Project layout
```
public/projects/<id>/project.json   meta + lyrics + cut + bpm/beatOffset + theme
public/projects/<id>/clip.mp3        the cut audio (made by analysis)
public/projects/<id>/timing.json     [[ [start,end] per word ] per line]  (seconds in the cut)
public/projects/<id>/energy.json     per-frame bass/mid/high + 24-band spectrum (effects)
public/projects/<id>/vocal.json      vocal envelope, onsets, activity (editor + fallback timing)
.studio/work/<id>/                   source song, separated vocals, cache, first timing backup
src/engine/                          LyricVideo.jsx (visuals), model.js (lyrics→code lines), themes.js
src/projects.json                    composition index (auto-written by the studio/CLI)
studio/core.mjs · cli.mjs · analyze.py
```

## Customising the look
See `references/style-guide.md` for the visual system (layers, camera, colors, timing rules) and how to add a theme (`src/engine/themes.js`: pairs `[night, climax]` per element). Keep text readable: max ~28 characters visible per line at font 58; long lines scroll horizontally with the camera.

## Troubleshooting
See `references/troubleshooting.md` (wrong Python picked, esbuild/vite issues, `"type": "commonjs"` breaking Remotion bundling, Whisper missing words, render errors, Windows paths).
