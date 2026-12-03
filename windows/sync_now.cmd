@echo off
for %%I in ("%~dp0..") do set "ROOT=%%~fI"
rem Sync Garmin data now and show the output.
rem Optional: windows\sync_now.cmd 60 (days)  /  --full (365 days)  /  --without-fit (no FIT files)
chcp 65001 >nul
cd /d "%ROOT%"
set "UV=%USERPROFILE%\.local\bin\uv.exe"
if not exist "%UV%" set "UV=uv"
"%UV%" run "%ROOT%\garmin_sync.py" %*
echo.
pause
