@echo off
rem Saves your Garmin Connect Personal API key on this computer (hidden input, outside this folder).
chcp 65001 >nul
cd /d "%~dp0"
set "UV=%USERPROFILE%\.local\bin\uv.exe"
if not exist "%UV%" set "UV=uv"
"%UV%" run "%~dp0tools\save_garmin_key.py"
echo.
pause
