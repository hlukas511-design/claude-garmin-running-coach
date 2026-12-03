@echo off
for %%I in ("%~dp0..") do set "ROOT=%%~fI"
rem Starts the training dashboard (if not running yet) and opens the browser.
setlocal
set "DASH=%ROOT%\dashboard"
set "UV=%USERPROFILE%\.local\bin\uv.exe"
if not exist "%UV%" set "UV=uv"
set "PORT="

rem --- Is the server already running? (port is in dashboard\.port)
if not exist "%DASH%\.port" goto start
set /p PORT=<"%DASH%\.port"
call :check
if not errorlevel 1 goto open

:start
del "%DASH%\.port" >nul 2>&1
echo Starting training dashboard ...
start "Training dashboard" /min "%UV%" run "%DASH%\server.py"

rem --- wait up to 60 s for the server to respond
set /a N=0
:wait
ping -n 2 127.0.0.1 >nul
set /a N+=1
if exist "%DASH%\.port" (
  set /p PORT=<"%DASH%\.port"
) else (
  goto proceed
)
call :check
if not errorlevel 1 goto open
:proceed
if %N% LSS 60 goto wait
echo The server did not respond in time. Please check the minimised window "Training dashboard".
pause
exit /b 1

:open
start "" "http://127.0.0.1:%PORT%/"
exit /b 0

:check
curl.exe -s -m 2 "http://127.0.0.1:%PORT%/api/status" 2>nul | find "garmin-training-dashboard" >nul
exit /b %errorlevel%
