# Pasang Lyric Video Studio ke sebuah folder (Windows PowerShell)
#   powershell -ExecutionPolicy Bypass -File scripts\setup.ps1 -Target "D:\VideoLirik"
param([Parameter(Mandatory = $true)][string]$Target, [string]$Python = "")
$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $PSScriptRoot
New-Item -ItemType Directory -Force $Target | Out-Null
Copy-Item -Recurse -Force (Join-Path $here "template\*") $Target
Set-Location $Target
npm install
if (-not $Python) {
  foreach ($c in @("py -3.12", "py -3.11", "py -3", "python")) {
    $parts = $c.Split(" ")
    try { & $parts[0] $parts[1..9] -c "import sys; assert (3,9) <= sys.version_info[:2] <= (3,12)" 2>$null; if ($LASTEXITCODE -eq 0) { $Python = $c; break } } catch {}
  }
}
if (-not $Python) { Write-Warning "Python 3.9-3.12 tidak ditemukan. Pasang Python 3.12 lalu jalankan: py -3.12 -m pip install -r studio\requirements.txt"; exit 1 }
$parts = $Python.Split(" ")
& $parts[0] $parts[1..9] -m pip install -r studio\requirements.txt
node studio/cli.mjs env
Write-Host "`nSelesai. Jalankan studio:  npm run studio  ->  http://localhost:5180" -ForegroundColor Green
