# Style guide — "live coding" lyric video

Derived from analysing a reference live-coding lyric video (64 s, 1080×1920, 30 fps, one continuous take, ~99 BPM, tilted code editor, navy + gold) and then deliberately pushed further into an original "dream → waking up" concept.

## Rhythm rules (most important)
- **One continuous take.** No hard cuts; the camera glides between keyframes and only the climax shakes.
- **Per-word typing.** Each word's characters are spread over 85 % of that word's sung duration. Joining characters (`("`, spaces, `");`) appear just before the next word. Result: the cursor literally follows the voice.
- A line becomes "active" 0.35 s before its first word (cursor jumps down, glitch flash, shockwave ring).
- Backing vocals sung *before* the main phrase render as `/* … */`, after it as `// …` — always in the order they are heard.
- Climax line (`!` in the lyrics file, `big: true`): white flash, light leaks, stronger camera shake, bigger shockwave.
- Outro: the last word ends → panel pulls back and collapses into a 4-point star → title card (song title + credit) for the final ~0.6 s.

## Layers (back → front)
1. **Sky** — 4 aurora blobs + base gradient, interpolated from the theme's "night" to "climax" colours as the song progresses (`dawn` value), sunrise glow, god rays.
2. **Starfield** — parallax stars, bokeh, shooting stars.
3. **Shockwaves** — spectrum ring (24 bands) + rings at each line start.
4. **Panel** — 3D glass code editor (masked conic border, traffic lights, file tab, LIVE badge), active-line band with shimmer, syntax highlight, depth blur, reflection, cursor sparks, autocomplete popup, icons, RGB glitch.
5. **GlyphBurst** — particles from the cursor on strong beats.
6. **HUD** — song time chip, BPM chip with beat dots, "DREAM" meter, terminal with logs + mini spectrum.
7. **Flash / TitleCard / Eyelids (intro blink) / CinemaOverlay** (grain, vignette, letterbox).

## Audio reactivity
`energy.json` (per frame): `bass` drives panel pulse + shockwaves, `mid` the glow, `high` sparkles/grain, `spec[24]` the ring + terminal spectrum. Beat grid from detected BPM + phase.

## Themes
`src/engine/themes.js` — each element is a pair `[night, climax]`: `base`, 4 `blobs`, `sun` (rgb strings), `star1/star2`, `ring`, `wave`, `waveGlow`, `accent`, `accent2`, `glyph`, plus `swatch` & `label` for the UI. Add a key and it appears in the studio's theme picker automatically.

Syntax colours are fixed for legibility: strings gold `#E8B96A`, keywords violet `#B49CFF`, text `#F4EFE6`, comments `#6B7280`.

## Generated code text
Not lyrics: `PRELUDE` (4 lines: comment with title/artist, `export async function <camelTitle>()`, mood object with bpm, `let dream = true;`), terminal logs (dev server, hmr, gravity warning, build complete) are generated per project in `src/engine/model.js`. Verbs cycle `say / whisper / sing / echo / print / feel`.

## Quality checklist before render
- Stills at: 0.5 s (intro), each line start + 0.3 s, mid-climax, last word, final frame.
- No text off the left edge; active line readable; nothing doubled; title card not overlapping the last line; credit visible if there is time (>1.8 s between last word and outro), otherwise only on the title card.
