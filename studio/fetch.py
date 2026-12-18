"""Lyric Video Studio — ambil audio dari link (YouTube, TikTok, SoundCloud, dll.) lalu ubah jadi MP3.

Pemakaian:
    python studio/fetch.py <url> <folder-keluaran>

Mencetak  @@PROGRESS <persen> <pesan>  selama proses dan  @@RESULT <json>  di akhir:
    {"file": ".../audio.mp3", "title": "...", "artist": "...", "duration": 215.3, "source": "youtube"}

Gunakan hanya untuk audio yang boleh kamu pakai (milik sendiri, berlisensi, atau izin pemilik).
"""
import sys, os, json, re, shutil, subprocess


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


def clean(s):
    return re.sub(r'\s+', ' ', str(s or '')).strip()


def main():
    if len(sys.argv) < 3:
        raise Fail('pemakaian: fetch.py <url> <folder>')
    url, out = sys.argv[1], os.path.abspath(sys.argv[2])
    if not re.match(r'^https?://', url):
        raise Fail('Link harus diawali http:// atau https://')
    os.makedirs(out, exist_ok=True)
    try:
        import yt_dlp
    except ImportError:
        raise Fail('yt-dlp belum terpasang. Jalankan: pip install "yt-dlp[default]"')

    progress(2, 'Membaca link…')
    state = {'last': -1}

    def hook(d):
        if d.get('status') == 'downloading':
            tot = d.get('total_bytes') or d.get('total_bytes_estimate') or 0
            got = d.get('downloaded_bytes') or 0
            pct = 5 + (got / tot * 80 if tot else 0)
            if int(pct) != state['last']:
                state['last'] = int(pct)
                mb = got / 1048576
                progress(pct, f'Mengunduh audio… {mb:.1f} MB')
        elif d.get('status') == 'finished':
            progress(86, 'Unduhan selesai')

    argv = [
        '-f', 'bestaudio/best',
        '--no-playlist',
        '--js-runtimes', 'node',
        '-o', os.path.join(out, 'download.%(ext)s'),
        '--quiet', '--no-warnings', '--no-progress',
        url,
    ]
    try:
        _, _, urls, ydl_opts = yt_dlp.parse_options(argv)
    except Exception:  # yt-dlp lama tanpa --js-runtimes
        argv = [a for a in argv if a not in ('--js-runtimes', 'node')]
        _, _, urls, ydl_opts = yt_dlp.parse_options(argv)
    ydl_opts['progress_hooks'] = [hook]
    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(urls[0], download=True)
    except Exception as e:
        msg = re.sub(r'\x1b\[[0-9;]*m', '', str(e)).replace('ERROR: ', '')
        if 'Unsupported URL' in msg:
            raise Fail('Link ini tidak didukung. Coba link video YouTube, TikTok, SoundCloud, Instagram, dll.')
        if re.search(r'private|login|sign in|confirm your age', msg, re.I):
            raise Fail('Video ini privat / butuh login / dibatasi umur, jadi tidak bisa diambil. Coba link lain atau unggah file.')
        if re.search(r'unavailable|not available|removed|404', msg, re.I):
            raise Fail('Video tidak tersedia (dihapus atau diblokir di wilayahmu).')
        raise Fail(f'Gagal mengambil link: {msg[:260]}')
    if not info:
        raise Fail('Tidak ada audio yang bisa diambil dari link ini.')
    if info.get('_type') == 'playlist' and info.get('entries'):
        info = info['entries'][0]
    src = None
    for rd in info.get('requested_downloads') or []:
        if rd.get('filepath') and os.path.exists(rd['filepath']):
            src = rd['filepath']
    if not src:
        cands = [f for f in os.listdir(out) if f.startswith('download.')]
        if not cands:
            raise Fail('File audio tidak ditemukan setelah diunduh')
        src = os.path.join(out, cands[0])

    progress(90, 'Mengubah ke MP3…')
    mp3 = os.path.join(out, 'audio.mp3')
    subprocess.run([ffmpeg_bin(), '-y', '-loglevel', 'error', '-i', src, '-vn', '-ac', '2', '-ar', '44100', '-codec:a', 'libmp3lame', '-b:a', '192k', mp3], check=True)
    try:
        os.remove(src)
    except OSError:
        pass

    title = clean(info.get('track') or info.get('title'))
    artist = clean(info.get('artist') or info.get('creator') or info.get('uploader') or info.get('channel'))
    artist = re.sub(r'\s*-\s*Topic$|VEVO$', '', artist).strip()
    # "Penyanyi - Judul (Official Video)" di judul YouTube
    if not info.get('track'):
        title = re.sub(r'\s*[\[(](official|lyric|lyrics|audio|video|music video|mv|hd|4k|visualizer)[^)\]]*[\])]', '', title, flags=re.I).strip()
        m = re.split(r'\s+[-–—]\s+', title, maxsplit=1)
        if len(m) == 2:
            artist, title = m[0].strip(), m[1].strip()
    res = {
        'file': mp3,
        'title': title,
        'artist': artist,
        'duration': info.get('duration'),
        'source': info.get('extractor_key') or info.get('extractor'),
        'webpage': info.get('webpage_url') or url,
    }
    progress(100, 'Siap')
    print('@@RESULT ' + json.dumps(res, ensure_ascii=False), flush=True)


if __name__ == '__main__':
    try:
        main()
    except (Fail, SystemExit) as e:
        if isinstance(e, SystemExit) and not isinstance(e.code, str):
            raise
        print(f'@@ERROR {e if isinstance(e, Fail) else e.code}', flush=True)
        sys.exit(1)
    except Exception as e:
        print(f'@@ERROR Terjadi kesalahan: {e}', flush=True)
        sys.exit(1)
