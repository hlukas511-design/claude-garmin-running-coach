"""Weather (Open-Meteo) and avalanche report (CAAMLv6, e.g. avalanche.report) for the dashboard.

The only part of the dashboard that goes online: two public requests without an account and
without personal data, at most every 30 minutes (in-memory cache).

Places and avalanche regions come from settings.json in the project folder (not in git – it
reveals where you train). Template: settings.example.json.
"""
from __future__ import annotations

import json
import threading
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

SETTINGS_FILE = Path(__file__).resolve().parent.parent / "settings.json"
WEATHER_URL = ("https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}&elevation={ele}"
              "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,snowfall_sum,"
              "wind_speed_10m_max,sunshine_duration&timezone={tz}&forecast_days=3")
NO_SETTINGS = "No location set – copy settings.example.json to settings.json and enter your places."
LEVEL = {"low": 1, "moderate": 2, "considerable": 3, "high": 4, "very_high": 5}
PROBLEMS = {
    "new_snow": "new snow", "wind_slab": "wind slab", "persistent_weak_layers": "persistent weak layers",
    "wet_snow": "wet snow", "gliding_snow": "gliding snow", "favourable_situation": "favourable situation",
    "cornices": "cornices", "no_distinct_avalanche_problem": "no distinct avalanche problem",
}
CACHE_S = 30 * 60
_CACHE = {"time": 0.0, "data": None, "state": None}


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
_LOCK = threading.Lock()


def _fetch(url: str, timeout: float = 8.0):
    req = urllib.request.Request(url, headers={"User-Agent": "Training dashboard (local)"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def _weather(cfg: dict | None) -> dict:
    w = (cfg or {}).get("weather") or {}
    cfg_places = [p for p in w.get("places") or [] if isinstance(p, dict) and "lat" in p and "lon" in p]
    if not cfg_places:
        return {"ok": False, "error": NO_SETTINGS if cfg is None else "No weather places in settings.json"}
    tz = urllib.parse.quote(str(w.get("timezone") or "auto"), safe="")
    places = []
    for p in cfg_places[:2]:  # 1st = valley/home, 2nd (optional) = mountain station
        name, ele = str(p.get("name") or "Place"), p.get("elevation")
        d = _fetch(WEATHER_URL.format(lat=p["lat"], lon=p["lon"], ele="nan" if ele is None else ele, tz=tz))["daily"]
        days = []
        for i, date in enumerate(d.get("time") or []):
            def w(k):
                v = d.get(k) or []
                return v[i] if i < len(v) else None
            days.append({"date": date, "code": w("weather_code"), "tmax": w("temperature_2m_max"), "tmin": w("temperature_2m_min"),
                         "precipitation": w("precipitation_sum"), "snow": w("snowfall_sum"), "wind": w("wind_speed_10m_max"),
                         "sun_h": round((w("sunshine_duration") or 0) / 3600, 1)})
        places.append({"name": name, "elevation": ele, "days": days})
    return {"ok": True, "places": places, "source": "Open-Meteo"}


def _avalanches(cfg: dict | None) -> dict:
    a = (cfg or {}).get("avalanche") or {}
    regions_cfg = [(str(r.get("id")), str(r.get("name") or r.get("id"))) for r in a.get("regions") or [] if isinstance(r, dict) and r.get("id")]
    feeds = [u for u in a.get("feeds") or [] if isinstance(u, str)]
    if not regions_cfg or not feeds:
        return {"ok": False, "error": NO_SETTINGS if cfg is None else "No avalanche regions in settings.json"}
    latest = None
    for url in feeds:
        try:
            data = _fetch(url)
            break
        except Exception as e:
            latest = e
    else:
        return {"ok": False, "error": f"Avalanche report not reachable ({latest})"}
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
    return {"ok": True, "regions": regions, "valid_for": valid, "source": str(a.get("source") or "Avalanche warning service")}


def conditions(new: bool = False) -> dict:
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
    data = {"ok": True, "weather": weather, "avalanches": avalanches,
             "fetched": datetime.now(timezone.utc).astimezone().isoformat(timespec="minutes")}
    with _LOCK:
        if weather.get("ok") or avalanches.get("ok"):
            _CACHE.update(time=time.time(), data=data, state=state)
        elif not _CACHE["data"] or _CACHE["state"] != state:  # both failed: retry in 2 minutes
            _CACHE.update(time=time.time() - CACHE_S + 120, data=data, state=state)
    return data
