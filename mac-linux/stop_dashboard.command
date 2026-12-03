#!/bin/sh
# Stops the training dashboard that runs in the background (macOS/Linux).
. "$(dirname "$0")/../tools/common.sh"
if pkill -f "dashboard/server.py" 2>/dev/null; then echo "Dashboard stopped."; else echo "The dashboard was not running."; fi
rm -f dashboard/.port
pause
