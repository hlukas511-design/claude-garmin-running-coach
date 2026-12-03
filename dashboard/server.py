# /// script
# requires-python = ">=3.10"
# dependencies = ["fitparse>=1.2"]
# ///
"""Local training dashboard.

Start:  uv run dashboard/server.py            (port 8050 or the next free one)
        uv run dashboard/server.py --port 8060
        uv run dashboard/server.py --open      (also opens the browser)

Binds to 127.0.0.1 only. Reads the data fresh on every API call and never writes
to coach/ or the Garmin files in data/ (only the cache dashboard/.cache/ and the weather/avalanche
archive data/conditions/, one small file per day, and the daily check-ins in data/checkins.json).
GET /api/progress: metrics of all interval sessions; GET /api/conditions[?date=YYYY-MM-DD]: weather + avalanche
report (internet; past days from data/conditions/ or the archives, see conditions.py).
GET /api/session?id=<activity_id> analyses the FIT file of an activity (session analysis, see session.py; needs
fitparse). POST /api/sync runs garmin_sync.py via uv in the background (that one writes data/): only from
127.0.0.1, only one run at a time (otherwise 409), time limit 5 min. GET /api/sync shows the status.
GET /api/checkins and POST /api/checkin (same protection as /api/sync): daily check-in in data/checkins.json.
"""
from __future__ import annotations

import argparse
import atexit
import csv
import json
import os
import re
import shutil
import signal
import socket
import subprocess
import sys
import threading
import time
import webbrowser
from datetime import datetime
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

try:
    import session  # session analysis from FIT files (next to server.py)
except Exception as _e:  # the dashboard also runs without it
    session = None
    SESSION_ERROR = str(_e)
try:
    import conditions  # weather and avalanche report (only internet access)
except Exception:
    conditions = None

APP_ID = "garmin-training-dashboard"
HOST = "127.0.0.1"
DASH_DIR = Path(__file__).resolve().parent
PORT_FILE = DASH_DIR / ".port"

STATIC = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/index.html": ("index.html", "text/html; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
    "/theme.js": ("theme.js", "text/javascript; charset=utf-8"),
    "/vendor/chart.umd.min.js": ("vendor/chart.umd.min.js", "text/javascript; charset=utf-8"),
}

BASE: Path = DASH_DIR.parent  # project folder, can be overridden with --base


# ---------------------------------------------------------------- Reading data

def _number(value: str):
    """CSV cell -> int/float/str/None (empty cells become None)."""
    if value is None:
        return None
    s = value.strip()
    if s == "":
        return None
    try:
        if re.fullmatch(r"-?\d+", s):
            return int(s)
        if re.fullmatch(r"-?\d+\.\d*(e-?\d+)?", s, re.I):
            return float(s)
    except ValueError:
        pass
    return s


# columns that always stay text (e.g. "1:05:00", IDs)
TEXT_COLUMNS = {"date", "type", "name", "duration", "pace_min_km", "hrv_status", "activity_id"}


def read_csv(path: Path) -> dict:
    if not path.is_file():
        return {"ok": False, "error": f"File missing: {path.name}", "data": []}
    try:
        with path.open("r", encoding="utf-8-sig", newline="") as f:
            rows = []
            for raw in csv.DictReader(f):
                row = {}
                for k, v in raw.items():
                    if k is None:
                        continue
                    k = k.strip()
                    row[k] = (v.strip() or None) if (k in TEXT_COLUMNS and v is not None) else _number(v)
                rows.append(row)
        return {"ok": True, "data": rows, "changed": _mtime(path)}
    except Exception as e:  # never crash
        return {"ok": False, "error": f"{path.name} not readable: {e}", "data": []}


def read_json(path: Path) -> dict:
    if not path.is_file():
        return {"ok": False, "error": f"File missing: {path.name}", "data": None}
    try:
        with path.open("r", encoding="utf-8-sig") as f:
            return {"ok": True, "data": json.load(f), "changed": _mtime(path)}
    except Exception as e:
        return {"ok": False, "error": f"{path.name} not readable: {e}", "data": None}


_ZONES_CACHE: dict = {"mtime": None, "data": {}}


def _zone_times(path: Path) -> dict:
    """activity_id -> [seconds in HR zone 1..5] from Garmin's activities.json (hrTimeInZone_N).

    Garmin computes these from the HR samples with the zones set on the watch/in Connect
    (running: lactate-threshold zones, identical to athlete.hr_zones_run in the plan).
    Cached by file modification time – the file is large."""
    try:
        mt = path.stat().st_mtime
    except OSError:
        return {}
    if _ZONES_CACHE["mtime"] == mt:
        return _ZONES_CACHE["data"]
    data = {}
    try:
        with path.open("r", encoding="utf-8-sig") as f:
            for a in json.load(f) or []:
                if not isinstance(a, dict) or a.get("activityId") is None:
                    continue
                z = [a.get(f"hrTimeInZone_{i}") for i in range(1, 6)]
                if any(isinstance(v, (int, float)) and v > 0 for v in z):
                    data[str(a["activityId"])] = [round(float(v), 1) if isinstance(v, (int, float)) else 0.0 for v in z]
    except Exception:
        return _ZONES_CACHE["data"]
    _ZONES_CACHE.update(mtime=mt, data=data)
    return data


def read_activities() -> dict:
    """Activity overview (CSV) plus time in HR zones per activity (field hr_zones_s, seconds Z1–Z5)."""
    res = read_csv(BASE / "data" / "activities_summary.csv")
    if res.get("ok"):
        zones = _zone_times(BASE / "data" / "activities.json")
        for z in res["data"]:
            values = zones.get(str(z.get("activity_id") or ""))
            if values:
                z["hr_zones_s"] = values
    return res


_HRV_CACHE: dict = {"mtime": None, "data": {}}


def _hrv_baseline(path: Path) -> dict:
    """date -> [balancedLow, balancedUpper] of Garmin's HRV baseline (hrv.json). The band moves with the athlete."""
    try:
        mt = path.stat().st_mtime
    except OSError:
        return {}
    if _HRV_CACHE["mtime"] == mt:
        return _HRV_CACHE["data"]
    data = {}
    try:
        with path.open("r", encoding="utf-8-sig") as f:
            for t in json.load(f) or []:
                b = t.get("baseline") if isinstance(t, dict) else None
                if isinstance(b, dict) and isinstance(b.get("balancedLow"), (int, float)) and isinstance(b.get("balancedUpper"), (int, float)):
                    data[str(t.get("calendarDate"))[:10]] = [b["balancedLow"], b["balancedUpper"]]
    except Exception:
        return _HRV_CACHE["data"]
    _HRV_CACHE.update(mtime=mt, data=data)
    return data


def read_days() -> dict:
    """Daily overview (CSV) plus Garmin's HRV baseline band per day (hrv_band_lo / hrv_band_hi)."""
    res = read_csv(BASE / "data" / "days_summary.csv")
    if res.get("ok"):
        band = _hrv_baseline(BASE / "data" / "hrv.json")
        for z in res["data"]:
            b = band.get(str(z.get("date") or "")[:10])
            if b:
                z["hrv_band_lo"], z["hrv_band_hi"] = b
    return res


def _mtime(path: Path) -> str | None:
    try:
        return datetime.fromtimestamp(path.stat().st_mtime).isoformat(timespec="seconds")
    except OSError:
        return None


def status() -> dict:
    data = BASE / "data"
    result = {"ok": True, "app": APP_ID, "server_time": datetime.now().isoformat(timespec="seconds"),
                "last_sync": None, "last_sync_text": None, "files": {}}
    state = data / "last_sync.txt"
    if state.is_file():
        try:
            text = state.read_text(encoding="utf-8-sig")
            result["last_sync_text"] = text.strip()
            m = re.search(r"(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?)", text)
            if m:
                result["last_sync"] = m.group(1).replace(" ", "T")
        except Exception as e:
            result["state_error"] = str(e)
    if not result["last_sync"]:  # Fallback
        sj = read_json(data / ".sync_status.json")
        if sj["ok"] and isinstance(sj["data"], dict):
            result["last_sync"] = sj["data"].get("last_success")
    for name, path in {
        "training_plan.json": BASE / "coach" / "training_plan.json",
        "activities_summary.csv": data / "activities_summary.csv",
        "days_summary.csv": data / "days_summary.csv",
        "last_sync.txt": state,
    }.items():
        result["files"][name] = {"exists": path.is_file(), "changed": _mtime(path)}
    return result


# ---------------------------------------------------------------- Starting the sync

SYNC_LOCK = threading.Lock()
SYNC = {"running": False, "started": None, "finished": None, "exitcode": None, "timeout": False,
        "error_line": None, "output": [], "calendar": None, "calendar_error": None}
CALENDAR_TIMEOUT_S = 180  # workouts to the Garmin calendar (garmin_calendar.py --auto)
SYNC_MAX_LINES = 200
SYNC_TIMEOUT_S = int(os.environ.get("DASHBOARD_SYNC_TIMEOUT", "300"))  # 5 min; changeable via environment for tests only
SYNC_LOCKFILE = Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "garmin_sync.lock"  # from garmin_sync.py


def _time_limit() -> str:
    return f"{SYNC_TIMEOUT_S // 60} min" if SYNC_TIMEOUT_S >= 60 else f"{SYNC_TIMEOUT_S} s"


def _uv() -> str | None:
    """uv from the standard install locations (Windows, macOS, Linux), otherwise from PATH."""
    home = Path(os.environ.get("USERPROFILE", str(Path.home())))
    for candidate in (home / ".local" / "bin" / "uv.exe", Path.home() / ".local" / "bin" / "uv",
                      Path.home() / ".cargo" / "bin" / "uv", Path("/opt/homebrew/bin/uv"), Path("/usr/local/bin/uv")):
        if candidate.is_file():
            return str(candidate)
    return shutil.which("uv")


def _popen_options(flags: int) -> dict:
    """Windows: no console window. macOS/Linux: own process group, so a hanging sync can be stopped completely."""
    return {"creationflags": flags} if sys.platform == "win32" else {"start_new_session": True}


def _sync_line(text: str):
    with SYNC_LOCK:
        SYNC["output"].append(text.rstrip())
        del SYNC["output"][:-SYNC_MAX_LINES]


def _last_log_line() -> str | None:
    """Last non-empty line of data/sync.log (without timestamp)."""
    path = BASE / "data" / "sync.log"
    try:
        with path.open("rb") as f:
            f.seek(0, os.SEEK_END)
            f.seek(max(0, f.tell() - 8192))
            rows = [z.strip() for z in f.read().decode("utf-8", "replace").splitlines() if z.strip()]
    except OSError:
        return None
    if not rows:
        return None
    return re.sub(r"^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\s+", "", rows[-1])


def _kill_tree(proc: subprocess.Popen):
    """uv starts python as a child process – end the whole tree (Windows: taskkill, macOS/Linux: process group)."""
    try:
        if sys.platform == "win32":
            subprocess.run(["taskkill", "/T", "/F", "/PID", str(proc.pid)], capture_output=True,
                           creationflags=subprocess.CREATE_NO_WINDOW, timeout=30)
        else:
            os.killpg(proc.pid, signal.SIGKILL)
    except Exception:
        try:
            proc.kill()
        except Exception:
            pass


def _calendar_run(uv: str, env: dict, flags: int):
    """After a successful sync: training plan as workouts to the Garmin calendar (only when the plan changed)."""
    script = BASE / "garmin_calendar.py"
    if not script.is_file():
        return
    _sync_line("--- Garmin calendar: checking training plan ---")
    result, code = None, None
    try:
        proc = subprocess.Popen([uv, "run", str(script), "--auto"], cwd=str(BASE), stdout=subprocess.PIPE,
                                stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL, env=env, **_popen_options(flags),
                                text=True, encoding="utf-8", errors="replace")
        waker = threading.Timer(CALENDAR_TIMEOUT_S, lambda: _kill_tree(proc))
        waker.daemon = True
        waker.start()
        last = None
        for row in proc.stdout:
            _sync_line(row)
            if row.strip():
                last = row.strip()
            if row.startswith("GARMIN-CALENDAR:"):
                result = row.split(":", 1)[1].strip()
        code = proc.wait()
        waker.cancel()
    except Exception as e:
        last, code = f"could not be started: {e}", -1
    with SYNC_LOCK:
        if code == 0:
            SYNC["calendar"] = result or "done"
        else:
            SYNC["calendar_error"] = result or last or f"Code {code}"


def _sync_run(command: list[str], start: float):
    code, expired = None, threading.Event()
    try:
        env = dict(os.environ, PYTHONIOENCODING="utf-8", PYTHONUTF8="1", DASHBOARD_SYNC="1")  # calendar step: see _calendar_run
        flags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
        proc = subprocess.Popen(command, cwd=str(BASE), stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                stdin=subprocess.DEVNULL, env=env, **_popen_options(flags),
                                text=True, encoding="utf-8", errors="replace")

        def _timeout():
            expired.set()
            _sync_line(f"Time limit of {_time_limit()} exceeded – sync aborted.")
            _kill_tree(proc)

        waker = threading.Timer(SYNC_TIMEOUT_S, _timeout)
        waker.daemon = True
        waker.start()
        for row in proc.stdout:
            _sync_line(row)
        code = proc.wait()
        waker.cancel()
        if expired.is_set():
            code = code if code not in (0, None) else -9
            # the aborted run could no longer remove its lock file.
            try:
                if SYNC_LOCKFILE.is_file() and SYNC_LOCKFILE.stat().st_mtime >= start - 1:
                    SYNC_LOCKFILE.unlink()
            except OSError:
                pass
        if code == 0 and not expired.is_set():
            _calendar_run(command[0], env, flags)
    except Exception as e:
        _sync_line(f"Sync could not be started: {e}")
        code = -1
    finally:
        with SYNC_LOCK:
            text = "\n".join(SYNC["output"])
            error = None
            if expired.is_set():
                error = f"Time limit of {_time_limit()} exceeded – sync aborted"
            elif "another sync is already running" in text.lower():
                error = "Another sync is already running (e.g. the scheduled task)"
            elif code != 0:
                error = _last_log_line() or next((z for z in reversed(SYNC["output"]) if z.strip()), None)
            SYNC.update(running=False, exitcode=code, timeout=expired.is_set(), error_line=error,
                        finished=datetime.now().isoformat(timespec="seconds"))


def sync_status() -> dict:
    with SYNC_LOCK:
        return {"ok": True, **SYNC, "output": list(SYNC["output"][-40:])}


def start_sync() -> tuple[int, dict]:
    """-> (HTTP code, response). 409 if a run is already active."""
    script = BASE / "garmin_sync.py"
    if not script.is_file():
        return 500, {"ok": False, "error": f"Script missing: {script.name}"}
    uv = _uv()
    if not uv:
        return 500, {"ok": False, "error": "uv not found"}
    with SYNC_LOCK:
        if SYNC["running"]:
            return 409, {"ok": False, "running": True, "rejected": True,
                         "error": "A sync is already running", "started": SYNC["started"]}
        start = time.time()
        SYNC.update(running=True, started=datetime.now().isoformat(timespec="seconds"), finished=None,
                    exitcode=None, timeout=False, error_line=None, output=[], calendar=None, calendar_error=None)
        # same call as windows\sync_now.cmd: uv run garmin_sync.py in the project folder
        threading.Thread(target=_sync_run, args=([uv, "run", str(script)], start), daemon=True).start()
    return 202, {"ok": True, **{k: v for k, v in SYNC.items() if k != "output"}, "output": []}


def _progress():
    if session is None:
        return {"ok": False, "error": f"Analysis not available: {SESSION_ERROR}"}
    return session.progress(BASE)


def _conditions(day: str | None = None):
    if conditions is None:
        return {"ok": False, "error": "Module conditions.py missing"}
    return conditions.conditions_for(day)


# ---------------------------------------------------------------- Daily check-in (data/checkins.json)
CHECKIN_FIELDS = {"legs": (0, 10), "rpe": (1, 10), "motivation": (0, 10), "stress": (0, 10), "niggle": (0, 10)}
CHECKIN_LOCK = threading.Lock()


def _checkin_file() -> Path:
    return BASE / "data" / "checkins.json"


def read_checkins() -> dict:
    r = read_json(_checkin_file())
    if not r.get("ok"):
        return {"ok": True, "data": []}  # no check-ins yet
    return {"ok": True, "data": r["data"] if isinstance(r["data"], list) else [], "changed": r.get("changed")}


def save_checkin(entry: dict) -> tuple[int, dict]:
    """One entry per day: {date, legs, rpe, motivation, stress, niggle, niggle_where, note, saved}. Empty = not set."""
    day = str(entry.get("date") or "")
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", day) or day > datetime.now().strftime("%Y-%m-%d"):
        return 400, {"ok": False, "error": "invalid date (no future days)"}
    clean = {"date": day}
    for k, (lo, hi) in CHECKIN_FIELDS.items():
        v = entry.get(k)
        if v is None or v == "":
            continue
        if not isinstance(v, (int, float)) or isinstance(v, bool) or not lo <= v <= hi:
            return 400, {"ok": False, "error": f"{k} must be {lo}–{hi}"}
        clean[k] = int(v)
    for k, n in (("niggle_where", 60), ("note", 300)):
        v = str(entry.get(k) or "").strip()
        if v:
            clean[k] = v[:n]
    clean["saved"] = datetime.now().isoformat(timespec="minutes")
    with CHECKIN_LOCK:
        rows = [x for x in read_checkins()["data"] if isinstance(x, dict) and x.get("date") != day]
        if len(clean) > 2:  # something entered; otherwise the day is removed
            rows.append(clean)
        rows.sort(key=lambda x: x.get("date", ""))
        f = _checkin_file()
        f.parent.mkdir(parents=True, exist_ok=True)
        tmp = f.with_suffix(".tmp")
        tmp.write_text(json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf-8")
        os.replace(tmp, f)
    return 200, {"ok": True, "entry": clean if len(clean) > 2 else None}


API = {
    "/api/checkins": read_checkins,
    "/api/progress": _progress,
    "/api/conditions": _conditions,
    "/api/plan": lambda: read_json(BASE / "coach" / "training_plan.json"),
    "/api/activities": read_activities,
    "/api/days": read_days,
    "/api/status": status,
    "/api/sync": sync_status,
}


# ---------------------------------------------------------------- HTTP

class Handler(BaseHTTPRequestHandler):
    server_version = "TrainingDashboard/1.0"

    def log_message(self, fmt, *args):  # short log in the console window
        sys.stderr.write("%s  %s\n" % (datetime.now().strftime("%H:%M:%S"), fmt % args))

    def _send(self, code: int, body: bytes, ctype: str):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy",
                         "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self'")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def do_HEAD(self):
        self.do_GET()

    def do_POST(self):
        path = self.path.split("?", 1)[0].split("#", 1)[0]
        if path not in ("/api/sync", "/api/checkin"):
            return self._send(404, "Not found".encode("utf-8"), "text/plain; charset=utf-8")
        # Only from this computer. Protection against other websites: the custom header forces a
        # CORS preflight that this server never allows; additionally check Host and Origin.
        port = self.server.server_address[1]
        allowed = {f"127.0.0.1:{port}", f"localhost:{port}"}
        origin = self.headers.get("Origin")
        if (self.client_address[0] != "127.0.0.1" or self.headers.get("X-Dashboard") != "1"
                or self.headers.get("Host") not in allowed
                or (origin and origin.split("//", 1)[-1] not in allowed)):
            return self._send(403, "Forbidden".encode("utf-8"), "text/plain; charset=utf-8")
        try:
            if path == "/api/checkin":
                size = int(self.headers.get("Content-Length") or 0)
                if not 0 < size <= 4096:
                    raise ValueError("invalid request size")
                code, data = save_checkin(json.loads(self.rfile.read(size).decode("utf-8")))
            else:
                code, data = start_sync()
        except Exception as e:
            code, data = 500, {"ok": False, "error": str(e)}
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self._send(code, body, "application/json; charset=utf-8")

    def do_GET(self):
        path = self.path.split("?", 1)[0].split("#", 1)[0]
        if path == "/api/session":
            aid = (parse_qs(urlsplit(self.path).query).get("id") or [""])[0]
            if not re.fullmatch(r"\d{1,20}", aid):
                data = {"ok": False, "error": "invalid activity ID"}
            elif session is None:
                data = {"ok": False, "error": f"Analysis not available: {SESSION_ERROR}"}
            else:
                try:
                    data = session.evaluation(BASE, aid)
                except Exception as e:
                    data = {"ok": False, "error": f"Analysis failed: {e}"}
            body = json.dumps(data, ensure_ascii=False).encode("utf-8")
            return self._send(200, body, "application/json; charset=utf-8")
        if path == "/api/conditions":
            day = (parse_qs(urlsplit(self.path).query).get("date") or [""])[0]
            if day and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", day):
                data = {"ok": False, "error": "invalid date"}
            else:
                try:
                    data = _conditions(day or None)
                except Exception as e:
                    data = {"ok": False, "error": str(e)}
            body = json.dumps(data, ensure_ascii=False).encode("utf-8")
            return self._send(200, body, "application/json; charset=utf-8")
        if path in API:
            try:
                data = API[path]()
            except Exception as e:
                data = {"ok": False, "error": str(e)}
            body = json.dumps(data, ensure_ascii=False).encode("utf-8")
            return self._send(200, body, "application/json; charset=utf-8")
        if path in STATIC:
            file, ctype = STATIC[path]
            try:
                body = (DASH_DIR / file).read_bytes()
            except OSError:
                return self._send(404, b"File missing", "text/plain; charset=utf-8")
            return self._send(200, body, ctype)
        if path == "/favicon.ico":
            return self._send(204, b"", "image/x-icon")
        self._send(404, "Not found".encode("utf-8"), "text/plain; charset=utf-8")


class Server(ThreadingHTTPServer):
    # On Windows SO_REUSEADDR would silently share a port that is in use.
    allow_reuse_address = False
    daemon_threads = True

    def server_bind(self):
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def start_server(port_wanted: int, attempts: int = 20) -> Server:
    latest = None
    for port in range(port_wanted, port_wanted + attempts):
        try:
            return Server((HOST, port), Handler)
        except OSError as e:
            latest = e
            print(f"Port {port} in use, trying {port + 1} ...")
    raise SystemExit(f"No free port found from {port_wanted}: {latest}")


def _remove_port_file(port: int):
    try:
        if PORT_FILE.is_file() and PORT_FILE.read_text().strip() == str(port):
            PORT_FILE.unlink()
    except OSError:
        pass


def main():
    global BASE
    ap = argparse.ArgumentParser(description="Local training dashboard")
    ap.add_argument("--port", type=int, default=int(os.environ.get("DASHBOARD_PORT", "8050")))
    ap.add_argument("--base", type=Path, default=None, help="project folder with data/ and coach/ (default: parent folder)")
    ap.add_argument("--open", action="store_true", help="open the browser")
    ap.add_argument("--no-port-file", action="store_true", help="do not write dashboard/.port (for tests)")
    args = ap.parse_args()
    if args.base:
        BASE = args.base.resolve()

    if conditions is not None:  # weather/avalanche archive next to the Garmin data
        conditions.set_store(BASE / "data" / "conditions")
    if session is not None:  # keep analyses and pre-compute all runs in the background
        session.cache_file(DASH_DIR / ".cache" / "sessions.json")
        threading.Thread(target=session.precompute, args=(BASE,), daemon=True).start()
    httpd = start_server(args.port)
    port = httpd.server_address[1]
    url = f"http://{HOST}:{port}/"
    if not args.no_port_file:
        try:
            PORT_FILE.write_text(str(port), encoding="ascii")
            atexit.register(_remove_port_file, port)
        except OSError:
            pass
    try:
        os.system("")  # enables ANSI on Windows, harmless otherwise
        if sys.platform == "win32":
            os.system(f"title Training dashboard ({port})")
    except Exception:
        pass
    print(f"Training dashboard running at {url}")
    print(f"Data folder: {BASE}")
    print("To stop: close this window or press Ctrl+C." if sys.platform == "win32"
          else "To stop: mac-linux/stop_dashboard.command or Ctrl+C.")
    if args.open:
        threading.Timer(0.5, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()
        if not args.no_port_file:
            _remove_port_file(port)


if __name__ == "__main__":
    main()
