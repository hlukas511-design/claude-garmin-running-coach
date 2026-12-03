# Removes the scheduled task "Garmin Sync" (data is kept).
# Usage: powershell -ExecutionPolicy Bypass -File .\windows\remove_task.ps1
$name = 'Garmin Sync'
if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $name -Confirm:$false
    Write-Host "Task '$name' was removed."
} else {
    Write-Host "Task '$name' does not exist."
}
