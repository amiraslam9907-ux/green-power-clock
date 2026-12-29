@echo off
rem Shows the app in your PC browser. Close this window to stop it.
cd /d "%~dp0"
start "" http://127.0.0.1:8020/
"..\JobFinder\.venv\Scripts\python.exe" -m http.server 8020 --bind 127.0.0.1
if errorlevel 1 pause
