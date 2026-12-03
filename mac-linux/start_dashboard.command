#!/bin/sh
# Starts the training dashboard (if not running yet) and opens the browser. macOS: double-click. Linux: ./mac-linux/start_dashboard.command
. "$(dirname "$0")/../tools/common.sh"
find_uv
PORT_FILE="dashboard/.port"

running() {
  [ -f "$PORT_FILE" ] || return 1
  PORT="$(cat "$PORT_FILE")"
  http_get "http://127.0.0.1:$PORT/api/status" | grep -q "garmin-training-dashboard"
}

if running; then
  open_url "http://127.0.0.1:$PORT/"
  exit 0
fi
rm -f "$PORT_FILE"
echo "Starting training dashboard ..."
nohup "$UV" run dashboard/server.py >> dashboard/server.log 2>&1 &
i=0
while [ $i -lt 60 ]; do
  sleep 1
  i=$((i + 1))
  if running; then
    open_url "http://127.0.0.1:$PORT/"
    echo "Running at http://127.0.0.1:$PORT/ – it keeps running in the background."
    echo "To stop it: mac-linux/stop_dashboard.command"
    exit 0
  fi
done
echo "The server did not respond in time – see dashboard/server.log"
pause
exit 1
