# Sets up the scheduled task "Garmin Sync" (no admin rights, for the logged-in user).
# Daily 06:30 + at logon (2 min delay), missed starts are caught up,
# also runs on battery, without a visible window (uvw.exe = windowless uv).
# Usage: powershell -ExecutionPolicy Bypass -File .\windows\setup_task.ps1
$ErrorActionPreference = 'Stop'
$name   = 'Garmin Sync'
$dir    = Split-Path -Parent $PSScriptRoot  # project folder (this script lives in windows\)
$script = Join-Path $dir 'garmin_sync.py'
$uvw    = Join-Path $env:USERPROFILE '.local\bin\uvw.exe'
$user   = "$env:USERDOMAIN\$env:USERNAME"

if (-not (Test-Path $uvw))    { throw "uvw.exe not found: $uvw" }
if (-not (Test-Path $script)) { throw "garmin_sync.py not found: $script" }

$action = New-ScheduledTaskAction -Execute $uvw -Argument ('run "{0}"' -f $script) -WorkingDirectory $dir

$daily = New-ScheduledTaskTrigger -Daily -At '06:30'
$logon = New-ScheduledTaskTrigger -AtLogOn -User $user
$logon.Delay = 'PT2M'

$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 2) -MultipleInstances IgnoreNew

$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $name -Action $action -Trigger @($daily, $logon) `
    -Settings $settings -Principal $principal -Force `
    -Description 'Syncs Garmin data into the data folder (garmin_sync.py).' | Out-Null

Write-Host "Task '$name' set up."
