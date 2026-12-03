#!/bin/sh
# Saves your Garmin Connect Personal API key on this computer (hidden input, outside this folder).
. "$(dirname "$0")/../tools/common.sh"
find_uv
"$UV" run tools/save_garmin_key.py
pause
