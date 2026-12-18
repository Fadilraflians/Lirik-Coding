#!/usr/bin/env bash
# Pasang Lyric Video Studio ke sebuah folder (macOS / Linux)
#   bash scripts/setup.sh ~/VideoLirik
set -euo pipefail
TARGET="${1:?folder tujuan}"
HERE="$(cd "$(dirname "$0")/.." && pwd)"
mkdir -p "$TARGET"
cp -R "$HERE/template/." "$TARGET/"
cd "$TARGET"
npm install
PY="${LYRIC_PYTHON:-$(command -v python3.12 || command -v python3.11 || command -v python3)}"
"$PY" -m pip install -r studio/requirements.txt
node studio/cli.mjs env
echo; echo "Selesai. Jalankan studio:  npm run studio  ->  http://localhost:5180"
