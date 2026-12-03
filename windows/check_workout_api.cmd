@echo off
for %%I in ("%~dp0..") do set "ROOT=%%~fI"
rem Checks (read-only) whether workouts can be created via the Garmin Personal API.
chcp 65001 >nul
cd /d "%ROOT%"
set "UV=%USERPROFILE%\.local\bin\uv.exe"
if not exist "%UV%" set "UV=uv"
"%UV%" run "%ROOT%\tools\check_workout_api.py"
echo.
pause
