#!/bin/sh
# Puts the sessions from coach/training_plan.json into the Garmin Connect calendar. Options: --test, --remove
. "$(dirname "$0")/../tools/common.sh"
find_uv
"$UV" run garmin_calendar.py "$@"
pause
