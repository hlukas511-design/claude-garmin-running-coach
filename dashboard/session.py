"""Session analysis from the FIT file of an activity (for GET /api/session?id=...).

Reads data/fit/<activity_id>.zip (or .fit) and returns per segment (warm-up, rep, recovery,
cool-down or lap): time, distance, elevation, grade, pace, GAP (grade-adjusted pace after Minetti),
VAM, avg/max HR, HR at start/end and in the last minute. Plus a summary (consistency, HR drift,
recovery), rule-based checks and the comparison with the last similar session. Writes nothing
except the cache in the dashboard folder.

GAP after Minetti et al. (2002): energy cost of running C(i) in J/(kg·m) per grade i,
C(0) = 3.6. The route is split into pieces of at least 20 m; each piece counts with
C(i)/C(0) as flat distance. GAP = time / equivalent flat distance.
"""
from __future__ import annotations

import csv
import io
import json
import re
import statistics
import threading
import zipfile
from datetime import timedelta
from pathlib import Path

try:
    import fitparse  # via the script dependency in server.py (uv)
    IMPORT_ERROR = None
except Exception as e:  # pragma: no cover
    fitparse = None
    IMPORT_ERROR = str(e)

C0 = 3.6
SEGMENT_M = 20.0
EASY_LIMIT = 150  # easy runs / warm-up and cool-down below this HR (agreed)
COMPARE_DAYS = 60
COMPARE_MAX_FILES = 25

INTENSITY = {
    "warmup": "warm", 2: "warm",
    "cooldown": "cool", 3: "cool",
    "active": "int", 0: "int", "interval": "int", 5: "int",
    "rest": "rec", 1: "rec", "recovery": "rec", 4: "rec",
}

_CACHE: dict[str, tuple[float, dict]] = {}
_LOCK = threading.Lock()


# ---------------------------------------------------------------- Calculations

def minetti(i: float) -> float:
    i = max(-0.45, min(0.45, i))
    return 155.4 * i**5 - 30.4 * i**4 - 43.3 * i**3 + 46.3 * i**2 + 19.5 * i + 3.6


def _sat(recs: list, time_s: float, dist_m: float, grade: float | None) -> float | None:
    """GAP in s/km from the data points (distance, altitude) of a segment."""
    if not time_s or not dist_m or dist_m < 50:
        return None
    pts = [(r[1], r[2]) for r in recs if r[1] is not None and r[2] is not None]
    equiv = course = 0.0
    if len(pts) >= 2:
        d0, a0 = pts[0]
        for d, a in pts[1:]:
            dd = d - d0
            if dd >= SEGMENT_M:
                equiv += dd * minetti((a - a0) / dd) / C0
                course += dd
                d0, a0 = d, a
    if course >= dist_m * 0.5:
        equiv *= dist_m / course
    elif grade is not None:  # too few points: average grade of the segment
        equiv = dist_m * minetti(grade) / C0
    else:
        return None
    return time_s / (equiv / 1000) if equiv > 0 else None


def _hr_mean(recs: list, since=None) -> float | None:
    """Time-weighted avg HR of the data points (optionally only from time `since`)."""
    values = [(r[0], r[3]) for r in recs if r[3] is not None and (since is None or r[0] >= since)]
    if not values:
        return None
    if len(values) == 1:
        return float(values[0][1])
    total = weight = 0.0
    for (t0, h0), (t1, _) in zip(values, values[1:]):
        dt = min((t1 - t0).total_seconds(), 10.0)
        total += h0 * dt
        weight += dt
    return total / weight if weight else float(values[-1][1])


def _share_above(recs: list, limit: int) -> float | None:
    values = [(r[0], r[3]) for r in recs if r[3] is not None]
    if len(values) < 2:
        return None
    above = total = 0.0
    for (t0, h0), (t1, _) in zip(values, values[1:]):
        dt = min((t1 - t0).total_seconds(), 10.0)
        total += dt
        if h0 >= limit:
            above += dt
    return above / total if total else None


def _round(v, n=0):
    return None if v is None else (round(v) if n == 0 else round(v, n))


# ---------------------------------------------------------------- Reading FIT

def fit_path(base: Path, aid: str) -> Path | None:
    for ending in (".zip", ".fit"):
        p = base / "data" / "fit" / f"{aid}{ending}"
        if p.is_file():
            return p
    return None


def _fit_bytes(path: Path) -> bytes:
    if path.suffix.lower() == ".zip":
        with zipfile.ZipFile(path) as z:
            names = [n for n in z.namelist() if n.lower().endswith(".fit")]
            if not names:
                raise ValueError("ZIP contains no FIT file")
            names.sort(key=lambda n: ("ACTIVITY" not in n.upper(), n))
            return z.read(names[0])
    return path.read_bytes()


def _lies_fit(path: Path) -> dict:
    ff = fitparse.FitFile(io.BytesIO(_fit_bytes(path)))
    recs, laps, steps, sport = [], [], {}, None
    for m in ff.get_messages():
        if m.name == "record":
            v = m.get_values()
            if v.get("timestamp") is None:
                continue
            altitude = v.get("enhanced_altitude")
            if altitude is None:
                altitude = v.get("altitude")
            recs.append((v["timestamp"], v.get("distance"), altitude, v.get("heart_rate")))
        elif m.name == "lap":
            laps.append(m.get_values())
        elif m.name == "workout_step":
            v = m.get_values()
            if v.get("message_index") is not None:
                steps[v["message_index"]] = v
        elif m.name == "session" and sport is None:
            v = m.get_values()
            sport = (v.get("sport"), v.get("sub_sport"))
    recs.sort(key=lambda r: r[0])
    return {"recs": recs, "laps": laps, "steps": steps, "sport": sport}


# ---------------------------------------------------------------- Segments

def _lap(lap: dict, recs: list) -> dict:
    start = lap.get("start_time")
    duration = lap.get("total_elapsed_time") or 0
    secs = lap.get("total_timer_time") or duration
    end = start + timedelta(seconds=duration) if start else None
    r = [x for x in recs if start and start <= x[0] <= end] if start else []
    return {"lap": lap, "recs": r, "start": start, "end": end, "time": float(secs or 0),
            "dist": float(lap.get("total_distance") or 0), "up": lap.get("total_ascent") or 0,
            "down": lap.get("total_descent") or 0, "hr_avg": lap.get("avg_heart_rate"),
            "hr_max": lap.get("max_heart_rate"), "step": lap.get("wkt_step_index")}


def _section(laps: list, phase: str, label: str, target_hr=None) -> dict:
    recs = [x for r in laps for x in r["recs"]]
    secs = sum(r["time"] for r in laps)
    dist = sum(r["dist"] for r in laps)
    up = sum(r["up"] for r in laps)
    down = sum(r["down"] for r in laps)
    altitudes = [x[2] for x in recs if x[2] is not None]
    net = (altitudes[-1] - altitudes[0]) if len(altitudes) >= 2 else (up - down)
    grade = net / dist if dist >= 50 else None
    # avg HR: Garmin lap values time-weighted, otherwise from the data points
    weight = [(r["hr_avg"], r["time"]) for r in laps if r["hr_avg"] and r["time"]]
    hr_avg = sum(h * t for h, t in weight) / sum(t for _, t in weight) if weight else _hr_mean(recs)
    hr_max = max((r["hr_max"] for r in laps if r["hr_max"]), default=None)
    end = laps[-1]["end"]
    hr_end = _hr_mean(recs, end - timedelta(seconds=10)) if end and recs else None
    hf_60 = _hr_mean(recs, end - timedelta(seconds=60)) if end and recs and secs >= 90 else None
    hf_start = next((x[3] for x in recs if x[3] is not None), None)
    if up >= 15 and up >= down:
        vam = up / (secs / 3600) if secs else None
    elif down >= 15:
        vam = -down / (secs / 3600) if secs else None
    else:
        vam = None
    return {
        "phase": phase, "label": label, "laps": [r["num"] for r in laps],
        "time_s": _round(secs), "dist_m": _round(dist), "up_m": _round(up), "down_m": _round(down),
        "grade_pct": _round(grade * 100, 1) if grade is not None else None,
        "pace_s": _round(secs / (dist / 1000)) if dist >= 50 and secs else None,
        "gap_s": _round(_sat(recs, secs, dist, grade)),
        "vam": _round(vam), "hr_avg": _round(hr_avg), "hr_max": hr_max,
        "hf_start": hf_start, "hr_end": _round(hr_end), "hr_last60": _round(hf_60),
        "target_hr": target_hr,
    }


def _phases(laps: list, steps: dict) -> list[str]:
    """Phase per lap: warm (warm-up) / int (rep) / rec (recovery) / cool (cool-down) / lap (lap)."""
    if steps and any(r["step"] is not None for r in laps):
        phases, last = [], "lap"
        for r in laps:
            s = steps.get(r["step"]) if r["step"] is not None else None
            if s is not None:
                last = INTENSITY.get(s.get("intensity"), "lap")
                t = _target(s)
                if last == "int" and t and t[1] <= EASY_LIMIT:  # e.g. "52 min easy, HR 110–150" before strides
                    last = "easy"
            phases.append(last)
        return phases
    # without a workout: detect uphill reps (≥ 3 laps with ≥ 8 % and 1–15 min)
    rep = [r["dist"] >= 100 and r["up"] >= 25 and 60 <= r["time"] <= 900
           and (r["up"] - r["down"]) / r["dist"] >= 0.08 for r in laps]
    if sum(rep) < 3:
        return ["lap"] * len(laps)
    first, last = rep.index(True), len(rep) - 1 - rep[::-1].index(True)
    return ["warm" if i < first else "cool" if i > last else "int" if rep[i] else "rec" for i in range(len(laps))]


def _km_laps(recs: list) -> list[dict]:
    """Splits per km from the records (for easy/long runs without reps); last part < 300 m joins the km before."""
    pts = [x for x in recs if x[1] is not None]
    if len(pts) < 2 or (pts[-1][1] or 0) < 1500:
        return []
    out, start, mark = [], 0, 1000.0
    for i, x in enumerate(pts):
        if x[1] >= mark or i == len(pts) - 1:
            seg = pts[start:i + 1]
            if len(seg) >= 2:
                out.append(seg)
            start, mark = i, mark + 1000.0
    if len(out) >= 2 and out[-1][-1][1] - out[-1][0][1] < 300:
        out[-2] = out[-2] + out[-1][1:]
        out.pop()
    laps = []
    for n, seg in enumerate(out, 1):
        up = down = 0.0
        anchor = next((x[2] for x in seg if x[2] is not None), None)
        for x in seg:  # 2 m hysteresis against altitude noise
            if x[2] is None or anchor is None:
                continue
            if x[2] - anchor >= 2:
                up += x[2] - anchor; anchor = x[2]
            elif anchor - x[2] >= 2:
                down += anchor - x[2]; anchor = x[2]
        laps.append({"recs": seg, "start": seg[0][0], "end": seg[-1][0], "num": n,
                     "time": (seg[-1][0] - seg[0][0]).total_seconds(), "dist": seg[-1][1] - seg[0][1],
                     "up": up, "down": down, "hr_avg": None, "hr_max": max((x[3] for x in seg if x[3]), default=None),
                     "step": None, "lap": {}})
    return laps


def _target(step: dict | None):
    if not step:
        return None
    lo, hi = step.get("custom_target_heart_rate_low"), step.get("custom_target_heart_rate_high")
    num = lambda v: isinstance(v, (int, float)) and not isinstance(v, bool)
    if num(lo) and num(hi) and 60 <= lo <= hi:
        # depending on watch/library encoded as beats or beats + 100
        return [int(lo - 100), int(hi - 100)] if lo > 230 else [int(lo), int(hi)]
    if num(hi) and 60 <= hi:  # only an upper limit ("under 150"; the lower value may come as text)
        return [None, int(hi - 100) if hi > 230 else int(hi)]
    return None


def analyse(path: Path) -> dict:
    fit = _lies_fit(path)
    recs, steps = fit["recs"], fit["steps"]
    laps = [dict(_lap(l, recs), num=i + 1) for i, l in enumerate(fit["laps"])]
    laps = [r for r in laps if r["time"] >= 5 or r["dist"] >= 20] or laps
    if not laps:
        raise ValueError("FIT file contains no laps")
    phases = _phases(laps, steps)

    # group consecutive laps of the same phase (and the same workout step)
    groups: list[tuple[str, list]] = []
    for r, p in zip(laps, phases):
        before = groups[-1][1][-1] if groups else None
        auto_lap = before is not None and str(before["lap"].get("lap_trigger")) in ("distance", "position_lap", "position_waypoint")
        if groups and groups[-1][0] == p and (p in ("warm", "cool", "easy") or (p == "int" and auto_lap and before["step"] == r["step"])):
            groups[-1][1].append(r)
        else:
            groups.append((p, [r]))
    n_int = sum(1 for p, _ in groups if p == "int")
    interval = n_int >= 2
    per_km = False
    if not interval:  # easy/long run (also as a one-step workout): splits per km, otherwise per lap
        km = _km_laps(recs)
        per_km = bool(km)
        groups = [("km", [r]) for r in km] if km else [("lap", [r]) for r in laps]

    sections, counter = [], {"int": 0, "rec": 0, "lap": 0, "easy": 0, "km": 0}
    for p, rs in groups:
        step = steps.get(rs[0]["step"]) if rs[0]["step"] is not None else None
        if p in counter:
            counter[p] += 1
        label = {"warm": "Warm-up", "cool": "Cool-down", "int": f"Rep {counter['int']}",
                 "rec": f"Recovery {counter['rec']}", "lap": f"Lap {counter['lap']}",
                 "easy": "Easy part" if counter["easy"] <= 1 else f"Easy part {counter['easy']}",
                 "km": f"km {counter['km']}"}[p]
        sections.append(_section(rs, p, label, _target(step)))

    total = _section(laps, "total", "Total")
    total["share_above_easy"] = _round((_share_above(recs, EASY_LIMIT) or 0) * 100)
    result = {"ok": True, "interval": interval, "per_km": per_km, "sections": sections, "total": total,
                "start": laps[0]["start"].isoformat() if laps[0]["start"] else None,
                "workout": bool(steps)}
    if interval:
        result["intervals"] = _summary([a for a in sections if a["phase"] == "int"])
        rec = [a for a in sections if a["phase"] == "rec"]
        if rec:
            result["recovery"] = {
                "n": len(rec), "time_s": _round(statistics.mean(a["time_s"] for a in rec)),
                "hr_end_min": min((a["hr_end"] for a in rec if a["hr_end"]), default=None),
                "hr_end_max": max((a["hr_end"] for a in rec if a["hr_end"]), default=None),
            }
    return result


def _summary(ints: list) -> dict:
    def values(k):
        return [a[k] for a in ints if a.get(k) is not None]

    def range(k):
        w = values(k)
        return {"min": min(w), "max": max(w), "mean": _round(statistics.mean(w))} if w else None

    z = {"n": len(ints), "time_s": _round(statistics.mean(values("time_s"))) if values("time_s") else None,
         "grade_pct": _round(statistics.mean(values("grade_pct")), 1) if values("grade_pct") else None,
         "vam": range("vam"), "gap_s": range("gap_s"), "pace_s": range("pace_s"),
         "hr_avg": range("hr_avg"), "hr_end": range("hr_end"), "hr_last60": range("hr_last60")}
    uphill = (z["grade_pct"] or 0) >= 5
    z["uphill"] = uphill
    # output first -> second half of the reps: uphill VAM, otherwise GAP (smaller = faster)
    if len(ints) >= 2:
        h = len(ints) // 2
        front, back = ints[:h], ints[-h:]
        if uphill and all(a.get("vam") for a in ints):
            z["output_change_pct"] = _round((statistics.mean(a["vam"] for a in back)
                                                 / statistics.mean(a["vam"] for a in front) - 1) * 100, 1)
        elif all(a.get("gap_s") for a in ints):
            z["output_change_pct"] = _round((statistics.mean(a["gap_s"] for a in front)
                                                 / statistics.mean(a["gap_s"] for a in back) - 1) * 100, 1)
        a, b = ints[0], ints[-1]
        if a.get("hr_avg") and b.get("hr_avg"):
            z["hr_drift"] = b["hr_avg"] - a["hr_avg"]
    gap = values("gap_s")
    if len(gap) >= 2:
        z["gap_cv_pct"] = _round(statistics.pstdev(gap) / statistics.mean(gap) * 100, 1)
    vam = values("vam")
    if uphill and len(vam) >= 2:
        z["vam_cv_pct"] = _round(statistics.pstdev(vam) / statistics.mean(vam) * 100, 1)
    return z


# ---------------------------------------------------------------- Plan, checks, comparison

def _plan(base: Path) -> dict:
    try:
        with (base / "coach" / "training_plan.json").open(encoding="utf-8-sig") as f:
            return json.load(f)
    except Exception:
        return {}


def _number_range(text) -> list[int] | None:
    m = re.search(r"(\d[\d.,]*)\s*[–\-—]\s*(\d[\d.,]*)", str(text or ""))
    if not m:
        return None
    return [int(re.sub(r"[.,]", "", m.group(1))), int(re.sub(r"[.,]", "", m.group(2)))]


def _pace(s) -> str:
    if not s:
        return "–"
    s = int(round(s))
    return f"{s // 60}:{s % 60:02d}"


def _thousands(v) -> str:
    return f"{v:,}" if isinstance(v, int) else str(v)


def _f1(v) -> str:
    return f"{v:.1f}"


def _sign(v) -> str:
    return f"{v:+.0f}".replace("-", "−")


def checks(e: dict, plan: dict, day: dict | None) -> list[dict]:
    """Individual checks: {id, st (ok/warn/info), t (long text), short (for the finding), prio}."""
    h: list[dict] = []
    add = lambda id_, st, t, short=None, prio=5: h.append({"id": id_, "st": st, "t": t, "short": short, "prio": prio})
    athlete = plan.get("athlete") or {}
    threshold = athlete.get("lactate_threshold_hr") or 180
    plan_hf = _number_range((day or {}).get("target_hr"))
    if e.get("interval"):
        ints = [a for a in e["sections"] if a["phase"] == "int"]
        z = e["intervals"]
        target = next((a["target_hr"] for a in ints if a.get("target_hr") and a["target_hr"][0]), None) or plan_hf
        hr = z.get("hr_avg")
        if target and hr:
            if hr["max"] > target[1]:
                add("hr_target", "warn", f"Avg HR of the reps {hr['min']}–{hr['max']}, partly above the target {target[0]}–{target[1]}", "HR above target", 3)
            elif hr["min"] < target[0]:
                add("hr_target", "info", f"Avg HR of the reps {hr['min']}–{hr['max']}, partly below the target {target[0]}–{target[1]}", None, 6)
            else:
                add("hr_target", "ok", f"Avg HR of the reps {hr['min']}–{hr['max']} within the target {target[0]}–{target[1]}")
        l60 = [a["hr_last60"] for a in ints if a.get("hr_last60")]
        above = [v for v in l60 if v > threshold]
        if above:
            each = "of every rep " if len(above) == len(l60) else f"in {len(above)} of {len(l60)} reps "
            add("threshold", "warn", f"Last minute above threshold ({threshold}) in {len(above)} of {len(l60)} reps, up to {max(above)}",
                f"last minute {each}above threshold", 1)
        elif l60:
            add("threshold", "ok", f"Last minute of every rep below threshold {threshold} (max. {max(l60)})")
        size = "VAM" if z.get("uphill") else "GAP"
        start = None
        if len(ints) >= 3:
            rest = ints[1:]
            if z.get("uphill") and ints[0].get("vam") and all(a.get("vam") for a in rest):
                start = (ints[0]["vam"] / statistics.median(a["vam"] for a in rest) - 1) * 100
            elif ints[0].get("gap_s") and all(a.get("gap_s") for a in rest):
                start = (statistics.median(a["gap_s"] for a in rest) / ints[0]["gap_s"] - 1) * 100
        chg = z.get("output_change_pct")
        cv = z.get("vam_cv_pct") if z.get("uphill") else z.get("gap_cv_pct")
        if start is not None and start > (4 if z.get("uphill") else 3):
            t = f"rep 1 about {start:.0f} % stronger than the rest ({size})"
            if chg is not None and chg < -5:
                t += f", second half {_sign(chg)} % vs. the first"
            add("pacing", "warn", "Started too fast: " + t, "rep 1 started too fast", 2)
        elif chg is not None and chg < -5:
            add("pacing", "warn", f"Drop-off: {size} second half {_sign(chg)} % vs. the first",
                f"output {_sign(chg)} % in the 2nd half", 2)
        elif chg is not None:
            add("pacing", "ok", f"Even: {size} second half {_sign(chg)} % vs. the first, variation ±{_f1(cv or 0)} %")
        if z.get("hr_drift") is not None and z["hr_drift"] >= 4:
            add("drift", "info", f"HR drift +{z['hr_drift']} bpm from rep 1 to rep {len(ints)}", None, 7)
        targets = (day or {}).get("targets")
        vam_plan = _number_range(targets.get("vam")) if isinstance(targets, dict) else None
        if vam_plan and z.get("uphill") and z.get("vam"):
            v = z["vam"]
            if v["max"] > vam_plan[1] * 1.03:
                add("vam_plan", "warn", f"VAM {_thousands(v['min'])}–{_thousands(v['max'])} m/h, plan {_thousands(vam_plan[0])}–{_thousands(vam_plan[1])}", "VAM above plan", 4)
            elif v["min"] < vam_plan[0] * 0.97:
                add("vam_plan", "info", f"VAM {_thousands(v['min'])}–{_thousands(v['max'])} m/h, plan {_thousands(vam_plan[0])}–{_thousands(vam_plan[1])}", None, 6)
            else:
                add("vam_plan", "ok", f"VAM {_thousands(v['min'])}–{_thousands(v['max'])} m/h within the plan {_thousands(vam_plan[0])}–{_thousands(vam_plan[1])}")
        rec = e.get("recovery")
        if rec:
            add("recovery", "info", f"Recovery avg {_pace(rec['time_s'])} min, HR at end {rec['hr_end_min']}–{rec['hr_end_max']}", None, 8)
        too_fast = []
        for a in e["sections"]:
            if a["phase"] in ("warm", "cool", "easy") and a.get("hr_avg"):
                limit = (a.get("target_hr") or [None, EASY_LIMIT])[1]
                if a["hr_avg"] > limit:
                    too_fast.append((a["label"], a["hr_avg"], limit))
                else:
                    add(f"{a['phase']}_hf", "ok", f"{a['label']}{'' if a['phase'] == 'easy' else ' easy'}: avg HR {a['hr_avg']} (under {limit})")
        if too_fast:
            names = " and ".join(x[0] for x in too_fast).replace("Warm-up and Cool-down", "Warm-up and cool-down").replace(" and Easy part", " and easy part")
            add("warm_cool_hr", "warn", f"{names} too fast: avg HR {' / '.join(str(x[1]) for x in too_fast)} (target under {too_fast[0][2]})",
                f"{names.replace('Warm-up and cool-down', 'warm-up/cool-down').lower()} too fast", 5)
    else:
        g = e["total"]
        m = re.search(r"(?:under|below|<)\s*(\d{2,3})", str((day or {}).get("target_hr") or ""), re.I)
        limit = int(m.group(1)) if m else None
        easy = bool(limit) or (day or {}).get("type") in ("easy_run", "long_run")
        if limit and g.get("hr_avg"):
            if g["hr_avg"] < limit:
                add("hr_target", "ok", f"Avg HR {g['hr_avg']} below the target {limit}")
            else:
                add("hr_target", "warn", f"Avg HR {g['hr_avg']}, target under {limit}", "avg HR above target", 2)
        a = g.get("share_above_easy")
        if a is not None:
            if easy and a > 10:
                add("share", "warn", f"{a} % of the time at HR {EASY_LIMIT} or higher", f"{a} % of the time above HR {EASY_LIMIT}", 1)
            elif easy:
                add("share", "ok", f"Only {a} % of the time at HR {EASY_LIMIT} or higher")
            else:
                add("share", "info", f"{a} % of the time at HR {EASY_LIMIT} or higher", None, 6)
    return h


def _finding(e: dict, pr: list[dict]) -> str:
    """One sentence: structure and main metric, then the most important deviations."""
    g = e["total"]
    if e.get("interval"):
        z = e["intervals"]
        part = f"{z['n']} × {_pace(z['time_s'])}" + (" strides" if (z.get("time_s") or 99) <= 45 else "")
        if z.get("uphill"):
            part += f" uphill ({_f1(z['grade_pct'] or 0)} %)"
            if z.get("vam"):
                part += f", VAM avg {_thousands(z['vam']['mean'])}"
        if z.get("gap_s"):
            part += f", GAP avg {_pace(z['gap_s']['mean'])}"
        if z.get("hr_avg"):
            part += f", avg HR {z['hr_avg']['mean']}"
    else:
        km = (g.get("dist_m") or 0) / 1000
        part = f"{_f1(km)} km, {_thousands(g.get('up_m') or 0)} m gain, GAP avg {_pace(g.get('gap_s'))}, avg HR {g.get('hr_avg') or '–'}"
    warn = sorted([p for p in pr if p["st"] == "warn" and p.get("short")], key=lambda p: p["prio"])
    if not warn:
        rated = any(p["st"] == "ok" for p in pr)
        return part + (" – everything on target." if rated else ".")
    rest = f" (+{len(warn) - 2} more)" if len(warn) > 2 else ""
    return part + " – " + "; ".join(p["short"] for p in warn[:2]) + rest + "."


def _comparison(base: Path, aid: str, e: dict) -> dict | None:
    """Last earlier interval session of the same kind (uphill or flat)."""
    if not e.get("interval"):
        return None
    path = base / "data" / "activities_summary.csv"
    try:
        with path.open(encoding="utf-8-sig", newline="") as f:
            rows = list(csv.DictReader(f))
    except OSError:
        return None
    own = next((z for z in rows if z.get("activity_id") == aid), None)
    day = (own or {}).get("date") or (e.get("start") or "")[:16].replace("T", " ")
    from datetime import datetime
    try:
        reference = datetime.fromisoformat(day[:10])
    except ValueError:
        return None
    candidates = [z for z in rows if z.get("activity_id") and z.get("activity_id") != aid
                  and re.search(r"run", z.get("type") or "", re.I) and (z.get("date") or "") < day]
    candidates.sort(key=lambda z: z["date"], reverse=True)
    uphill = e["intervals"].get("uphill")
    for z in candidates[:COMPARE_MAX_FILES]:
        try:
            if (reference - datetime.fromisoformat(z["date"][:10])).days > COMPARE_DAYS:
                break
        except ValueError:
            continue
        others = _analysis_cached(base, z["activity_id"])
        if not others or not others.get("interval") or others["intervals"].get("uphill") != uphill:
            continue
        a_t, b_t = e["intervals"].get("time_s") or 0, others["intervals"].get("time_s") or 0
        if not a_t or not b_t or not 0.5 <= b_t / a_t <= 2:
            continue
        iz = others["intervals"]
        return {"id": z["activity_id"], "date": z["date"], "name": z.get("name"), "n": iz["n"],
                "time_s": iz["time_s"], "grade_pct": iz.get("grade_pct"),
                "vam": (iz.get("vam") or {}).get("mean"), "gap_s": (iz.get("gap_s") or {}).get("mean"),
                "hr_avg": (iz.get("hr_avg") or {}).get("mean"), "hr_end": (iz.get("hr_end") or {}).get("mean")}
    return None


_CACHE_FILE: Path | None = None
CACHE_VERSION = 4  # increase when the analysis changes (old entries are then recalculated)


def cache_file(path: Path) -> None:
    """Also keep analyses on disk (only in the dashboard folder, never in data/)."""
    global _CACHE_FILE
    _CACHE_FILE = path
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
        if raw.get("version") == CACHE_VERSION:
            with _LOCK:
                for aid, (mtime, e) in raw.get("sessions", {}).items():
                    _CACHE.setdefault(aid, (mtime, e))
    except Exception:
        pass


def _save_cache() -> None:
    if not _CACHE_FILE:
        return
    try:
        _CACHE_FILE.parent.mkdir(parents=True, exist_ok=True)
        with _LOCK:
            data = {"version": CACHE_VERSION, "sessions": {k: [m, e] for k, (m, e) in _CACHE.items()}}
        tmp = _CACHE_FILE.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        tmp.replace(_CACHE_FILE)
    except Exception:
        pass


def _analysis_cached(base: Path, aid: str, save: bool = True) -> dict | None:
    path = fit_path(base, aid)
    if not path:
        return None
    mtime = path.stat().st_mtime
    with _LOCK:
        hits = _CACHE.get(aid)
    if hits and hits[0] == mtime:
        return hits[1]
    try:
        e = analyse(path)
    except Exception as ex:
        e = {"ok": False, "error": f"FIT file cannot be analysed: {ex}"}
    with _LOCK:
        _CACHE[aid] = (mtime, e)
    if save:
        _save_cache()
    return e


# ---------------------------------------------------------------- Progress (all interval sessions)

PROGRESS_DAYS = 240
_PRECOMPUTE = {"running": False}


def _runs(base: Path, days: int) -> list[dict]:
    from datetime import date
    try:
        with (base / "data" / "activities_summary.csv").open(encoding="utf-8-sig", newline="") as f:
            rows = list(csv.DictReader(f))
    except OSError:
        return []
    limit = (date.today() - timedelta(days=days)).isoformat()
    return [z for z in rows if z.get("activity_id") and re.search(r"run", z.get("type") or "", re.I)
            and (z.get("date") or "") >= limit]


def precompute(base: Path, days: int = PROGRESS_DAYS) -> None:
    """Analyse all runs of the period in the background (for the progress tab)."""
    import time
    with _LOCK:
        if _PRECOMPUTE["running"] or fitparse is None:
            return
        _PRECOMPUTE["running"] = True
    try:
        new = 0
        for z in sorted(_runs(base, days), key=lambda z: z["date"], reverse=True):
            path = fit_path(base, z["activity_id"])
            if not path:
                continue
            with _LOCK:
                t = _CACHE.get(z["activity_id"])
            if t and t[0] == path.stat().st_mtime:
                continue
            _analysis_cached(base, z["activity_id"], save=False)
            new += 1
            if new % 10 == 0:
                _save_cache()
            time.sleep(0.02)
        if new:
            _save_cache()
    finally:
        with _LOCK:
            _PRECOMPUTE["running"] = False


def progress(base: Path, days: int = PROGRESS_DAYS) -> dict:
    """Metrics of all interval sessions (uphill and flat). Does not analyse itself but takes
    what is already calculated and starts the background analysis for the rest."""
    if fitparse is None:
        return {"ok": False, "error": f"Library fitparse missing ({IMPORT_ERROR})"}
    plan = _plan(base)
    title = {t.get("date"): t.get("title") or "" for t in plan.get("days") or []}
    runs = _runs(base, days)
    sessions, pending = [], 0
    for z in runs:
        aid = z["activity_id"]
        path = fit_path(base, aid)
        if not path:
            continue
        with _LOCK:
            t = _CACHE.get(aid)
        if not t or t[0] != path.stat().st_mtime:
            pending += 1
            continue
        e = t[1]
        if not e or not e.get("ok") or not e.get("interval"):
            continue
        iz = e["intervals"]
        if (iz.get("time_s") or 0) < 60:  # strides: no meaningful VAM/GAP progress
            continue
        name = z.get("name") or ""
        sessions.append({
            "id": aid, "date": z["date"], "name": name, "n": iz["n"], "time_s": iz["time_s"],
            "grade_pct": iz.get("grade_pct"), "uphill": bool(iz.get("uphill")),
            "vam": (iz.get("vam") or {}).get("mean"), "gap_s": (iz.get("gap_s") or {}).get("mean"),
            "pace_s": (iz.get("pace_s") or {}).get("mean"), "hr_avg": (iz.get("hr_avg") or {}).get("mean"),
            "hr_end": (iz.get("hr_end") or {}).get("mean"), "change_pct": iz.get("output_change_pct"),
            "test": bool(re.search(r"\btest", name + " " + title.get(z["date"][:10], ""), re.I)),
        })
    if pending:
        threading.Thread(target=precompute, args=(base, days), daemon=True).start()
    sessions.sort(key=lambda x: x["date"])
    return {"ok": True, "sessions": sessions, "open": pending, "total": len(runs), "days": days}


def evaluation(base: Path, aid: str) -> dict:
    if fitparse is None:
        return {"ok": False, "error": f"Library fitparse missing ({IMPORT_ERROR}) – restart the dashboard"}
    if not fit_path(base, aid):
        return {"ok": False, "error": "FIT file not available yet – please sync"}
    e = _analysis_cached(base, aid)
    if not e or not e.get("ok"):
        return e or {"ok": False, "error": "no analysis"}
    plan = _plan(base)
    date_str = (e.get("start") or "")[:10]
    day = next((t for t in plan.get("days") or [] if t.get("date") == date_str), None)
    result = dict(e)
    pr = checks(e, plan, day)
    result["checks"] = sorted(pr, key=lambda p: ({"warn": 0, "info": 2, "ok": 1}[p["st"]], p["prio"]))
    result["finding"] = _finding(e, pr)
    result["met"] = sum(1 for p in pr if p["st"] == "ok")
    result["rated"] = sum(1 for p in pr if p["st"] in ("ok", "warn"))
    result["hints"] = result["checks"]  # short name
    result["comparison"] = _comparison(base, aid, e)
    result["gap_method"] = "Minetti (2002), grade per ~20 m"
    return result
