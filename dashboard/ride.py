"""Ride analysis from the FIT file of a bike activity (indoor and outdoor), used by session.py.

Raw values only – nothing here depends on the FTP, so the cached analysis stays valid when the FTP changes:
per-second power series → average / normalised power, kJ, best efforts (5 s … 60 min), time per 10-W bin
(power zones are computed later with the current FTP), sections (workout steps, interval laps or blocks),
aerobic decoupling, cadence; outdoors also speed and climbing. Rides without power get HR, speed and climbs.

Normalised power (Coggan): 30-s rolling mean of power, 4th power averaged, 4th root. Gaps in the recording up
to 30 s (smart recording outdoors) are filled with the last value; longer gaps (stops, pauses) are left out.
"""
from __future__ import annotations

import io
import re
import statistics
from datetime import timedelta

BEST_S = [5, 60, 300, 1200, 3600]
INDOOR = re.compile(r"virtual|indoor|trainer", re.I)
STEP_PHASE = {
    "warmup": "warm", 2: "warm", "cooldown": "cool", 3: "cool",
    "active": "int", 0: "int", "interval": "int", 5: "int",
    "rest": "rec", 1: "rec", "recovery": "rec", 4: "rec",
}


def _r(v, n=0):
    if v is None:
        return None
    return round(v, n) if n else int(round(v))


def read_fit(data: bytes, fitparse) -> dict:
    ff = fitparse.FitFile(io.BytesIO(data))
    recs, laps, steps, sport, sub, timer, dist = [], [], {}, None, None, None, None
    for m in ff.get_messages():
        if m.name == "record":
            v = m.get_values()
            t = v.get("timestamp")
            if t is None:
                continue
            alt = v.get("enhanced_altitude")
            if alt is None:
                alt = v.get("altitude")
            spd = v.get("enhanced_speed")
            if spd is None:
                spd = v.get("speed")
            recs.append({"t": t, "d": v.get("distance"), "a": alt, "hr": v.get("heart_rate"),
                         "p": v.get("power"), "c": v.get("cadence"), "s": spd})
        elif m.name == "lap":
            laps.append(m.get_values())
        elif m.name == "workout_step":
            v = m.get_values()
            if v.get("message_index") is not None:
                steps[v["message_index"]] = v
        elif m.name == "session" and sport is None:
            v = m.get_values()
            sport, sub = v.get("sport"), v.get("sub_sport")
            timer, dist = v.get("total_timer_time"), v.get("total_distance")
    recs.sort(key=lambda r: r["t"])
    return {"recs": recs, "laps": laps, "steps": steps, "sport": sport, "sub_sport": sub, "timer_s": timer, "dist_m": dist}


def is_ride(sport) -> bool:
    return str(sport or "").lower() in ("cycling", "2", "e_biking", "21")


def _seconds(recs: list) -> list[dict]:
    """1-Hz series; gaps ≤ 30 s filled with the last record (smart recording outdoors), longer gaps = pauses."""
    out = []
    for i, r in enumerate(recs):
        out.append(r)
        if i + 1 < len(recs):
            gap = int((recs[i + 1]["t"] - r["t"]).total_seconds())
            if 1 < gap <= 30:
                out.extend([r] * (gap - 1))
    return out


def _np(p: list) -> float | None:
    if len(p) < 60:
        return None
    roll, acc = [], sum(p[:30])
    for i in range(30, len(p) + 1):
        roll.append(acc / 30)
        if i < len(p):
            acc += p[i] - p[i - 30]
    return (sum(x ** 4 for x in roll) / len(roll)) ** 0.25 if roll else None


def _best(p: list, secs: int) -> float | None:
    if len(p) < secs:
        return None
    acc = sum(p[:secs]); best = acc
    for i in range(secs, len(p)):
        acc += p[i] - p[i - secs]
        if acc > best:
            best = acc
    return best / secs


def _climb(recs: list) -> tuple[float, float]:
    up = down = 0.0
    anchor = next((r["a"] for r in recs if r["a"] is not None), None)
    for r in recs:
        a = r["a"]
        if a is None or anchor is None:
            continue
        if a - anchor >= 2:
            up += a - anchor; anchor = a
        elif anchor - a >= 2:
            down += anchor - a; anchor = a
    return up, down


def _block(recs: list, phase: str, label: str, indoor: bool, target_w=None, timer=None, dist_fit=None) -> dict:
    """timer / dist_fit: the watch's own timer time and distance (lap or session) – used when known, so the
    totals match Garmin Connect; otherwise counted from the records."""
    sec = _seconds(recs)
    p = [r["p"] for r in sec if isinstance(r["p"], (int, float))]
    hr = [r["hr"] for r in sec if r["hr"]]
    cad = [r["c"] for r in sec if r["c"]]
    time_s = round(timer) if timer and timer > 0 else len(sec)
    d0 = next((r["d"] for r in recs if r["d"] is not None), None)
    d1 = next((r["d"] for r in reversed(recs) if r["d"] is not None), None)
    dist = (d1 - d0) if d0 is not None and d1 is not None else 0
    if dist_fit:
        dist = dist_fit
    up, down = (0.0, 0.0) if indoor else _climb(recs)
    has_p = len(p) >= max(10, time_s * 0.5)
    return {
        "phase": phase, "label": label, "time_s": time_s,
        "dist_m": None if indoor else _r(dist), "up_m": None if indoor else _r(up), "down_m": None if indoor else _r(down),
        "speed_kmh": None if indoor or not time_s or dist < 100 else _r(dist / time_s * 3.6, 1),
        "vam": _r(up / (time_s / 3600)) if not indoor and up >= 30 and time_s else None,
        "power_avg": _r(statistics.mean(p)) if has_p else None,
        "power_np": _r(_np(p)) if has_p and time_s >= 300 else None,
        "power_max": max(p) if has_p else None,
        "hr_avg": _r(statistics.mean(hr)) if hr else None, "hr_max": max(hr) if hr else None,
        "hr_end": _r(statistics.mean(hr[-10:])) if hr else None,
        "cadence": _r(statistics.mean(cad)) if cad else None,
        "target_w": target_w,
    }


def _target_w(step: dict | None):
    if not step:
        return None
    lo, hi = step.get("custom_target_power_low"), step.get("custom_target_power_high")
    num = lambda v: isinstance(v, (int, float)) and not isinstance(v, bool)
    if num(lo) and num(hi) and hi > 0:
        # FIT: values ≥ 1000 = watts + 1000, below = % FTP (handled in session.py with the FTP)
        if lo >= 1000:
            return [int(lo - 1000), int(hi - 1000)]
        return {"pct": [int(lo), int(hi)]}
    return None


def analyse(fit: dict) -> dict:
    recs, raw_laps, steps = fit["recs"], fit["laps"], fit["steps"]
    if not recs:
        raise ValueError("FIT file contains no records")
    indoor = bool(INDOOR.search(str(fit.get("sub_sport") or ""))) or all(r["a"] is None for r in recs[:200])
    sec = _seconds(recs)
    power = [r["p"] for r in sec if isinstance(r["p"], (int, float))]
    has_power = len(power) >= len(sec) * 0.5 and len(power) >= 120

    # laps with their records
    laps = []
    for i, l in enumerate(raw_laps):
        st = l.get("start_time")
        dur = l.get("total_elapsed_time") or 0
        if not st:
            continue
        end = st + timedelta(seconds=dur)
        rr = [r for r in recs if st <= r["t"] <= end]
        if len(rr) < 5:
            continue
        lap = {"recs": rr, "step": l.get("wkt_step_index"), "time": l.get("total_timer_time") or dur, "num": i + 1,
               "dist": l.get("total_distance") or 0, "trigger": str(l.get("lap_trigger") or "manual")}
        if lap["time"] < 30 and laps and laps[-1]["step"] == lap["step"]:  # a few seconds after pressing lap twice
            laps[-1]["recs"].extend(rr); laps[-1]["time"] += lap["time"]; laps[-1]["dist"] += lap["dist"]
        else:
            laps.append(lap)

    # phases: workout steps → step intensity; otherwise interval laps by power (relative to the ride's NP)
    phases = None
    if steps and any(l["step"] is not None for l in laps):
        phases, last = [], "lap"
        for l in laps:
            s = steps.get(l["step"]) if l["step"] is not None else None
            if s is not None:
                last = STEP_PHASE.get(s.get("intensity"), "lap")
            phases.append(last)
    elif has_power and len(laps) >= 4 and sum(l["trigger"] in ("manual", "session_end") for l in laps) >= 0.8 * len(laps):
        # only laps pressed by hand (Zwift and most trainer apps also mark theirs as manual) – auto-laps every
        # 5 km or 10 min on hilly terrain differ in power without being intervals
        # interval laps = the clearly harder group: above the midpoint between the easiest and hardest lap,
        # and on average ≥ 15 % above the rest (steady rides with auto-laps stay steady)
        lap_p = []
        for l in laps:
            pp = [r["p"] for r in _seconds(l["recs"]) if isinstance(r["p"], (int, float))]
            lap_p.append(statistics.mean(pp) if pp else 0)
        usable = [p for p, l in zip(lap_p, laps) if l["time"] >= 45]
        mid = (min(usable) + max(usable)) / 2 if usable else 0
        rep = [lap_p[i] > mid and 45 <= l["time"] <= 3600 for i, l in enumerate(laps)]
        hi = [lap_p[i] for i in range(len(laps)) if rep[i]]
        lo = [lap_p[i] for i in range(len(laps)) if not rep[i] and laps[i]["time"] >= 45]
        if len(hi) < 2 or not lo or statistics.mean(hi) < 1.15 * statistics.mean(lo):
            rep = [False] * len(laps)
        if sum(rep) >= 2:
            first, last_i = rep.index(True), len(rep) - 1 - rep[::-1].index(True)
            phases = ["warm" if i < first else "cool" if i > last_i else "int" if rep[i] else "rec" for i in range(len(laps))]

    sections = []
    interval = bool(phases) and phases.count("int") >= 2
    if interval:
        groups = []
        for l, ph in zip(laps, phases):
            if groups and groups[-1][0] == ph and ph in ("warm", "cool"):
                groups[-1][1].extend(l["recs"]); groups[-1][3] += l["time"]; groups[-1][4] += l["dist"]
            else:
                groups.append([ph, list(l["recs"]), l["step"], l["time"], l["dist"]])
        n = {"int": 0, "rec": 0, "lap": 0}
        for ph, rr, stp, tm, dm in groups:
            if ph in n:
                n[ph] += 1
            label = {"warm": "Warm-up", "cool": "Cool-down", "int": f"Rep {n['int']}", "rec": f"Recovery {n['rec']}",
                     "lap": f"Lap {n['lap']}"}.get(ph, "Lap")
            sections.append(_block(rr, ph, label, indoor, _target_w(steps.get(stp)) if stp is not None else None, tm, dm))
    else:
        # steady ride: laps if there are a few sensible ones, otherwise blocks of 10 minutes
        use_laps = 3 <= len(laps) <= 40 and all(l["time"] >= 120 for l in laps[:-1])
        if use_laps:
            for i, l in enumerate(laps, 1):
                sections.append(_block(l["recs"], "lap", f"Lap {i}", indoor, None, l["time"], l["dist"]))
        else:
            start = recs[0]["t"]
            chunks: list[list] = [[]]
            for r in recs:
                if (r["t"] - start).total_seconds() >= 600 * len(chunks):
                    chunks.append([])
                chunks[-1].append(r)
            chunks = [c for c in chunks if c]
            if len(chunks) >= 2 and (chunks[-1][-1]["t"] - chunks[-1][0]["t"]).total_seconds() < 180:
                chunks[-2].extend(chunks.pop())  # short rest joins the block before
            for i, c in enumerate(chunks):
                end = f"{(i + 1) * 10} min" if i < len(chunks) - 1 else "end"
                sections.append(_block(c, "lap", f"{i * 10}–{end}", indoor))

    total = _block(recs, "total", "Total", indoor, None, fit.get("timer_s"), fit.get("dist_m"))
    hist = {}
    for w in power:
        b = int(w // 10) * 10
        hist[b] = hist.get(b, 0) + 1
    hr_hist = {}
    for r in sec:
        if r["hr"]:
            b = int(r["hr"] // 5) * 5
            hr_hist[b] = hr_hist.get(b, 0) + 1
    best = {str(s): _r(_best(power, s)) for s in BEST_S} if has_power else {}
    decoupling = None
    if has_power and not interval and len(sec) >= 2400:
        half = len(sec) // 2
        def ratio(part):
            pp = [r["p"] for r in part if isinstance(r["p"], (int, float))]
            hh = [r["hr"] for r in part if r["hr"]]
            return statistics.mean(pp) / statistics.mean(hh) if pp and hh and statistics.mean(hh) > 0 else None
        a, b = ratio(sec[:half]), ratio(sec[half:])
        if a and b:
            decoupling = _r((a - b) / a * 100, 1)
    result = {
        "ok": True, "kind": "ride", "indoor": indoor, "has_power": has_power, "interval": interval,
        "sections": sections, "total": total, "start": recs[0]["t"].isoformat(),
        "workout": bool(steps), "kj": _r(sum(power) / 1000) if has_power else None,
        "power_hist": hist if has_power else None, "hr_hist": hr_hist, "best": best, "decoupling_pct": decoupling,
    }
    if interval:
        ints = [s for s in sections if s["phase"] == "int"]
        pw = [s["power_avg"] for s in ints if s["power_avg"]]
        z = {"n": len(ints), "time_s": _r(statistics.mean(s["time_s"] for s in ints))}
        if pw:
            z["power"] = {"min": min(pw), "max": max(pw), "mean": _r(statistics.mean(pw))}
            if len(pw) >= 2:
                h = len(pw) // 2
                z["fade_pct"] = _r((statistics.mean(pw[-h:]) / statistics.mean(pw[:h]) - 1) * 100, 1)
                z["cv_pct"] = _r(statistics.pstdev(pw) / statistics.mean(pw) * 100, 1)
        hr = [s["hr_avg"] for s in ints if s["hr_avg"]]
        if hr:
            z["hr_avg"] = {"min": min(hr), "max": max(hr), "mean": _r(statistics.mean(hr))}
        result["intervals"] = z
    return result
