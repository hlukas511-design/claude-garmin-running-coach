#!/bin/sh
# Checks (read-only) whether workouts can be created via the Garmin Personal API.
. "$(dirname "$0")/../tools/common.sh"
find_uv
"$UV" run tools/check_workout_api.py
pause
