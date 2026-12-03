# Shared helpers for the macOS/Linux launchers (mac-linux/*.command). Sourced, not run directly.
# The launchers live in mac-linux/, the project folder is one level up.
cd "$(dirname "$0")/.." || exit 1
PROJECT_DIR="$(pwd)"

pause() {
  if [ -t 0 ]; then printf '\nPress Enter to close this window.'; read -r _; fi
}

find_uv() {
  UV="$(command -v uv 2>/dev/null)"
  for c in "$HOME/.local/bin/uv" "$HOME/.cargo/bin/uv" /opt/homebrew/bin/uv /usr/local/bin/uv; do
    if [ -z "$UV" ] && [ -x "$c" ]; then UV="$c"; fi
  done
  if [ -z "$UV" ]; then
    echo "uv is not installed yet. Open a terminal and run:"
    echo "  curl -LsSf https://astral.sh/uv/install.sh | sh"
    echo "Then start this again."
    pause
    exit 1
  fi
}

open_url() {
  if [ "$(uname)" = "Darwin" ]; then open "$1"
  elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$1" >/dev/null 2>&1 &
  else echo "Open $1 in your browser."
  fi
}

http_get() {
  if command -v curl >/dev/null 2>&1; then curl -s -m 2 "$1"
  elif command -v wget >/dev/null 2>&1; then wget -q -T 2 -O - "$1"
  fi
}
