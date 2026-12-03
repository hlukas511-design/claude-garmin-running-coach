#!/bin/sh
# Sync Garmin data now and show the output. Options: number of days, --full (365 days), --without-fit
. "$(dirname "$0")/../tools/common.sh"
find_uv
"$UV" run garmin_sync.py "$@"
pause
