"""Lyric Video Studio — analisis & adopsi gaya visual dari link (TikTok / Google Drive) atau file upload.

Pemakaian:
    python studio/analyze_style.py <url|--file> <folder|path>

Mencetak  @@PROGRESS <persen> <pesan>  dan  @@RESULT <json>  di akhir.
"""
import sys, os, re, json, shutil, subprocess, colorsys, urllib.request
import numpy as np


class Fail(Exception):
    pass


def progress(p, msg):
    print(f"@@PROGRESS {int(p)} {msg}", flush=True)


def ffmpeg_bin():
    if os.environ.get('FFMPEG'):
        return os.environ['FFMPEG']
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        p = shutil.which('ffmpeg')
        if p:
            return p
    raise Fail('ffmpeg tidak ditemukan. Jalankan: pip install imageio-ffmpeg')


def to_hex(rgb):
    r, g, b = [max(0, min(255, int(round(x)))) for x in rgb]
    return f"#{r:02X}{g:02X}{b:02X}"


def mix(c1, c2, t):
    return [c1[i] * (1 - t) + c2[i] * t for i in range(3)]


def clamp_rgb(rgb, lo=0, hi=255):
    return [max(lo, min(hi, float(x))) for x in rgb]


def extract_frames(video_path, w=128, h=224, count=12):
    ff = ffmpeg_bin()
    is_img = bool(re.search(r'\.(png|jpe?g|webp|bmp)$', video_path, re.I))
    if is_img:
        cmd = [
            ff, '-v', 'error', '-i', video_path,
            '-vf', f'scale={w}:{h}:flags=bilinear',
            '-frames:v', '1',
            '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-',
        ]
    else:
        probe = subprocess.run([ff, '-i', video_path], capture_output=True, text=True)
        m = re.search(r'Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)', probe.stderr or '')
        dur = 15.0
        if m:
            dur = int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))
        dur = max(2.0, dur)
        fps = count / dur
        cmd = [
            ff, '-v', 'error', '-i', video_path,
            '-vf', f'fps={fps:.4f},scale={w}:{h}:flags=bilinear',
            '-frames:v', str(count),
            '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-',
        ]
    res = subprocess.run(cmd, capture_output=True)
    if res.returncode != 0 or not res.stdout:
        raise Fail('Gagal membaca frame dari file contoh gaya visual.')
    frame_bytes = w * h * 3
    n = len(res.stdout) // frame_bytes
    if n < 1:
        raise Fail('File contoh tidak memiliki gambar/frame yang bisa dianalisis.')
    arr = np.frombuffer(res.stdout[: n * frame_bytes], dtype=np.uint8).reshape((n, h, w, 3)).astype(np.float32)
    if n == 1:
        arr = np.repeat(arr, 4, axis=0)
    return arr


def _boost_accent(rgb, min_v=0.78, min_s=0.35):
    h, s, v = colorsys.rgb_to_hsv(rgb[0] / 255.0, rgb[1] / 255.0, rgb[2] / 255.0)
    v = max(min_v, min(0.98, v))
    s = max(min_s, min(0.96, s))
    r, g, b = colorsys.hsv_to_rgb(h, s, v)
    return [r * 255.0, g * 255.0, b * 255.0]


def _extract_accents(flat_pixels, fallback1, fallback2):
    mx = np.max(flat_pixels, axis=1)
    mn = np.min(flat_pixels, axis=1)
    sat = np.where(mx > 1.0, (mx - mn) / np.maximum(mx, 1.0), 0.0)
    # Tangkap juga aksen hangat/pastel dengan saturasi sedang (>= 0.16)
    vivid = flat_pixels[(sat > 0.16) & (mx > 60)]
    if len(vivid) >= 12:
        step = max(1, len(vivid) // 400)
        sample = vivid[::step]
        hues = np.array([colorsys.rgb_to_hsv(r / 255.0, g / 255.0, b / 255.0)[0] for r, g, b in sample])
        med_h = np.median(hues)
        g1 = sample[hues <= med_h]
        g2 = sample[hues > med_h]
        a1 = np.median(g1, axis=0) if len(g1) else np.median(sample, axis=0)
        a2 = np.median(g2, axis=0) if len(g2) else mix(a1, [160, 175, 245], 0.5)
        return _boost_accent(a1), _boost_accent(a2)
    return fallback1, fallback2


def _phase_palette(chunk, fallback_acc1, fallback_acc2):
    p = chunk.reshape(-1, 3)
    lum = (0.2126 * p[:, 0] + 0.7152 * p[:, 1] + 0.0722 * p[:, 2]) / 255.0
    med_lum = float(np.median(lum))
    is_light = med_lum > 0.52

    if is_light:
        light_px = p[lum > 0.65]
        bg = np.median(light_px, axis=0) if len(light_px) >= 10 else [246, 236, 241]
        bg = clamp_rgb(mix(bg, [247, 236, 241], 0.25), 215, 250)
        text = [28, 22, 36]
    else:
        dark_px = p[lum < 0.28]
        bg = np.median(dark_px, axis=0) if len(dark_px) >= 10 else [16, 19, 24]
        bg = clamp_rgb(bg, 4, 34)
        bright_px = p[lum > 0.45]
        text = np.median(bright_px, axis=0) if len(bright_px) >= 10 else [242, 236, 226]
        text = clamp_rgb(mix(text, [248, 244, 236], 0.5), 205, 252)

    a1, a2 = _extract_accents(p, fallback_acc1, fallback_acc2)
    return {
        'bg': to_hex(bg),
        'text': to_hex(text),
        'accent': to_hex(a1),
        'accent2': to_hex(a2),
        'isLight': is_light,
        'lum': med_lum,
    }


def analyze_frames(frames, title=''):
    n = frames.shape[0]
    flat = frames.reshape(-1, 3)
    lum = (0.2126 * flat[:, 0] + 0.7152 * flat[:, 1] + 0.0722 * flat[:, 2]) / 255.0
    brightness = float(np.mean(lum))
    contrast = float(np.std(lum))

    mx = np.max(flat, axis=1)
    mn = np.min(flat, axis=1)
    sat = np.where(mx > 1.0, (mx - mn) / np.maximum(mx, 1.0), 0.0)
    saturation = float(np.mean(sat))
    motion = float(np.mean(np.abs(frames[1:] - frames[:-1])) / 255.0) if n > 1 else 0.05

    gx = float(np.abs(frames[:, :, 1:, :] - frames[:, :, :-1, :]).mean() / 255.0)
    gy = float(np.abs(frames[:, 1:, :, :] - frames[:, :-1, :, :]).mean() / 255.0)
    edge_density = gx + gy

    chunks = np.array_split(frames, 4, axis=0)
    defaults = [
        ([229, 192, 123], [152, 168, 248]),
        ([91, 75, 255], [224, 79, 255]),
        ([255, 42, 133], [255, 184, 77]),
        ([255, 71, 145], [91, 108, 255]),
    ]
    phases = [_phase_palette(chunks[i], defaults[i][0], defaults[i][1]) for i in range(4)]

    phase_lums = [ph['lum'] for ph in phases]
    lum_swing = max(phase_lums) - min(phase_lums)
    has_light_switch = any(ph['isLight'] for ph in phases) and any(not ph['isLight'] for ph in phases)
    accent_hues = [colorsys.rgb_to_hsv(int(ph['accent'][1:3], 16) / 255.0, int(ph['accent'][3:5], 16) / 255.0, int(ph['accent'][5:7], 16) / 255.0)[0] for ph in phases]
    hue_spread = max(accent_hues) - min(accent_hues)
    multi_transition = has_light_switch or lum_swing > 0.22 or (hue_spread > 0.25 and edge_density > 0.035)
    title_4phase = bool(re.search(r'4\s*transisi|transisi', title or '', re.I))

    def hex_to_rgb(hx):
        return [int(hx[1:3], 16), int(hx[3:5], 16), int(hx[5:7], 16)]

    # Palet global yang akurat dari keseluruhan video
    g_bg_px = flat[lum < 0.28]
    g_bg = clamp_rgb(np.median(g_bg_px, axis=0) if len(g_bg_px) >= 10 else [17, 20, 24], 4, 38)
    g_bg2 = clamp_rgb(mix(g_bg, [38, 42, 52], 0.35), 14, 58)
    g_txt_px = flat[lum > 0.45]
    g_txt = clamp_rgb(mix(np.median(g_txt_px, axis=0) if len(g_txt_px) >= 10 else [242, 236, 226], [250, 246, 238], 0.45), 210, 252)
    g_acc1, g_acc2 = _extract_accents(flat, [229, 192, 123], [152, 168, 248])

    if multi_transition or title_4phase:
        style = 'tiktok-4phase'
        style_reason = 'Menggunakan gaya 4 transisi visual & palet warna per fase dari referensi'
        swatch_list = [ph['accent'] for ph in phases]
    elif brightness < 0.36:
        # Latar gelap (IDE / editor kode / terminal / lirik coding gelap)
        style = 'ide-cinema'
        style_reason = 'Menggunakan gaya IDE coding 3D & palet warna langsung dari video referensi'
        swatch_list = [to_hex(g_bg), to_hex(g_txt), to_hex(g_acc1), to_hex(g_acc2)]
    elif saturation > 0.36 and motion > 0.09:
        style = 'neon-karaoke'
        style_reason = 'Menggunakan gaya neon energik & palet warna dari video referensi'
        swatch_list = [to_hex(g_bg), to_hex(g_txt), to_hex(g_acc1), to_hex(g_acc2)]
    else:
        style = 'ide-cinema'
        style_reason = 'Menggunakan gaya coding sinematik & palet warna dari video referensi'
        swatch_list = [to_hex(g_bg), to_hex(g_txt), to_hex(g_acc1), to_hex(g_acc2)]

    base1 = hex_to_rgb(phases[0]['bg']) if style == 'tiktok-4phase' else g_bg
    base2 = hex_to_rgb(phases[2]['bg']) if style == 'tiktok-4phase' else g_bg2
    acc1 = hex_to_rgb(phases[1]['accent']) if style == 'tiktok-4phase' else g_acc1
    acc2 = hex_to_rgb(phases[2]['accent']) if style == 'tiktok-4phase' else g_acc2

    custom_theme = {
        'label': 'Gaya Referensi',
        'swatch': [to_hex(acc1), to_hex(acc2)],
        'base': [to_hex(base1), to_hex(base2)],
        'blobs': [
            [to_hex(mix(acc1, base1, 0.25)), to_hex(mix(acc2, base2, 0.2))],
            [to_hex(acc1), to_hex(acc2)],
            [to_hex(mix(acc2, [200, 80, 180], 0.3)), to_hex(mix(acc1, [255, 160, 100], 0.3))],
            [to_hex(mix(base1, acc1, 0.45)), to_hex(mix(acc2, [255, 220, 170], 0.25))],
        ],
        'sun': [
            ','.join(str(int(x)) for x in mix(acc1, [255, 235, 200], 0.4)),
            ','.join(str(int(x)) for x in mix(acc2, [255, 180, 120], 0.3)),
        ],
        'star1': [to_hex(mix(acc1, [255, 255, 255], 0.45)), to_hex(mix(acc2, [255, 255, 255], 0.45))],
        'star2': [to_hex(mix(acc1, [180, 220, 255], 0.4)), to_hex(mix(acc2, [255, 200, 160], 0.4))],
        'ring': [to_hex(acc1), to_hex(acc2)],
        'wave': [to_hex(mix(acc1, [255, 255, 255], 0.5)), to_hex(mix(acc2, [255, 255, 255], 0.5))],
        'waveGlow': [to_hex(acc1), to_hex(acc2)],
        'accent': [to_hex(acc1), to_hex(acc2)],
        'accent2': [to_hex(acc2), to_hex(acc1)],
        'glyph': [to_hex(mix(acc1, [255, 255, 255], 0.6)), to_hex(mix(acc2, [255, 255, 255], 0.6))],
    }

    clean_phases = [{k: v for k, v in ph.items() if k != 'lum'} for ph in phases]

    return {
        'style': style,
        'customTheme': custom_theme,
        'customStyle': {
            'phases': clean_phases,
            'ide': {
                'bg': to_hex(g_bg),
                'bg2': to_hex(g_bg2),
                'text': to_hex(g_txt),
                'accent': to_hex(g_acc1),
                'accent2': to_hex(g_acc2),
                'ultraDark': brightness < 0.05,
            },
        },
        'analysis': {
            'brightness': round(brightness, 3),
            'saturation': round(saturation, 3),
            'motion': round(motion, 3),
            'reason': style_reason,
            'palette': swatch_list,
        },
    }


def _download_gdrive(url, out):
    m = re.search(r'drive\.google\.com/file/d/([\w-]+)', url) or re.search(r'drive\.google\.com/open\?id=([\w-]+)', url)
    if not m:
        return None
    fid = m.group(1)
    dl_url = f'https://drive.usercontent.google.com/download?id={fid}&export=download&confirm=t'
    dest = os.path.join(out, 'ref.mp4')
    req = urllib.request.Request(dl_url, headers={'User-Agent': 'Mozilla/5.0'})
    with urllib.request.urlopen(req, timeout=45) as r, open(dest, 'wb') as f:
        f.write(r.read())
    return dest, 'Referensi Google Drive'


def main():
    if len(sys.argv) < 3:
        raise Fail('pemakaian: analyze_style.py <url|--file> <folder|path>')
    if sys.argv[1] == '--file':
        video_path = os.path.abspath(sys.argv[2])
        if not os.path.exists(video_path):
            raise Fail('File contoh gaya visual tidak ditemukan.')
        title = os.path.splitext(os.path.basename(video_path))[0]
        progress(35, 'Membaca contoh gaya visual…')
        frames = extract_frames(video_path)
        progress(82, 'Menerapkan gaya visual & palet dari file contoh…')
        result = analyze_frames(frames, title=title)
        result['title'] = title
        result['tiktokUrl'] = ''
        progress(100, 'Gaya visual dari file contoh diterapkan!')
        print('@@RESULT ' + json.dumps(result, ensure_ascii=False), flush=True)
        return

    url, out = sys.argv[1], os.path.abspath(sys.argv[2])
    if not re.match(r'^https?://', url):
        raise Fail('Link harus diawali http:// atau https://')
    os.makedirs(out, exist_ok=True)

    progress(10, 'Mengambil video referensi…')
    gd = _download_gdrive(url, out)
    if gd:
        video_path, title = gd
    else:
        try:
            import yt_dlp
        except ImportError:
            raise Fail('yt-dlp belum terpasang. Jalankan: pip install "yt-dlp[default]"')

        argv = [
            '-f', 'worst[ext=mp4]/best[ext=mp4]/best',
            '--no-playlist',
            '--js-runtimes', 'node',
            '-o', os.path.join(out, 'ref.%(ext)s'),
            '--quiet', '--no-warnings', '--no-progress',
            url,
        ]
        try:
            _, _, urls, ydl_opts = yt_dlp.parse_options(argv)
        except Exception:
            argv = [a for a in argv if a not in ('--js-runtimes', 'node')]
            _, _, urls, ydl_opts = yt_dlp.parse_options(argv)

        try:
            with yt_dlp.YoutubeDL(ydl_opts) as ydl:
                info = ydl.extract_info(urls[0], download=True)
        except Exception as e:
            msg = re.sub(r'\x1b\[[0-9;]*m', '', str(e)).replace('ERROR: ', '')
            raise Fail(f'Gagal mengambil video referensi: {msg[:180]}')

        files = [os.path.join(out, f) for f in os.listdir(out) if f.startswith('ref.')]
        if not files:
            raise Fail('Video referensi tidak ditemukan setelah diunduh.')
        video_path = files[0]
        title = (info or {}).get('title') or 'Referensi Video'

    progress(55, 'Mengekstrak visual, fase & palet warna…')
    frames = extract_frames(video_path)
    progress(82, 'Menerapkan gaya visual dari video referensi…')
    result = analyze_frames(frames, title=title)
    result['title'] = title
    result['tiktokUrl'] = url

    try:
        os.remove(video_path)
    except Exception:
        pass

    progress(100, 'Gaya visual referensi diterapkan!')
    print('@@RESULT ' + json.dumps(result, ensure_ascii=False), flush=True)


if __name__ == '__main__':
    try:
        main()
    except Fail as e:
        print(f'@@ERROR {e}', file=sys.stderr, flush=True)
        sys.exit(1)
    except Exception as e:
        print(f'@@ERROR {e}', file=sys.stderr, flush=True)
        sys.exit(1)
