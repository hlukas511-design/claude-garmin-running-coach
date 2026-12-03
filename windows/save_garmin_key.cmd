@echo off
for %%I in ("%~dp0..") do set "ROOT=%%~fI"
rem Saves your Garmin Connect Personal API key on this computer (hidden input, outside this folder).
chcp 65001 >nul
cd /d "%ROOT%"
set "UV=%USERPROFILE%\.local\bin\uv.exe"
if not exist "%UV%" set "UV=uv"
"%UV%" run "%ROOT%\tools\save_garmin_key.py"
echo.
pause
