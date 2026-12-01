@echo off
REM Backlog Bestiary Studio - gallery + rework studio on http://127.0.0.1:8510
REM Needs the image-generation service (default http://127.0.0.1:8500, override with IMAGE_GEN_URL)
REM for scanning and generating; the gallery itself works without it.
setlocal
cd /d "%~dp0studio"

set "PY="
if exist "D:\dev\uv-python\cpython-3.12-windows-x86_64-none\python.exe" set "PY=D:\dev\uv-python\cpython-3.12-windows-x86_64-none\python.exe"
if not defined PY for /f "delims=" %%p in ('py -3 -c "import sys;print(sys.executable)" 2^>nul') do set "PY=%%p"
if not defined PY (
  echo Could not find Python 3.11+. Install it from python.org or edit PY in this script.
  pause
  exit /b 1
)

if not exist ".venv\Scripts\python.exe" (
  echo Creating virtual environment...
  "%PY%" -m venv .venv
  ".venv\Scripts\python.exe" -m pip install --upgrade pip
  ".venv\Scripts\python.exe" -m pip install -r requirements.txt
)

start "" http://127.0.0.1:8510
".venv\Scripts\python.exe" server.py
endlocal
