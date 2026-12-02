@echo off
setlocal
cd /d "%~dp0"
title Gesture FX

rem 1) Node.js: tiny local server (models stay cached, camera permission is remembered)
where node >nul 2>nul
if not errorlevel 1 (
  node serve.js
  goto :eof
)

rem 2) Python as a fallback server
python --version >nul 2>nul
if not errorlevel 1 (
  start "Gesture FX server" /min python -m http.server 5173 --bind 127.0.0.1
  timeout /t 2 /nobreak >nul
  start "" "http://127.0.0.1:5173/"
  echo Server jalan di jendela terpisah. Tutup jendela itu untuk berhenti.
  goto :eof
)

rem 3) No server available: open the file directly (still works, models re-download each time)
echo Node.js / Python tidak ditemukan, membuka index.html langsung...
start "" "%~dp0index.html"
