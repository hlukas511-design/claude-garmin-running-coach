@echo off
for %%I in ("%~dp0..") do set "ROOT=%%~fI"
rem Puts the sessions from coach\training_plan.json into the Garmin Connect calendar.
rem Optional: windows\garmin_calendar.cmd --test   /   windows\garmin_calendar.cmd --remove (delete upcoming coach workouts)
chcp 65001 >nul
cd /d "%ROOT%"
set "UV=%USERPROFILE%\.local\bin\uv.exe"
if not exist "%UV%" set "UV=uv"
"%UV%" run "%ROOT%\garmin_calendar.py" %*
echo.
pause
