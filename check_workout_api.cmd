@echo off
rem Checks (read-only) whether workouts can be created via the Garmin Personal API.
chcp 65001 >nul
cd /d "%~dp0"
set "UV=%USERPROFILE%\.local\bin\uv.exe"
if not exist "%UV%" set "UV=uv"
"%UV%" run "%~dp0tools\check_workout_api.py"
echo.
pause
