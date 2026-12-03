#!/bin/sh
# Removes the daily automatic Garmin sync again (macOS/Linux). Windows: windows\remove_task.ps1.
. "$(dirname "$0")/../tools/common.sh"
LABEL="com.claude-garmin-running-coach.sync"
if [ "$(uname)" = "Darwin" ]; then
  PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
  launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || launchctl unload -w "$PLIST" 2>/dev/null
  rm -f "$PLIST"
fi
if command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then
  systemctl --user disable --now garmin-sync.timer 2>/dev/null
  rm -f "$HOME/.config/systemd/user/garmin-sync.service" "$HOME/.config/systemd/user/garmin-sync.timer"
  systemctl --user daemon-reload 2>/dev/null
fi
if command -v crontab >/dev/null 2>&1 && crontab -l 2>/dev/null | grep -q "# $LABEL"; then
  crontab -l 2>/dev/null | grep -v "# $LABEL" | crontab -
fi
echo "Daily sync removed."
pause
