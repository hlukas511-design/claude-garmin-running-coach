@echo off
rem Puts the sessions from coach\training_plan.json into the Garmin Connect calendar.
rem Optional: garmin_calendar.cmd --test   /   garmin_calendar.cmd --remove (delete upcoming coach workouts)
chcp 65001 >nul
cd /d "%~dp0"
set "UV=%USERPROFILE%\.local\bin\uv.exe"
if not exist "%UV%" set "UV=uv"
"%UV%" run "%~dp0garmin_calendar.py" %*
echo.
pause
