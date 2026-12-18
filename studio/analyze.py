"""Lyric Video Studio — pipeline analisis lagu (generik, untuk proyek apa pun).

Pemakaian:
    python studio/analyze.py <folder-publik-proyek> <folder-kerja-proyek> [--model small] [--steps all|timing] [--no-separate]

Input  : <publik>/project.json  (start, end, lyrics, language, source)  +  <kerja>/source.*
Output : <publik>/clip.mp3, energy.json, vocal.json, timing.json  (+ bpm/beatOffset di project.json)

Langkah:
 1. Potong lagu (start..end) → clip.mp3 + clip.wav
 2. Energi audio per frame (bass/mid/high + 24 band spektrum)  → efek audio-reaktif
 3. Tempo (BPM) + fase ketukan
 4. Pisahkan vokal (Demucs htdemucs; cadangan: HPSS)
 5. Envelope vokal + onset suku kata → vocal.json
 6. Whisper (stable-ts) dengar kata + waktu → cocokkan ke lirik user (difflib)
    → kata yang cocok = jangkar; sisanya diinterpolasi per suku kata di "waktu bersuara"
      dan ditempel ke onset terdekat → timing.json  ([start, end] per kata, per baris)

Semua progres dicetak sebagai  @@PROGRESS <persen> <pesan>  agar studio bisa menampilkan bar.
Lirik TIDAK pernah dicetak — hanya angka.
"""
import sys, os, re, json, time, shutil, argparse, subprocess, difflib, hashlib
import numpy as np
from scipy.io import wavfile
from scipy.signal import find_peaks, medfilt, stft, resample_poly


def progress(p, msg):
    print(f"@@PROGRESS {int(p)} {msg}", flush=True)


def log(msg):
    print(f"[analyze] {msg}", flush=True)


# ---------------------------------------------------------------- ffmpeg
def ffmpeg_bin():
    if os.environ.get('FFMPEG'):
        return os.environ['FFMPEG']
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        pass
    p = shutil.which('ffmpeg')
    if p:
        return p
    raise SystemExit('ffmpeg tidak ditemukan. Jalankan:  pip install imageio-ffmpeg')


def run_ff(args):
    subprocess.run([ffmpeg_bin(), '-y', '-loglevel', 'error', *args], check=True)


def read_wav(path):
    sr, a = wavfile.read(path)
    a = a.astype(np.float32) / 32768.0
    return sr, a


# ---------------------------------------------------------------- lirik
def split_words(text):
    """Sama persis dengan splitWords() di src/engine/model.js."""
    out = []
    for seg in re.split(r'(\([^)]*\))', text or ''):
        bg = seg.startswith('(')
        for w in re.sub(r'[()]', ' ', seg).split():
            out.append((w, bg))
    return out


def clean_lyrics(lyrics):
    return [l for l in (lyrics or []) if split_words(l.get('text', ''))]


def norm_word(w):
    w = w.lower().replace("’", "'")
    return re.sub(r"[^\w]|_", '', w)


def syllables(w):
    w = re.sub(r"[^a-zà-ÿ]", '', w.lower())
    if not w:
        return 1
    n = len(re.findall(r"[aeiouyà-ÿ]+", w))
    if w.endswith('e') and n > 1 and not w.endswith(('le', 'ee')):
        n -= 1
    return max(1, n)


# ---------------------------------------------------------------- 1. potong
def step_clip(src, start, dur, pub, work):
    run_ff(['-ss', f'{start:.3f}', '-t', f'{dur:.3f}', '-i', src, '-vn', '-ac', '2', '-ar', '44100', os.path.join(work, 'clip.wav')])
    run_ff(['-i', os.path.join(work, 'clip.wav'), '-codec:a', 'libmp3lame', '-b:a', '192k', os.path.join(pub, 'clip.mp3')])
    run_ff(['-i', os.path.join(work, 'clip.wav'), '-ac', '1', '-ar', '22050', os.path.join(work, 'mono22.wav')])


# ---------------------------------------------------------------- 2. energi
def step_energy(work, pub, fps):
    sr, a = read_wav(os.path.join(work, 'mono22.wav'))
    NB = 24
    hop = sr / fps
    win = 2048
    n = int(len(a) // hop)
    freqs = np.fft.rfftfreq(win, 1 / sr)
    edges = np.geomspace(40, 10000, NB + 1)
    masks = [(freqs >= edges[k]) & (freqs < edges[k + 1]) for k in range(NB)]
    han = np.hanning(win)
    rows = []
    for i in range(n):
        c = int(i * hop + hop / 2)
        seg = a[max(0, c - win // 2): c + win // 2]
        if len(seg) < win:
            seg = np.pad(seg, (0, win - len(seg)))
        sp = np.abs(np.fft.rfft(seg * han))
        rows.append([sp[m].mean() if m.any() else 0.0 for m in masks])
    S = np.log1p(np.array(rows) * 4)

    def norm(x):
        lo, hi = np.percentile(x, 5), np.percentile(x, 98)
        return np.clip((x - lo) / (hi - lo + 1e-9), 0, 1)

    def sm(x, k=2):
        return np.convolve(x, np.ones(k) / k, 'same')

    out = dict(fps=fps, frames=n,
               bass=np.round(sm(norm(S[:, :5].mean(1))), 3).tolist(),
               mid=np.round(sm(norm(S[:, 5:15].mean(1))), 3).tolist(),
               high=np.round(sm(norm(S[:, 15:].mean(1))), 3).tolist(),
               spec=np.round(np.stack([norm(S[:, k]) for k in range(NB)], 1), 2).tolist())
    json.dump(out, open(os.path.join(pub, 'energy.json'), 'w'), separators=(',', ':'))
    return n


# ---------------------------------------------------------------- 3. tempo
def step_tempo(work):
    sr, a = read_wav(os.path.join(work, 'mono22.wav'))
    hop, win = 512, 2048
    han = np.hanning(win)
    spec = np.array([np.abs(np.fft.rfft(a[j:j + win] * han)) for j in range(0, len(a) - win, hop)])
    fr = sr / hop
    flux = np.maximum(0, np.diff(np.log1p(spec), axis=0)).sum(1)
    flux = (flux - flux.mean()) / (flux.std() + 1e-9)
    ac = np.correlate(flux, flux, 'full')[len(flux) - 1:]
    lo, hi = int(60 / 180 * fr), int(60 / 65 * fr)
    lag = lo + int(np.argmax(ac[lo:hi]))
    # perhalusan sub-sampel
    if 0 < lag < len(ac) - 1:
        y0, y1, y2 = ac[lag - 1], ac[lag], ac[lag + 1]
        d = 0.5 * (y0 - y2) / (y0 - 2 * y1 + y2 + 1e-9)
        lagf = lag + float(np.clip(d, -0.5, 0.5))
    else:
        lagf = float(lag)
    bpm = 60 * fr / lagf
    period = lagf
    best = max(range(int(period)), key=lambda o: flux[np.round(np.arange(o, len(flux), period)).astype(int).clip(0, len(flux) - 1)].sum())
    return round(float(bpm), 2), round(best / fr, 3)


# ---------------------------------------------------------------- 4. vokal
def step_separate(work, allow_demucs=True):
    out = os.path.join(work, 'vocals.wav')
    if allow_demucs:
        try:
            import torch
            from demucs.pretrained import get_model
            from demucs.apply import apply_model
            sr, a = read_wav(os.path.join(work, 'clip.wav'))
            if a.ndim == 1:
                a = np.stack([a, a], 1)
            x = torch.from_numpy(a.T.copy())[None]
            model = get_model('htdemucs')
            model.eval()
            ref = x.mean(1)
            with torch.no_grad():
                y = apply_model(model, (x - ref.mean()) / (ref.std() + 1e-8), device='cpu', split=True, overlap=0.25, progress=False)[0]
            y = y * ref.std() + ref.mean()
            voc = y[model.sources.index('vocals')].mean(0).numpy()
            wavfile.write(out, sr, (np.clip(voc, -1, 1) * 32767).astype(np.int16))
            return 'demucs'
        except Exception as e:  # noqa
            log(f'Demucs tidak tersedia/ gagal ({type(e).__name__}); pakai HPSS')
    # cadangan: HPSS + band vokal
    sr, a = read_wav(os.path.join(work, 'mono22.wav'))
    f, t, Z = stft(a, sr, nperseg=2048, noverlap=1536)
    M = np.abs(Z)
    H = medfilt(M, kernel_size=(1, 17))
    P = medfilt(M, kernel_size=(17, 1))
    mask = H ** 2 / (H ** 2 + P ** 2 + 1e-12)
    band = ((f > 200) & (f < 4000))[:, None]
    from scipy.signal import istft
    _, y = istft(Z * mask * band, sr, nperseg=2048, noverlap=1536)
    y = y[:len(a)]
    y = y / (np.abs(y).max() + 1e-9) * 0.9
    wavfile.write(out, sr, (y * 32767).astype(np.int16))
    return 'hpss'


def load_vocals(work):
    sr, a = read_wav(os.path.join(work, 'vocals.wav'))
    if a.ndim > 1:
        a = a.mean(1)
    return sr, a


# ---------------------------------------------------------------- 5. envelope + onset
def step_vocal_env(work, pub, dur):
    sr, a = load_vocals(work)
    hop = sr // 100
    n = int(dur * 100)
    env = np.array([np.sqrt(np.mean(a[i * hop:(i + 1) * hop] ** 2)) if i * hop < len(a) else 0 for i in range(n)])
    db = 20 * np.log10(env + 1e-9)
    lo, hi = np.percentile(db, 20), np.percentile(db, 99)
    wave = np.clip((db - lo) / (hi - lo + 1e-9), 0, 1)
    wave = np.convolve(wave, np.ones(3) / 3, 'same')
    # onset suku kata
    win = 2048
    hop2 = int(sr * 0.01)
    han = np.hanning(win)
    spec = np.array([np.abs(np.fft.rfft(a[j:j + win] * han)) for j in range(0, max(1, len(a) - win), hop2)])
    fq = np.fft.rfftfreq(win, 1 / sr)
    band = (fq > 150) & (fq < 5000)
    flux = np.maximum(0, np.diff(np.log1p(spec[:, band] * 10), axis=0)).sum(1)
    flux = np.convolve(flux, np.ones(3) / 3, 'same')
    flux = (flux - np.median(flux)) / (np.std(flux) + 1e-9)
    pk, _ = find_peaks(flux, height=0.6, distance=9)
    onsets = [round(float((p + 1) * 0.01), 2) for p in pk if wave[min(n - 1, p + 1)] > 0.25]
    voiced = wave > 0.3
    activity = np.round(np.where(voiced, 1 + wave, wave * 0.2), 2)
    json.dump({'hop': 0.01, 'wave': np.round(wave, 2).tolist(), 'onsets': onsets, 'activity': activity.tolist()},
              open(os.path.join(pub, 'vocal.json'), 'w'), separators=(',', ':'))
    return wave, np.array(onsets)


# ---------------------------------------------------------------- 6. timing
def _phonetic_sim(a, b):
    if not a or not b:
        return 0.0
    r1 = difflib.SequenceMatcher(None, a, b).ratio()
    def skel(w):
        w = re.sub(r'[bp]', 'p', re.sub(r'[dt]', 't', re.sub(r'[gk]', 'k', w)))
        w = re.sub(r'[vf]', 'f', re.sub(r'[zs]', 's', w))
        return re.sub(r'[aeiou]', '', w)
    sa, sb = skel(a), skel(b)
    r2 = difflib.SequenceMatcher(None, sa, sb).ratio() if sa and sb else r1
    return 0.55 * r1 + 0.45 * r2


def whisper_anchors(work, flat_words, language, model_name):
    try:
        import stable_whisper
    except Exception:
        log('stable-ts tidak terpasang → timing dari energi vokal saja (pip install stable-ts untuk akurasi tinggi)')
        return [None] * len(flat_words), 0
    sr, a = load_vocals(work)
    a16 = resample_poly(a, 16000, sr).astype(np.float32) if sr != 16000 else a.astype(np.float32)
    model = stable_whisper.load_model(model_name)

    prompt = ' '.join(flat_words)[:800]
    kw = dict(word_timestamps=True, initial_prompt=prompt, condition_on_previous_text=False, verbose=None, vad=False, regroup=False)
    if language:
        kw['language'] = language
    res = model.transcribe(a16, **kw)
    heard = [(norm_word(w.word), float(w.start), float(w.end)) for w in res.all_words() if norm_word(w.word)]
    A = [norm_word(w) for w in flat_words]
    B = [h[0] for h in heard]

    N, M = len(A), len(B)
    anchor = [None] * N
    if N == 0 or M == 0:
        return anchor, len(heard)

    # Dynamic programming kronologis: cocokkan kata lirik (1->1, 1->2, 1->3) secara fonetik
    dp = np.zeros((N + 1, M + 1), dtype=float)
    bt = [[None] * (M + 1) for _ in range(N + 1)]
    for i in range(1, N + 1):
        for j in range(1, M + 1):
            best, move = dp[i - 1, j] - 0.04, ('skipA', i - 1, j)
            if dp[i, j - 1] - 0.04 > best:
                best, move = dp[i, j - 1] - 0.04, ('skipB', i, j - 1)
            s1 = _phonetic_sim(A[i - 1], B[j - 1])
            if s1 >= 0.54 and dp[i - 1, j - 1] + s1 > best:
                best, move = dp[i - 1, j - 1] + s1, ('m1', i - 1, j - 1)
            if j >= 2:
                s2 = _phonetic_sim(A[i - 1], B[j - 2] + B[j - 1])
                if s2 >= 0.60 and dp[i - 1, j - 2] + s2 + 0.05 > best:
                    best, move = dp[i - 1, j - 2] + s2 + 0.05, ('m2', i - 1, j - 2)
            if j >= 3:
                s3 = _phonetic_sim(A[i - 1], B[j - 3] + B[j - 2] + B[j - 1])
                if s3 >= 0.65 and dp[i - 1, j - 3] + s3 + 0.08 > best:
                    best, move = dp[i - 1, j - 3] + s3 + 0.08, ('m3', i - 1, j - 3)
            dp[i, j] = best
            bt[i][j] = move

    i, j = N, M
    while i > 0 and j > 0:
        mv = bt[i][j]
        if not mv:
            break
        kind, pi, pj = mv
        if kind == 'm1':
            anchor[pi] = (heard[pj][1], heard[pj][2])
        elif kind == 'm2':
            anchor[pi] = (heard[pj][1], heard[pj + 1][2])
        elif kind == 'm3':
            anchor[pi] = (heard[pj][1], heard[pj + 2][2])
        i, j = pi, pj
    return anchor, len(heard)


def _trim_silence_anchor(s, e, wave):
    """Jika jangkar terlalu panjang karena menelan jeda sunyi di awal, geser start ke onset vokal terakhir."""
    if e - s <= 1.2 or not len(wave):
        return s
    i0 = max(0, int(round(s * 100)))
    i1 = min(len(wave), int(round((e - 0.18) * 100)))
    if i1 - i0 < 35:
        return s
    seg = wave[i0:i1]
    # Cari jeda sunyi (>= 0.25 dtk dengan wave < 0.15) lalu kembalinya suara (>= 0.28)
    quiet = seg < 0.15
    run = 0
    last_quiet_end = None
    for k, q in enumerate(quiet):
        run = run + 1 if q else 0
        if run >= 25:
            last_quiet_end = k
    if last_quiet_end is not None:
        after = np.where(seg[last_quiet_end:] >= 0.28)[0]
        if len(after):
            ns = (i0 + last_quiet_end + int(after[0])) * 0.01
            if s < ns < e - 0.18:
                return ns
    return s


def step_timing(work, pub, lyrics, dur, language, model_name, wave, onsets):
    lines = [[w for w, _ in split_words(l['text'])] for l in clean_lyrics(lyrics)]
    counts = [len(x) for x in lines]
    flat = [w for x in lines for w in x]
    N = len(flat)
    if N == 0:
        json.dump([], open(os.path.join(pub, 'timing.json'), 'w'))
        return 0, 0
    END = dur - 0.45
    anchor, n_heard = whisper_anchors(work, flat, language, model_name)
    # Rapikan jangkar yang menelan jeda sunyi di awal
    anchor = [(_trim_silence_anchor(x[0], x[1], wave), x[1]) if x else None for x in anchor]
    start = [x[0] if x else None for x in anchor]
    # jangkar harus maju
    last = -1.0
    for i in range(N):
        if start[i] is not None:
            if start[i] <= last + 0.03 or start[i] > END - 0.1:
                start[i] = None
            else:
                last = start[i]
    matched = sum(s is not None for s in start)

    # "waktu bersuara": interpolasi hanya di bagian yang ada vokalnya
    voiced = (wave > 0.24).astype(float)
    voiced = np.maximum(voiced, 0.06)  # celah tetap boleh dipakai sedikit
    C = np.concatenate([[0], np.cumsum(voiced) * 0.01])
    tgrid = np.arange(len(C)) * 0.01

    def to_c(t):
        return float(np.interp(t, tgrid, C))

    def from_c(c):
        return float(np.interp(c, C, tgrid))

    first_voice = float(np.argmax(wave > 0.30) * 0.01) if (wave > 0.30).any() else 0.5
    voiced_idx = np.where(wave > 0.24)[0]
    last_voice = min(END, float(voiced_idx[-1] * 0.01)) if len(voiced_idx) else END - 0.4
    idx = [i for i in range(N) if start[i] is not None]
    if not idx or idx[0] != 0:
        start[0] = max(0.2, first_voice)
        idx = [0] + idx
    idx.append(N)
    for a_i, b_i in zip(idx[:-1], idx[1:]):
        if b_i - a_i <= 1:
            continue
        t0 = start[a_i]
        t1 = start[b_i] if b_i < N else max(t0 + 0.4, last_voice)
        c0, c1 = to_c(t0), to_c(t1)
        sy = [syllables(flat[k]) for k in range(a_i, b_i)]
        tot = float(sum(sy))
        acc = sy[0]
        for k in range(a_i + 1, b_i):
            t = from_c(c0 + (acc / tot) * (c1 - c0))
            near = onsets[np.abs(onsets - t) < 0.15] if len(onsets) else []
            if len(near):
                t = float(near[np.argmin(np.abs(near - t))])
            start[k] = max(t, start[k - 1] + 0.06)
            acc += sy[k - a_i]

    out, k = [], 0
    for li, n in enumerate(counts):
        seg = []
        for j in range(n):
            s = start[k]
            nxt = start[k + 1] if k + 1 < N else END
            wh_end = anchor[k][1] if anchor[k] else None
            if wh_end is not None and wh_end > s + 0.06:
                cap = nxt - 0.02 if j < n - 1 else (nxt - 0.12 if k + 1 < N else END)
                e = min(cap, max(s + 0.08, wh_end))
            else:
                sy_dur = max(0.18, syllables(flat[k]) * 0.24)
                if j < n - 1:
                    e = min(nxt - 0.02, s + sy_dur, s + 1.4)
                else:
                    e = min(nxt - 0.12, s + max(sy_dur, 0.45), s + 1.8) if k + 1 < N else min(END, s + 2.4)
            seg.append([round(s, 2), round(max(e, s + 0.08), 2)])
            k += 1
        out.append(seg)
    json.dump(out, open(os.path.join(pub, 'timing.json'), 'w'), separators=(',', ':'))
    return matched, N


# ---------------------------------------------------------------- main
def file_sig(path, *extra):
    st = os.stat(path)
    return hashlib.md5(f'{path}|{st.st_size}|{st.st_mtime}|{extra}'.encode()).hexdigest()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('pub')
    ap.add_argument('work')
    ap.add_argument('--model', default='small')
    ap.add_argument('--steps', default='all', choices=['all', 'timing'])
    ap.add_argument('--no-separate', action='store_true')
    args = ap.parse_args()
    pub, work = os.path.abspath(args.pub), os.path.abspath(args.work)
    os.makedirs(work, exist_ok=True)
    pj = os.path.join(pub, 'project.json')
    project = json.load(open(pj, encoding='utf-8'))
    src = os.path.join(work, project.get('source') or '')
    if not project.get('source') or not os.path.exists(src):
        raise SystemExit('File audio sumber belum ada. Unggah lagu dulu.')
    start, end = float(project['start']), float(project['end'])
    dur = end - start
    if dur < 3:
        raise SystemExit('Potongan terlalu pendek (minimal 3 detik).')
    fps = int(project.get('fps') or 30)
    t0 = time.time()
    sig = file_sig(src, start, end)
    cache = os.path.join(work, 'cache.json')
    prev = json.load(open(cache)) if os.path.exists(cache) else {}
    fresh = prev.get('sig') == sig and os.path.exists(os.path.join(work, 'vocals.wav')) and os.path.exists(os.path.join(pub, 'vocal.json'))

    if args.steps == 'all' or not fresh:
        progress(3, 'Memotong lagu')
        step_clip(src, start, dur, pub, work)
        progress(12, 'Menghitung energi audio per frame')
        step_energy(work, pub, fps)
        progress(20, 'Mendeteksi tempo & ketukan')
        bpm, off = step_tempo(work)
        project['bpm'], project['beatOffset'] = bpm, off
        if fresh and prev.get('sep'):
            sep = prev['sep']
        else:
            progress(26, 'Memisahkan vokal (Demucs) — paling lama')
            sep = step_separate(work, allow_demucs=not args.no_separate)
        progress(62, 'Membaca envelope & suku kata vokal')
        wave, onsets = step_vocal_env(work, pub, dur)
        json.dump({'sig': sig, 'sep': sep}, open(cache, 'w'))
    else:
        v = json.load(open(os.path.join(pub, 'vocal.json')))
        wave, onsets = np.array(v['wave']), np.array(v['onsets'])
        sep = prev.get('sep')

    progress(70, f'Mendengarkan vokal (Whisper {args.model}) & menyelaraskan kata')
    matched, total = step_timing(work, pub, project.get('lyrics'), dur, project.get('language') or None, args.model, wave, onsets)

    project['analysis'] = {
        'at': int(time.time() * 1000),
        'seconds': round(time.time() - t0, 1),
        'separation': sep,
        'whisperModel': args.model,
        'matchedWords': matched,
        'totalWords': total,
        'lyricsHash': hashlib.md5(json.dumps(project.get('lyrics'), sort_keys=True).encode()).hexdigest(),
    }
    project['clip'] = 'clip.mp3'
    project['status'] = 'ready'
    json.dump(project, open(pj, 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
    progress(100, f'Selesai · {matched}/{total} kata terdengar jelas, sisanya diinterpolasi')


if __name__ == '__main__':
    main()
