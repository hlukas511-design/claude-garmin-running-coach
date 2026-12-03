# /// script
# requires-python = ">=3.12"
# dependencies = ["garmin-connect-personal-api-python"]
# ///
"""
Keeps your Garmin data up to date locally (official Garmin Connect Personal API).

Usage:
  uv run garmin_sync.py              automatic: first run 365 days, afterwards the
                                     last 14 days (more if the last run was longer
                                     ago) and merge with the existing data
  uv run garmin_sync.py 60           reload the last 60 days
  uv run garmin_sync.py --full       reload 365 days
  uv run garmin_sync.py --without-fit   do not download FIT files

All files go to the subfolder "data" (see data/README.md).
Output is also appended to data/sync.log.
"""
from __future__ import annotations

import csv
import json
import os
import shutil
import subprocess
import sys
import time
from datetime import date, datetime, timedelta
from pathlib import Path

from garmin_personal_api import (
    GarminPersonalApiClient,
    HttpError,
    PersonalApiAuthenticator,
    resolve_api_key,
)

# ---------------------------------------------------------------- Settings
FULL_DAYS = 365          # first run / --full
INCREMENT_DAYS = 14      # normal runs
CHUNK = 28               # depending on the endpoint Garmin allows max. 28–31 days per request
LOG_MAX = 500_000        # sync.log is limited to about this size (bytes)

BASE = Path(__file__).resolve().parent
OUT = BASE / "data"
FIT_DIR = OUT / "fit"
LOG_FILE = OUT / "sync.log"
STATUS_FILE = OUT / ".sync_status.json"
LOCK_FILE = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "garmin_sync.lock"

# data set -> (client method, key field for duplicates)
DAILY = {
    "sleep":       ("get_daily_sleep_summaries", "calendarDate"),
    "hrv":          ("get_daily_hrv_summaries", "calendarDate"),
    "body_battery": ("get_daily_body_battery", "date"),
    "daily_values":   ("get_daily_summaries", "calendarDate"),
    "stress":       ("get_daily_stress", "calendarDate"),
    "weight":      ("get_weight_measurements", "summaryDate"),
}
# wrappers in which Garmin packs the actual daily entries
WRAPPERS = ("hrvSummaries", "data", "dailyWeightSummaries")
FOOT_SPORTS = ("running", "walking", "hiking", "trail", "treadmill", "track")


# ---------------------------------------------------------------- Logging
class Log:
    def __init__(self) -> None:
        OUT.mkdir(exist_ok=True)
        self._trim()
        self.f = open(LOG_FILE, "a", encoding="utf-8")
        self.warnings = 0
        self.con = sys.stdout  # possibly None when started without a window
        if self.con is not None:
            try:
                self.con.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass

    def __call__(self, msg: str = "", warn: bool = False) -> None:
        if warn:
            self.warnings += 1
            msg = "WARNING: " + msg
        line = f"{datetime.now():%Y-%m-%d %H:%M:%S}  {msg}"
        self.f.write(line + "\n")
        self.f.flush()
        if self.con is not None:
            try:
                print(msg, file=self.con, flush=True)
            except Exception:
                pass

    @staticmethod
    def _trim() -> None:
        """Keeps sync.log at about LOG_MAX bytes by removing the older half."""
        try:
            if LOG_FILE.exists() and LOG_FILE.stat().st_size > LOG_MAX:
                data = LOG_FILE.read_bytes()[-LOG_MAX // 2:]
                nl = data.find(b"\n")
                LOG_FILE.write_bytes(b"[... older entries removed ...]\n" + data[nl + 1:])
        except OSError:
            pass


log: Log  # set in main()


# ---------------------------------------------------------------- Files
def write_atomic(path: Path, text: str) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(text, encoding="utf-8", newline="")
    for i in range(10):  # OneDrive sometimes holds files briefly
        try:
            os.replace(tmp, path)
            return
        except PermissionError:
            if i == 0:
                log(f"    {path.name} is locked (OneDrive?), waiting ...")
            time.sleep(1 + i)
    os.replace(tmp, path)


def save_json(name: str, data) -> None:
    write_atomic(OUT / f"{name}.json", json.dumps(data, ensure_ascii=False, indent=1))


def load_json(name: str, default):
    p = OUT / f"{name}.json"
    if not p.exists():
        return default
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as e:
        log(f"{p.name} not readable ({e}); file is backed up and rebuilt", warn=True)
        p.replace(p.with_suffix(f".broken-{datetime.now():%Y%m%d%H%M%S}.json"))
        return default


def flatten(res) -> list:
    """Garmin responses (also old, nested files) to a flat list of entries."""
    if res is None:
        return []
    items = res if isinstance(res, list) else [res]
    out = []
    for it in items:
        if isinstance(it, dict):
            shell = next((k for k in WRAPPERS if isinstance(it.get(k), list)), None)
            if shell:
                out.extend(x for x in it[shell] if isinstance(x, dict))
                continue
        if isinstance(it, list):
            out.extend(flatten(it))
        elif isinstance(it, dict) and it:
            out.append(it)
    return out


def merge(old: list, new: list, key: str, sort_key: str | None = None) -> list:
    """New entries replace old ones with the same key; nothing is lost."""
    by = {}
    for e in flatten(old) + flatten(new):
        k = e.get(key)
        if k is not None:
            by[str(k)] = e
    return sorted(by.values(), key=lambda e: str(e.get(sort_key or key) or ""))


# ---------------------------------------------------------------- API
class Api:
    """Client wrapper: 401 -> renew token, 429/5xx/network -> wait and retry."""

    def __init__(self) -> None:
        self.auth = PersonalApiAuthenticator()
        self.key = resolve_api_key()
        self.client = None
        for attempt in range(6):  # right after logging in the network may not be up yet
            try:
                tok = self.auth.obtain_token(self.key)
                break
            except HttpError:
                raise
            except Exception as e:
                if attempt == 5:
                    raise
                log(f"Login failed ({type(e).__name__}), retrying in 30 s ...")
                time.sleep(30)
        self.client = GarminPersonalApiClient(tok.access_token)

    def close(self) -> None:
        if self.client:
            self.client.close()

    def __call__(self, method: str, *args, **kwargs):
        refreshed = False
        for attempt in range(5):
            try:
                return getattr(self.client, method)(*args, **kwargs)
            except HttpError as e:
                if e.status_code == 401 and not refreshed:
                    tok = self.auth.obtain_token(self.key, force_refresh=True)
                    self.client.update_bearer_token(tok.access_token)
                    refreshed = True
                    continue
                if e.status_code == 429 or e.status_code >= 500:
                    if attempt < 4:
                        pause = 15 * (attempt + 1)
                        log(f"    {method}: HTTP {e.status_code}, waiting {pause} s ...")
                        time.sleep(pause)
                        continue
                raise
            except (OSError, ConnectionError) as e:
                if attempt < 4:
                    pause = 10 * (attempt + 1)
                    log(f"    {method}: network error {type(e).__name__}, waiting {pause} s ...")
                    time.sleep(pause)
                    continue
                raise
        raise RuntimeError("too many retries")


def ranges(start: date, end: date):
    cur = start
    while cur <= end:
        stop = min(cur + timedelta(days=CHUNK - 1), end)
        yield cur, stop
        cur = stop + timedelta(days=1)


def collect(api: Api, method: str, start: date, end: date) -> tuple[list, int]:
    out, error = [], 0
    for a, b in ranges(start, end):
        try:
            out.extend(flatten(api(method, a.isoformat(), b.isoformat())))
        except Exception as e:
            error += 1
            log(f"{method} {a}–{b}: {short(e)}", warn=True)
    return out, error


def short(e: Exception) -> str:
    if isinstance(e, HttpError):
        return f"HTTP {e.status_code}"
    return f"{type(e).__name__}: {str(e)[:200]}"


# ---------------------------------------------------------------- Overview
def _r(x, n=1):
    return round(x, n) if isinstance(x, (int, float)) else None


def _hms(s):
    if not isinstance(s, (int, float)):
        return None
    s = int(round(s))
    return f"{s // 3600}:{s % 3600 // 60:02d}:{s % 60:02d}"


def act_row(a: dict) -> dict:
    kind = (a.get("activityType") or {}).get("typeKey")
    speed = a.get("averageSpeed")
    pace = None
    if speed and speed > 0 and kind and any(t in kind for t in FOOT_SPORTS):
        sec = 1000 / speed
        pace = f"{int(sec // 60)}:{int(round(sec % 60)):02d}"
    dist = a.get("distance")
    return {
        "date": (a.get("startTimeLocal") or "")[:16],
        "type": kind,
        "name": a.get("activityName"),
        "distance_km": _r(dist / 1000, 2) if dist else None,
        "duration": _hms(a.get("duration")),
        "duration_min": _r((a.get("duration") or 0) / 60, 1) or None,
        "pace_min_km": pace,
        "kmh": _r(speed * 3.6, 1) if speed else None,
        "elevation_gain": _r(a.get("elevationGain"), 0),
        "hr_avg": _r(a.get("averageHR"), 0),
        "hr_max": _r(a.get("maxHR"), 0),
        "te_aerobic": _r(a.get("aerobicTrainingEffect")),
        "te_anaerobic": _r(a.get("anaerobicTrainingEffect")),
        "training_load": _r(a.get("activityTrainingLoad"), 0),
        "activity_id": a.get("activityId"),
    }


def day_lines(d: dict[str, list]) -> list[dict]:
    idx = {name: {str(e.get(key)): e for e in d[name]} for name, (_, key) in DAILY.items()}
    days = sorted(set().union(*[set(v) for v in idx.values()]) - {"None"})
    rows = []
    for t in days:
        sl, hr, tw = idx["sleep"].get(t, {}), idx["hrv"].get(t, {}), idx["daily_values"].get(t, {})
        st, bb = idx["stress"].get(t, {}), idx["body_battery"].get(t, {})
        gw = (idx["weight"].get(t, {}).get("latestWeight") or {}).get("weight")
        dv_bb, dv_stress = tw.get("bodyBattery") or {}, tw.get("stress") or {}
        sleep_s = sl.get("sleepTimeSeconds")
        rows.append({
            "date": t,
            "sleep_h": _r(sleep_s / 3600, 2) if sleep_s else None,
            "sleep_score": ((sl.get("sleepScores") or {}).get("overall") or {}).get("value"),
            "deep_sleep_min": _r((sl.get("deepSleepSeconds") or 0) / 60, 0) if sl else None,
            "rem_min": _r((sl.get("remSleepSeconds") or 0) / 60, 0) if sl else None,
            "hrv_night": hr.get("lastNightAvg"),
            "hrv_week": hr.get("weeklyAvg"),
            "hrv_status": hr.get("status"),
            "resting_hr": (tw.get("heartRate") or {}).get("restingValue"),
            "bb_max": dv_bb.get("maxValue"),
            "bb_min": dv_bb.get("minValue"),
            "bb_charged": dv_bb.get("chargedValue", bb.get("charged")),
            "bb_drained": dv_bb.get("drainedValue", bb.get("drained")),
            "stress_avg": dv_stress.get("avgLevel", (st.get("values") or {}).get("overallStressLevel")),
            "steps": ((tw.get("movement") or {}).get("steps") or {}).get("value"),
            "intensity_min": (lambda im: (im.get("moderate") or 0) + 2 * (im.get("vigorous") or 0)
                                if im else None)(tw.get("intensityMinutes") or {}),
            "weight_kg": _r(gw / 1000, 1) if gw else None,
        })
    return rows


def write_csv(path: Path, rows: list[dict]) -> None:
    if not rows:
        return
    import io
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=list(rows[0]), lineterminator="\n")
    w.writeheader()
    w.writerows(rows)
    write_atomic(path, buf.getvalue())


# ---------------------------------------------------------------- Lock / status
def acquire_lock() -> bool:
    try:
        if LOCK_FILE.exists() and time.time() - LOCK_FILE.stat().st_mtime > 2 * 3600:
            LOCK_FILE.unlink()  # stale lock
        fd = os.open(LOCK_FILE, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
        os.write(fd, str(os.getpid()).encode())
        os.close(fd)
        return True
    except FileExistsError:
        return False


def days_for_run(args: list[str], status: dict) -> int:
    figures = [a for a in args if a.isdigit()]
    if figures:
        return max(1, int(figures[0]))
    if "--full" in args or not status.get("full_on"):
        return FULL_DAYS
    try:
        latest = date.fromisoformat(status["last_success"][:10])
        return min(FULL_DAYS, max(INCREMENT_DAYS, (date.today() - latest).days + 3))
    except (KeyError, ValueError):
        return INCREMENT_DAYS


# ---------------------------------------------------------------- Main flow
def sync(args: list[str]) -> int:
    status = load_json(".sync_status", {})
    days = days_for_run(args, status)
    fit_enabled = "--without-fit" not in args
    end = date.today()
    start = end - timedelta(days=days - 1)
    log(f"=== Garmin sync started: {start} to {end} ({days} days), FIT {'on' if fit_enabled else 'off'}")

    api = Api()
    errors_total = 0
    try:
        # ---- activities
        new_acts, side, act_ok = [], 0, True
        while True:
            try:
                batch = api("search_activities", start=side, limit=100,
                            start_date=start.isoformat(), end_date=end.isoformat())
            except Exception as e:
                log(f"Activities: {short(e)}", warn=True)
                act_ok = False
                errors_total += 1
                break
            batch = flatten(batch)
            new_acts.extend(batch)
            side += len(batch)
            if len(batch) < 100:
                break
        act = merge(load_json("activities", []), new_acts, "activityId", "startTimeLocal")
        if act_ok or new_acts:
            save_json("activities", act)
        log(f"  activities: {len(new_acts)} loaded, {len(act)} total")

        # ---- daily values
        data = {}
        for name, (method, key) in DAILY.items():
            new, error = collect(api, method, start, end)
            errors_total += error
            data[name] = merge(load_json(name, []), new, key)
            if new or not (OUT / f"{name}.json").exists() or error == 0:
                save_json(name, data[name])  # old nested files become flat this way too
            log(f"  {name}: {len(new)} loaded, {len(data[name])} total")

        # ---- single values (overwritten)
        for name, method in (("profile", "get_user_profile_settings"), ("hr_zones", "get_heart_rate_zones")):
            try:
                save_json(name, api(method))
            except Exception as e:
                errors_total += 1
                log(f"{name}: {short(e)}", warn=True)

        # ---- FIT files
        if fit_enabled:
            FIT_DIR.mkdir(exist_ok=True)
            missing = [a["activityId"] for a in act
                       if a.get("activityId") and not (FIT_DIR / f"{a['activityId']}.zip").exists()]
            loaded = 0
            for aid in missing:
                try:
                    blob = api("download_activity", aid)
                    tmp = FIT_DIR / f"{aid}.zip.tmp"
                    tmp.write_bytes(bytes(blob))
                    os.replace(tmp, FIT_DIR / f"{aid}.zip")
                    loaded += 1
                    if loaded % 25 == 0:
                        log(f"    fit: {loaded}/{len(missing)} ...")
                    time.sleep(0.3)
                except Exception as e:
                    errors_total += 1
                    log(f"FIT {aid}: {short(e)}", warn=True)
            log(f"  fit: {loaded} newly loaded, {len(list(FIT_DIR.glob('*.zip')))} available")
    finally:
        api.close()

    # ---- overview
    act_rows = [act_row(a) for a in sorted(act, key=lambda a: a.get("startTimeLocal") or "")]
    day_rows = day_lines(data)
    save_json("summary", {
        "created": datetime.now().isoformat(timespec="seconds"),
        "hint": "Compact overview; details in the individual files. See README.md.",
        "activities": act_rows,
        "days": day_rows,
    })
    write_csv(OUT / "activities_summary.csv", act_rows)
    write_csv(OUT / "days_summary.csv", day_rows)
    write_atomic(OUT / "README.md", README_TEXT)

    # ---- summary
    now = datetime.now().isoformat(timespec="seconds")
    all_days = [r["date"] for r in day_rows]
    summary_line = (f"Data: {len(act_rows)} activities"
          + (f" ({act_rows[0]['date'][:10]} to {act_rows[-1]['date'][:10]})" if act_rows else "")
          + f"; days {all_days[0] if all_days else '-'} to {all_days[-1] if all_days else '-'}"
          + f"; days with sleep: {sum(1 for r in day_rows if r['sleep_h'])}"
          + f", with HRV: {sum(1 for r in day_rows if r['hrv_night'])}"
          + f", with resting HR: {sum(1 for r in day_rows if r['resting_hr'])}")
    log("  " + summary_line)

    if not act_ok and errors_total >= len(DAILY):
        log("Sync largely failed – last_sync.txt stays unchanged.", warn=True)
        return 2
    status.update({"last_success": now, "last_days": days})
    if days >= FULL_DAYS:
        status["full_on"] = now
    save_json(".sync_status", status)
    write_atomic(OUT / "last_sync.txt",
                 f"Last successful sync: {now} ({days} days reloaded"
                 + (f", {log.warnings} warnings – see sync.log" if log.warnings else "") + ")\n"
                 + summary_line + "\n")
    _refresh_conditions()
    _upload_workouts()
    log(f"=== Done ({log.warnings} warnings).")
    return 0


def _upload_workouts() -> None:
    """Training plan → Garmin calendar / watch (garmin_calendar.py --auto: uploads only when the plan changed).
    Skipped when the dashboard's Sync button runs this script – the dashboard does that step itself."""
    if os.environ.get("DASHBOARD_SYNC"):
        return
    script = BASE / "garmin_calendar.py"
    if not script.is_file() or not (BASE / "coach" / "training_plan.json").is_file():
        return
    home_bin = Path.home() / ".local" / "bin"
    uv = shutil.which("uv") or next((str(p) for p in (home_bin / "uv.exe", home_bin / "uv") if p.is_file()), None)
    if not uv:
        log("Garmin calendar not updated: uv not found")
        return
    try:
        r = subprocess.run([uv, "run", str(script), "--auto"], cwd=str(BASE), capture_output=True, text=True,
                           encoding="utf-8", errors="replace", timeout=180, stdin=subprocess.DEVNULL,
                           env=dict(os.environ, PYTHONIOENCODING="utf-8", PYTHONUTF8="1"),
                           creationflags=0x08000000 if os.name == "nt" else 0)  # no console window on Windows
        line = next((x for x in r.stdout.splitlines() if x.startswith("GARMIN-CALENDAR:")), None)
        last = next((x.strip() for x in reversed((r.stdout + r.stderr).splitlines()) if x.strip()), "")
        text = line.split(":", 1)[1].strip() if line else last or f"code {r.returncode}"
        if r.returncode == 0:
            log(f"Garmin calendar: {text}")
        else:
            log(f"Garmin calendar not updated: {text} (login needed? start garmin_calendar once)", warn=True)
    except Exception as e:
        log(f"Garmin calendar not updated: {short(e)}", warn=True)


def _refresh_conditions() -> None:
    """Weather + avalanche report for the dashboard and the phone snapshot (optional, never fails the sync)."""
    try:
        sys.path.insert(0, str(Path(__file__).resolve().parent / "dashboard"))
        import conditions
        conditions.set_store(OUT / "conditions")
        r = conditions.refresh()
        ok = [k for k in ("weather", "avalanches") if (r.get(k) or {}).get("ok")]
        log(f"Conditions saved ({', '.join(ok) or 'nothing reachable'}).")
    except Exception as e:
        log(f"Conditions not updated: {short(e)}")


def main() -> int:
    global log
    log = Log()
    if not acquire_lock():
        log("Another sync is already running – aborting.")
        return 0
    try:
        return sync(sys.argv[1:])
    except Exception as e:
        log(f"ABORTED: {short(e)}", warn=True)
        return 1
    finally:
        try:
            LOCK_FILE.unlink()
        except OSError:
            pass


README_TEXT = """# Garmin data – explanation of the files

Created automatically by `garmin_sync.py` (Garmin Connect Personal API). Updated daily by
the Windows task "Garmin Sync". Status: see `last_sync.txt`, log: `sync.log`.

**Quickest start:** `summary.json` or `activities_summary.csv` and
`days_summary.csv` – already converted to useful units (km, min, km/h, h).

All `*.json` raw files (except profile/hr_zones) are **flat lists**, one entry per
day or activity, sorted by date, without duplicates.

## Files

| File | Content | Key |
|---|---|---|
| `summary.json` | `activities[]` and `days[]` compact (fields as in the CSVs) | – |
| `activities_summary.csv` | one row per activity | activity_id |
| `days_summary.csv` | one row per day (sleep, HRV, resting HR, Body Battery, stress, steps, weight) | date |
| `activities.json` | all activities (summary per activity) | `activityId` |
| `sleep.json` | sleep per night | `calendarDate` (= date of waking up) |
| `hrv.json` | HRV per night | `calendarDate` |
| `body_battery.json` | Body Battery per day incl. curve | `date` |
| `daily_values.json` | daily summary (steps, calories, heart rate, stress, Body Battery, respiration) | `calendarDate` |
| `stress.json` | stress duration per day | `calendarDate` |
| `weight.json` | days with a weight measurement | `summaryDate` |
| `profile.json` | profile settings | – |
| `hr_zones.json` | heart rate zones per method/sport | – |
| `fit/<activityId>.zip` | original FIT file of the activity (ZIP) | – |

## Units in the raw data (important!)

- **Distance**: metres (`distance`) · **Elevation gain**: metres (`elevationGain`)
- **Duration**: seconds (`duration`, `movingDuration`, `elapsedDuration`, `sleepTimeSeconds`, `deepSleepSeconds`, `hrTimeInZone_1..5` …)
- **Speed**: m/s (`averageSpeed`, `maxSpeed`) → km/h = ×3.6; pace (min/km) = 1000 / m/s / 60
- **Heart rate**: bpm (`averageHR`, `maxHR`, `heartRate.restingValue`)
- **Training effect**: 0–5 (`aerobicTrainingEffect`, `anaerobicTrainingEffect`); `activityTrainingLoad` = Garmin training load
- **Weight**: grams (`latestWeight.weight`)
- **Timestamps**: numbers = milliseconds since 1970 (UTC, or "Local" = local time as ms); strings "...GMT" = UTC
- **Body Battery**: 0–100; `bodyBatteryValuesArray` = [[ms timestamp, value], …]
- **Stress**: 0–100 (`overallStressLevel`, `stress.avgLevel`); durations in s or `...InMillis` in ms
- **HRV**: ms (`lastNightAvg`, `weeklyAvg`); `status` e.g. BALANCED / UNBALANCED / LOW
- **Sleep score**: `sleepScores.overall.value` (0–100)
- **Intensity minutes** (overview): moderate + 2 × vigorous (as at Garmin)

## Important fields per file

- **activities**: `activityId`, `startTimeLocal`, `activityType.typeKey` (running, trail_running, cycling, …),
  `activityName`, `distance`, `duration`, `averageSpeed`, `elevationGain`, `averageHR`, `maxHR`,
  `aerobicTrainingEffect`, `anaerobicTrainingEffect`, `activityTrainingLoad`, `trainingEffectLabel`,
  `hrTimeInZone_1..5` (s), `averageRunningCadenceInStepsPerMinute`, `vO2MaxValue` (if available), `splitSummaries`
- **sleep**: `sleepTimeSeconds`, `deepSleepSeconds`, `lightSleepSeconds`, `remSleepSeconds`, `awakeSleepSeconds`,
  `sleepScores.overall.value`, `avgSleepStress`, `averageRespirationValue`
- **hrv**: `lastNightAvg`, `weeklyAvg`, `lastNight5MinHigh`, `baseline.balancedLow/balancedUpper`, `status`
- **daily_values**: `movement.steps.value`, `heartRate.restingValue/minValue/maxValue`,
  `calories.burnedTotal/burnedActive` (kcal), `intensityMinutes.moderate/vigorous`,
  `stress.avgLevel`, `bodyBattery.maxValue/minValue/chargedValue/drainedValue`, `respiration.avgValue`

Gaps are normal: entries are missing on days/nights when the watch was not worn.
"""

if __name__ == "__main__":
    sys.exit(main())
