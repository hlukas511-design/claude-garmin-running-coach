"""Saves your Garmin Connect Personal API key on this computer (hidden input, never shown or sent anywhere).

Double-click windows\save_garmin_key.cmd (Windows) or mac-linux/save_garmin_key.command (macOS/Linux), or run:  uv run tools/save_garmin_key.py

The key is written to ~/.config/garmin/connect-personal-api-key – outside this project folder, so it can
never end up in git. garmin_sync.py and garmin_mcp.py read it from there automatically.
Create the key on Garmin's "Personal API Key" page while logged in to Garmin Connect (it is shown only once).
"""
from __future__ import annotations

import os
import stat
import sys
from getpass import getpass
from pathlib import Path

KEY_FILE = Path.home() / ".config" / "garmin" / "connect-personal-api-key"


def main() -> int:
    print("Save your Garmin Connect Personal API key")
    print(f"It will be stored in {KEY_FILE} (outside the project folder).")
    if KEY_FILE.exists():
        answer = input("A key is already saved. Replace it? [y/N] ").strip().lower()
        if answer not in ("y", "yes"):
            print("Nothing changed.")
            return 0
    key = getpass("Paste the key and press Enter (input stays hidden): ").strip()
    if len(key) < 10:
        print("That does not look like a key – nothing was saved.")
        return 1
    KEY_FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp = KEY_FILE.with_suffix(".tmp")
    tmp.write_text(key, encoding="utf-8")
    try:
        os.chmod(tmp, stat.S_IRUSR | stat.S_IWUSR)  # only readable for you (where the system supports it)
    except OSError:
        pass
    os.replace(tmp, KEY_FILE)
    print("Saved. You can now run sync_now (.cmd on Windows, .command on macOS/Linux) to load your Garmin data.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
