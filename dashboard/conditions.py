"""Weather (Open-Meteo) and avalanche report (CAAMLv6, e.g. avalanche.report) for the dashboard.

The only part of the dashboard that goes online: public requests without an account and
without personal data. Live data (today / tomorrow) is cached in memory for 30 minutes.

Past days: the actual weather of the day (Open-Meteo forecast API for the last ~2 months,
archive API before that) and the avalanche report that was valid that day (avalanche.report
archive). Every past day is stored once in data/conditions/YYYY-MM-DD.json and afterwards read
from there – no internet needed any more. Yesterday is filled in automatically in the background
whenever the live data is fetched, so the archive grows by itself while the dashboard is used.
The last good live data is kept in data/conditions/live.json, and garmin_sync.py calls refresh() after
every sync – that is what the offline phone snapshot (snapshot.py) shows.

Places and avalanche regions come from settings.json in the project folder (not in git – it
reveals where you train). Template: settings.example.json.
"""
from __future__ import annotations

import json
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SETTINGS_FILE = ROOT / "settings.json"
STORE_DIR = ROOT / "data" / "conditions"
DAILY = "weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,snowfall_sum,wind_speed_10m_max,sunshine_duration"
FORECAST_API = "https://api.open-meteo.com/v1/forecast"
ARCHIVE_API = "https://archive-api.open-meteo.com/v1/archive"
FORECAST_PAST_DAYS = 60  # older days come from the archive API (reanalysis, available after ~5 days)
NO_SETTINGS = "No location set – copy settings.example.json to settings.json and enter your places."
LEVEL = {"low": 1, "moderate": 2, "considerable": 3, "high": 4, "very_high": 5}
PROBLEMS = {
    "new_snow": "new snow", "wind_slab": "wind slab", "persistent_weak_layers": "persistent weak layers",
    "wet_snow": "wet snow", "gliding_snow": "gliding snow", "favourable_situation": "favourable situation",
    "cornices": "cornices", "no_distinct_avalanche_problem": "no distinct avalanche problem",
}
CACHE_S = 30 * 60
_CACHE = {"time": 0.0, "data": None, "state": None}
_LOCK = threading.Lock()
_STORE_LOCK = threading.Lock()
_BACKFILLED: set[str] = set()  # days already checked in this server run


def set_store(path: Path) -> None:
    """Folder for the per-day files (server.py passes <base>/data/conditions)."""
    global STORE_DIR
    STORE_DIR = Path(path)


def _settings() -> dict | None:
    try:
        with SETTINGS_FILE.open("r", encoding="utf-8-sig") as f:
            return json.load(f)
    except FileNotFoundError:
        return None


def _settings_mtime():  # settings changed -> fetch again
    try:
        return SETTINGS_FILE.stat().st_mtime
    except OSError:
        return None


def _fetch(url: str, timeout: float = 8.0):
    req = urllib.request.Request(url, headers={"User-Agent": "Training dashboard (local)"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


# ---------------------------------------------------------------- per-day store

def _store_file(day: str) -> Path:
    return STORE_DIR / f"{day}.json"


def _load(day: str) -> dict:
    try:
        with _store_file(day).open("r", encoding="utf-8") as f:
            d = json.load(f)
            return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def _save(day: str, **parts) -> None:
    """Merge parts (weather=…, avalanches=…) into data/conditions/<day>.json (atomic write)."""
    with _STORE_LOCK:
        rec = _load(day)
        rec.update(parts, date=day, updated=datetime.now(timezone.utc).astimezone().isoformat(timespec="minutes"))
        try:
            STORE_DIR.mkdir(parents=True, exist_ok=True)
            tmp = _store_file(day).with_suffix(".tmp")
            tmp.write_text(json.dumps(rec, ensure_ascii=False, indent=1), encoding="utf-8")
            os.replace(tmp, _store_file(day))
        except OSError:
            pass  # storing is a bonus – the view still works


# ---------------------------------------------------------------- weather

def _weather_places(cfg: dict | None):
    w = (cfg or {}).get("weather") or {}
    places = [p for p in w.get("places") or [] if isinstance(p, dict) and "lat" in p and "lon" in p][:2]
    return places, urllib.parse.quote(str(w.get("timezone") or "auto"), safe="")


def _weather(cfg: dict | None, start: date | None = None, end: date | None = None) -> dict:
    """Live forecast (today + 2 days) or, with start/end, the weather of past days."""
    cfg_places, tz = _weather_places(cfg)
    if not cfg_places:
        return {"ok": False, "error": NO_SETTINGS if cfg is None else "No weather places in settings.json"}
    if start is None:
        base, span = FORECAST_API, "&forecast_days=3"
    else:
        old = start < date.today() - timedelta(days=FORECAST_PAST_DAYS)
        base, span = (ARCHIVE_API if old else FORECAST_API), f"&start_date={start.isoformat()}&end_date={end.isoformat()}"
    places = []
    for p in cfg_places:  # 1st = valley/home, 2nd (optional) = mountain station
        name, ele = str(p.get("name") or "Place"), p.get("elevation")
        url = (f"{base}?latitude={p['lat']}&longitude={p['lon']}&elevation={'nan' if ele is None else ele}"
               f"&daily={DAILY}&timezone={tz}{span}")
        d = _fetch(url)["daily"]
        days = []
        for i, day in enumerate(d.get("time") or []):
            def w(k):
                v = d.get(k) or []
                return v[i] if i < len(v) else None
            days.append({"date": day, "code": w("weather_code"), "tmax": w("temperature_2m_max"), "tmin": w("temperature_2m_min"),
                         "precipitation": w("precipitation_sum"), "snow": w("snowfall_sum"), "wind": w("wind_speed_10m_max"),
                         "sun_h": round((w("sunshine_duration") or 0) / 3600, 1)})
        places.append({"name": name, "elevation": ele, "days": days})
    return {"ok": True, "places": places, "source": "Open-Meteo"}


def _weather_day(weather: dict, day: str) -> dict | None:
    """One day out of a weather result, in the format stored per day."""
    if not weather.get("ok"):
        return None
    places = []
    for p in weather["places"]:
        t = next((x for x in p["days"] if x["date"] == day), None)
        if t is None or t.get("tmax") is None:  # archive not yet available for this day
            return None
        places.append({"name": p["name"], "elevation": p["elevation"], "day": t})
    return {"ok": True, "source": weather.get("source"), "places": places}


# ---------------------------------------------------------------- avalanches

def _avalanche_cfg(cfg: dict | None):
    a = (cfg or {}).get("avalanche") or {}
    regions = [(str(r.get("id")), str(r.get("name") or r.get("id"))) for r in a.get("regions") or [] if isinstance(r, dict) and r.get("id")]
    feeds = [u for u in a.get("feeds") or [] if isinstance(u, str)]
    return regions, feeds, str(a.get("source") or "Avalanche warning service")


def _archive_url(feed: str, day: str) -> str | None:
    """…/bulletins/latest/AT-07_en_CAAMLv6.json -> …/bulletins/2026-12-01/2026-12-01_AT-07_en_CAAMLv6.json"""
    m = re.match(r"^(.*/bulletins/)latest/([^/?#]+)$", feed)
    return f"{m.group(1)}{day}/{day}_{m.group(2)}" if m else None


def _parse_bulletins(data: dict, regions_cfg, source: str) -> dict:
    bulletins = data.get("bulletins") or []
    regions, valid = [], None
    for rid, display in regions_cfg:
        b = next((b for b in bulletins if any((r.get("regionID") or "") == rid for r in b.get("regions") or [])), None)
        if not b:
            continue
        ratings = b.get("dangerRatings") or []
        levels = [LEVEL.get(r.get("mainValue"), 0) for r in ratings]
        high = max(levels) if levels else 0
        parts = []
        for r in ratings:
            el = r.get("elevation") or {}
            elevation = f"above {el['lowerBound']} m" if el.get("lowerBound") else f"below {el['upperBound']} m" if el.get("upperBound") else ""
            period = {"earlier": "morning", "later": "afternoon"}.get(r.get("validTimePeriod"), "")
            parts.append({"level": LEVEL.get(r.get("mainValue"), 0), "elevation": elevation, "time": period})
        problems = []
        for p in b.get("avalancheProblems") or []:
            t = PROBLEMS.get(p.get("problemType"), p.get("problemType"))
            if t and t not in problems:
                problems.append(t)
        end = ((b.get("validTime") or {}).get("endTime") or "")
        try:
            valid = datetime.fromisoformat(end.replace("Z", "+00:00")).astimezone().date().isoformat()
        except ValueError:
            pass
        regions.append({"id": rid, "name": display, "level": high, "parts": parts, "problems": problems,
                         "short": ((b.get("avalancheActivity") or {}).get("highlights") or "")})
    if not regions:
        return {"ok": False, "error": "No report for the configured regions (season not started yet?)"}
    return {"ok": True, "regions": regions, "valid_for": valid, "source": source}


def _avalanches(cfg: dict | None, day: str | None = None) -> dict:
    """Latest report, or with day the archived report that was valid on that day."""
    regions_cfg, feeds, source = _avalanche_cfg(cfg)
    if not regions_cfg or not feeds:
        return {"ok": False, "error": NO_SETTINGS if cfg is None else "No avalanche regions in settings.json"}
    urls = feeds if day is None else [u for u in (_archive_url(f, day) for f in feeds) if u]
    if not urls:
        return {"ok": False, "error": "No archive for this avalanche feed (only avalanche.report-style …/latest/… feeds)"}
    latest, not_found = None, False
    for url in urls:
        try:
            data = _fetch(url)
            break
        except urllib.error.HTTPError as e:
            latest, not_found = e, not_found or e.code == 404
        except Exception as e:
            latest = e
    else:
        if day is not None and not_found:
            return {"ok": False, "error": "No avalanche report published for this day", "missing": True}
        return {"ok": False, "error": f"Avalanche report not reachable ({latest})"}
    result = _parse_bulletins(data, regions_cfg, source)
    if day is not None and not result["ok"]:
        result["missing"] = True
    return result


# ---------------------------------------------------------------- past days

def _past_day(cfg: dict | None, day: str, with_avalanches: bool = True) -> dict:
    """Weather + avalanche report of a finished day: from the store, otherwise fetched once and stored."""
    rec = _load(day)
    weather, avalanches = rec.get("weather"), rec.get("avalanches")
    if not (weather and weather.get("ok")):
        try:
            d = date.fromisoformat(day)
            fetched = _weather_day(_weather(cfg, d, d), day)
            if fetched:
                weather = fetched
                _save(day, weather=weather)
            else:
                weather = {"ok": False, "error": "No weather data for this day yet"}
        except Exception as e:
            weather = {"ok": False, "error": f"Weather not reachable ({e})"}
    if with_avalanches and not (avalanches and avalanches.get("final")):
        try:
            fetched = _avalanches(cfg, day)
        except Exception as e:
            fetched = {"ok": False, "error": f"Avalanche report could not be parsed ({e})"}
        if fetched.get("ok") or fetched.get("missing"):
            fetched["final"] = True
            avalanches = fetched
            _save(day, avalanches=avalanches)
        elif not (avalanches and avalanches.get("ok")):
            avalanches = fetched  # network error: keep a stored snapshot if there is one
    return {"weather": weather, "avalanches": avalanches}


def _backfill_yesterday(cfg: dict | None) -> None:
    day = (date.today() - timedelta(days=1)).isoformat()
    if day in _BACKFILLED:
        return
    _BACKFILLED.add(day)
    try:
        _past_day(cfg, day)
    except Exception:
        _BACKFILLED.discard(day)


def conditions(new: bool = False) -> dict:
    """Live: forecast for today + 2 days and the current avalanche report."""
    state = _settings_mtime()
    with _LOCK:
        if not new and _CACHE["data"] and _CACHE["state"] == state and time.time() - _CACHE["time"] < CACHE_S:
            return _CACHE["data"]
    try:
        cfg = _settings()
    except Exception as e:
        error = {"ok": False, "error": f"settings.json not readable ({e})"}
        return {"ok": True, "weather": error, "avalanches": error}
    try:
        weather = _weather(cfg)
    except Exception as e:
        weather = {"ok": False, "error": f"Weather not reachable ({e})"}
    try:
        avalanches = _avalanches(cfg)
    except Exception as e:
        avalanches = {"ok": False, "error": f"Avalanche report could not be parsed ({e})"}
    if avalanches.get("ok") and avalanches.get("valid_for"):  # snapshot as issued (archive replaces it later)
        stored = _load(avalanches["valid_for"]).get("avalanches") or {}
        if not stored.get("final"):
            _save(avalanches["valid_for"], avalanches={**avalanches, "final": False})
    data = {"ok": True, "live": True, "weather": weather, "avalanches": avalanches,
            "fetched": datetime.now(timezone.utc).astimezone().isoformat(timespec="minutes")}
    if weather.get("ok") or avalanches.get("ok"):  # last good live data, for the offline phone snapshot
        _save_live(data)
    with _LOCK:
        if weather.get("ok") or avalanches.get("ok"):
            _CACHE.update(time=time.time(), data=data, state=state)
        elif not _CACHE["data"] or _CACHE["state"] != state:  # both failed: retry in 2 minutes
            _CACHE.update(time=time.time() - CACHE_S + 120, data=data, state=state)
    if weather.get("ok"):
        threading.Thread(target=_backfill_yesterday, args=(cfg,), daemon=True).start()
    return data


def _save_live(data: dict) -> None:
    try:
        STORE_DIR.mkdir(parents=True, exist_ok=True)
        tmp = STORE_DIR / "live.tmp"
        tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, STORE_DIR / "live.json")
    except OSError:
        pass


def _load_live() -> dict:
    try:
        with (STORE_DIR / "live.json").open("r", encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {"ok": True, "live": True, "weather": {"ok": False, "error": "No forecast saved yet"},
                "avalanches": {"ok": False, "error": "No report saved yet"}}


def refresh() -> dict:
    """Fetch live data now and fill in yesterday (called at the end of garmin_sync.py)."""
    data = conditions(new=True)
    try:
        _past_day(_settings(), (date.today() - timedelta(days=1)).isoformat())
    except Exception:
        pass
    return data


def stored_days() -> list[str]:
    try:
        return sorted(p.stem for p in STORE_DIR.glob("????-??-??.json"))
    except OSError:
        return []


def conditions_offline(day: str | None) -> dict:
    """Like conditions_for, but only from data/conditions/ – no internet (phone snapshot)."""
    live = _load_live()
    today = date.today()
    if not (live.get("avalanches") or {}).get("ok"):  # no live.json yet: today's stored report
        stored_av = _load(today.isoformat()).get("avalanches") or {}
        if stored_av.get("ok"):
            live = {**live, "avalanches": stored_av}
    if not day or date.fromisoformat(day) >= today:
        return live
    d = date.fromisoformat(day)
    def stored(dd: date) -> dict:
        if dd >= today:
            return {"weather": _weather_day(live.get("weather") or {}, dd.isoformat())}
        return _load(dd.isoformat())
    first, second = stored(d), stored(d + timedelta(days=1))
    w1, w2 = first.get("weather") or {}, second.get("weather") or {}
    if w1.get("ok") or w2.get("ok"):
        base = w1 if w1.get("ok") else w2
        places = []
        for i, p in enumerate(base["places"]):
            days = [w["places"][i]["day"] for w in (w1, w2) if w.get("ok") and i < len(w["places"])]
            places.append({"name": p["name"], "elevation": p["elevation"], "days": days})
        weather = {"ok": True, "places": places, "source": base.get("source")}
    else:
        weather = {"ok": False, "error": "No weather stored for this day"}
    avalanches = first.get("avalanches") or {"ok": False, "error": "No avalanche report stored for this day"}
    return {"ok": True, "live": False, "date": day, "weather": weather, "avalanches": avalanches}


def conditions_for(day: str | None) -> dict:
    """Conditions as seen from one day: weather of that day and the next, avalanche report of that day.
    Today or later -> live data. Past days -> store / archive (next day live if it is today)."""
    if not day:
        return conditions()
    d = date.fromisoformat(day)
    today = date.today()
    if d >= today:
        return conditions()
    try:
        cfg = _settings()
    except Exception as e:
        error = {"ok": False, "error": f"settings.json not readable ({e})"}
        return {"ok": True, "weather": error, "avalanches": error}
    cfg_places, _ = _weather_places(cfg)
    if not cfg_places:
        error = {"ok": False, "error": NO_SETTINGS if cfg is None else "No weather places in settings.json"}
    first = _past_day(cfg, day)
    nxt = d + timedelta(days=1)
    if nxt >= today:
        live = conditions().get("weather") or {}
        second = {"weather": _weather_day(live, nxt.isoformat()) or {"ok": False}}
    else:
        second = _past_day(cfg, nxt.isoformat(), with_avalanches=False)
    # back to the live format: places[i].days = [day, next day]
    w1, w2 = first["weather"] or {}, second["weather"] or {}
    if w1.get("ok") or w2.get("ok"):
        base = w1 if w1.get("ok") else w2
        places = []
        for i, p in enumerate(base["places"]):
            days = [w["places"][i]["day"] for w in (w1, w2) if w.get("ok") and i < len(w["places"])]
            places.append({"name": p["name"], "elevation": p["elevation"], "days": days})
        weather = {"ok": True, "places": places, "source": base.get("source")}
    else:
        weather = w1 if w1 else {"ok": False, "error": "No weather data"}
        if not cfg_places:
            weather = error
    return {"ok": True, "live": False, "date": day, "weather": weather, "avalanches": first["avalanches"] or {"ok": False, "error": "no report"}}
