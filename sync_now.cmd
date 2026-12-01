@echo off
rem Sync Garmin data now and show the output.
rem Optional: sync_now.cmd 60 (days)  /  sync_now.cmd --full (365 days)  /  sync_now.cmd --without-fit (no FIT files)
chcp 65001 >nul
cd /d "%~dp0"
set "UV=%USERPROFILE%\.local\bin\uv.exe"
if not exist "%UV%" set "UV=uv"
"%UV%" run "%~dp0garmin_sync.py" %*
echo.
pause
