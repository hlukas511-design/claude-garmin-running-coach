#!/bin/sh
# Sets up the daily automatic Garmin sync on macOS (launchd) or Linux (systemd user timer, otherwise cron):
# every day at 06:30 and shortly after login; missed runs are caught up. Windows: use windows\setup_task.ps1 instead.
# Option: --dry-run  only shows what would be installed.
. "$(dirname "$0")/../tools/common.sh"
find_uv
DRY=""; [ "$1" = "--dry-run" ] && DRY=1
LABEL="com.claude-garmin-running-coach.sync"

write_file() { # path, content
  if [ -n "$DRY" ]; then printf '\n--- %s ---\n%s\n' "$1" "$2"; else mkdir -p "$(dirname "$1")"; printf '%s\n' "$2" > "$1"; fi
}

if [ "$(uname)" = "Darwin" ]; then
  PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
  esc() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }
  mkdir -p "$PROJECT_DIR/data"
  write_file "$PLIST" "<?xml version=\"1.0\" encoding=\"UTF-8\"?>
<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">
<plist version=\"1.0\">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>$(esc "$UV")</string><string>run</string><string>$(esc "$PROJECT_DIR/garmin_sync.py")</string></array>
  <key>WorkingDirectory</key><string>$(esc "$PROJECT_DIR")</string>
  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>6</integer><key>Minute</key><integer>30</integer></dict>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>$(esc "$PROJECT_DIR/data/scheduler.log")</string>
  <key>StandardErrorPath</key><string>$(esc "$PROJECT_DIR/data/scheduler.log")</string>
</dict>
</plist>"
  if [ -z "$DRY" ]; then
    launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null
    launchctl bootstrap "gui/$(id -u)" "$PLIST" 2>/dev/null || launchctl load -w "$PLIST"
    echo "Daily sync set up (launchd job $LABEL): every day at 06:30 and at login."
    echo "If macOS asks whether uv may access this folder, click Allow."
  fi
elif command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then
  UNIT_DIR="$HOME/.config/systemd/user"
  write_file "$UNIT_DIR/garmin-sync.service" "[Unit]
Description=Garmin sync (claude-garmin-running-coach)

[Service]
Type=oneshot
WorkingDirectory=$PROJECT_DIR
ExecStart=\"$UV\" run \"$PROJECT_DIR/garmin_sync.py\""
  write_file "$UNIT_DIR/garmin-sync.timer" "[Unit]
Description=Daily Garmin sync at 06:30 and 2 minutes after login

[Timer]
OnCalendar=*-*-* 06:30:00
OnStartupSec=2min
Persistent=true

[Install]
WantedBy=timers.target"
  if [ -z "$DRY" ]; then
    systemctl --user daemon-reload && systemctl --user enable --now garmin-sync.timer \
      && echo "Daily sync set up (systemd timer garmin-sync.timer): every day at 06:30 and after login."
  fi
else
  LINE1="30 6 * * * cd \"$PROJECT_DIR\" && \"$UV\" run garmin_sync.py >/dev/null 2>&1 # $LABEL"
  LINE2="@reboot sleep 120 && cd \"$PROJECT_DIR\" && \"$UV\" run garmin_sync.py >/dev/null 2>&1 # $LABEL"
  if [ -n "$DRY" ]; then printf '\n--- crontab ---\n%s\n%s\n' "$LINE1" "$LINE2"
  else
    (crontab -l 2>/dev/null | grep -v "# $LABEL"; echo "$LINE1"; echo "$LINE2") | crontab - \
      && echo "Daily sync set up (cron): every day at 06:30 and after a restart."
  fi
fi
pause
