@echo off
rem Checks (read-only) whether workouts can be created via the Garmin Personal API.
chcp 65001 >nul
cd /d "%~dp0"
"%USERPROFILE%\.local\bin\uv.exe" run "%~dp0tools\check_workout_api.py"
echo.
pause
