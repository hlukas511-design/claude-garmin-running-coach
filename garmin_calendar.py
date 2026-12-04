# /// script
# requires-python = ">=3.11"
# dependencies = ["garminconnect>=0.3", "curl_cffi"]
# ///
"""Puts the sessions from coach/training_plan.json as workouts into the Garmin Connect calendar.

Usage (or double-click windows\garmin_calendar.cmd on Windows / mac-linux/garmin_calendar.command on macOS and Linux):
  uv run garmin_calendar.py              add (or update) all plan days from today
  uv run garmin_calendar.py --test       only show what would be added (no login, nothing is changed)
  uv run garmin_calendar.py --remove  delete all upcoming workouts created by this script
  uv run garmin_calendar.py --auto       for the Sync button in the dashboard: only upload when the plan has
                                         changed; never asks for a login (exit code 3 = login needed)

How it works
- One workout "Coach · <title>" per plan day (except rest days); if a run day contains "strength NN min", an extra strength workout is added.
- Structured sessions (intervals) come from the field "workout" of a day, otherwise a single
  time step with the HR target from "target_hr" ("under 150", "125–140", "168–176").
- The script remembers in coach/garmin_workouts.json what it created. On every run its own upcoming
  workouts are deleted and created again – plan changes arrive automatically that way.
  Workouts you created yourself in Garmin Connect are never touched.
- Login: on the first run the script asks for e-mail and password in the window (MFA code if needed).
  After that only the tokens in ~/.garminconnect (Windows: %USERPROFILE%\\.garminconnect) are used; the password is not stored.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from datetime import date
from getpass import getpass
from pathlib import Path

BASE = Path(__file__).resolve().parent
PLAN = BASE / "coach" / "training_plan.json"
STATE = BASE / "coach" / "garmin_workouts.json"
TOKENS = Path.home() / ".garminconnect"
PREFIX = "Coach · "

SPORT = {  # Garmin sportType
    "running": (1, "running"), "cycling": (2, "cycling"), "other": (3, "other"),
    "strength": (5, "strength_training"), "cardio": (6, "cardio_training"), "yoga": (7, "yoga"),
}
PLAN_SPORT = {"easy_run": "running", "quality_run": "running", "long_run": "running", "race": "running",
              "easy_ride": "cycling", "quality_ride": "cycling", "long_ride": "cycling",
              "bike": "cycling", "ski_tour": "other", "strength": "strength", "bouldering": "other"}
STEP = {"warmup": (1, "warmup"), "cooldown": (2, "cooldown"), "interval": (3, "interval"),
        "recovery": (4, "recovery"), "rest": (5, "rest"), "repeat": (6, "repeat"), "other": (7, "other")}


# ---------------------------------------------------------------- Building the workout JSON
def hr_range(text) -> tuple[int, int] | None:
    if text is None:
        return None
    if isinstance(text, (list, tuple)) and len(text) == 2:
        return int(text[0]), int(text[1])
    s = str(text)
    figures = [int(z) for z in re.findall(r"\d{2,3}", s)]
    if re.search(r"under|below|<|max", s, re.I) and figures:
        return 100, figures[0]
    if len(figures) >= 2:
        return figures[0], figures[1]
    return None


def power_range(s: dict):
    """Step power target: "power": [lo, hi] in watts, or "ftp_pct": [lo, hi] with athlete.ftp_w from the plan."""
    if isinstance(s.get("power"), (list, tuple)) and len(s["power"]) == 2:
        return int(s["power"][0]), int(s["power"][1])
    if isinstance(s.get("ftp_pct"), (list, tuple)) and len(s["ftp_pct"]) == 2 and FTP_W:
        return round(s["ftp_pct"][0] * FTP_W / 100), round(s["ftp_pct"][1] * FTP_W / 100)
    return None


def step(num: int, kind: str, sport, *, sec=None, hr=None, power=None, note=None) -> dict:
    d = {"type": "ExecutableStepDTO", "stepOrder": num,
         "stepType": {"stepTypeId": STEP[kind][0], "stepTypeKey": STEP[kind][1]}}
    if sec:
        d["endCondition"] = {"conditionTypeId": 2, "conditionTypeKey": "time"}
        d["endConditionValue"] = int(sec)
    else:  # until lap button
        d["endCondition"] = {"conditionTypeId": 1, "conditionTypeKey": "lap.button"}
    if power:  # watts; power wins over HR (HR lags behind on the bike)
        d["targetType"] = {"workoutTargetTypeId": 2, "workoutTargetTypeKey": "power.zone"}
        d["targetValueOne"], d["targetValueTwo"] = power
    elif hr:
        d["targetType"] = {"workoutTargetTypeId": 4, "workoutTargetTypeKey": "heart.rate.zone"}
        d["targetValueOne"], d["targetValueTwo"] = hr
    else:
        d["targetType"] = {"workoutTargetTypeId": 1, "workoutTargetTypeKey": "no.target"}
    if note:
        d["description"] = str(note)[:500]
    return d


def steps_from_definition(defs: list, sport, start: int = 1) -> tuple[list, int]:
    """Compact format from training_plan.json:
    {"type": "warmup|interval|recovery|cooldown|other", "min": 15 | "sec": 20 | (neither = lap button), "hr": [lo, hi],
     "power": [lo, hi] (W) | "ftp_pct": [lo, hi] (% of athlete.ftp_w), "note": "…"}
    {"repeat": 6, "steps": [ … ]}"""
    out, num = [], start
    for s in defs:
        if "repeat" in s:
            inner, num_inner = steps_from_definition(s.get("steps", []), sport, num + 1)
            out.append({"type": "RepeatGroupDTO", "stepOrder": num,
                        "stepType": {"stepTypeId": 6, "stepTypeKey": "repeat"},
                        "numberOfIterations": int(s["repeat"]), "smartRepeat": False,
                        "endCondition": {"conditionTypeId": 7, "conditionTypeKey": "iterations"},
                        "endConditionValue": int(s["repeat"]), "workoutSteps": inner})
            num = num_inner
            continue
        sec = s.get("sec") or (s["min"] * 60 if s.get("min") else None)
        out.append(step(num, s.get("type", "interval"), sport, sec=sec, hr=hr_range(s.get("hr")), power=power_range(s), note=s.get("note")))
        num += 1
    return out, num


def workout_json(name: str, sport_key: str, steps: list, description: str) -> dict:
    sid, skey = SPORT[sport_key]
    return {"workoutName": name[:80], "description": description[:1000],
            "sportType": {"sportTypeId": sid, "sportTypeKey": skey},
            "workoutSegments": [{"segmentOrder": 1, "sportType": {"sportTypeId": sid, "sportTypeKey": skey},
                                 "workoutSteps": steps}]}


def session_text(x: dict, with_title: bool) -> str:
    """One structured plan session as plain lines: steps, exercises ("Name – dose"), notes."""
    as_list = lambda v: [str(i) for i in (v if isinstance(v, list) else [v] if v else [])]
    lines = [x["title"]] if with_title and x.get("title") else []
    lines += [f"{i}. {t}" for i, t in enumerate(as_list(x.get("steps")), 1)] if len(as_list(x.get("steps"))) > 1 else as_list(x.get("steps"))
    for e in x.get("exercises") or []:
        e = e if isinstance(e, dict) else {"name": str(e)}
        lines.append("• " + " – ".join(t for t in (str(e.get("name") or ""), str(e.get("dose") or "")) if t))
    lines += [f"({t})" for t in as_list(x.get("notes"))]
    return "\n".join(lines)


MAIN_SPORT = "running"  # athlete.main_sport from the plan, set in main()
FTP_W = None  # athlete.ftp_w from the plan (power targets in % FTP), set in main()


def workouts_for_day(day: dict) -> list[tuple[str, dict]]:
    kind = day.get("type")
    if kind == "rest" or not day.get("duration_min"):
        return []
    sport = PLAN_SPORT.get(kind, "other")
    if kind == "race" and MAIN_SPORT == "cycling":
        sport = "cycling"
    title = day.get("title") or kind
    description = " ".join(x for x in [day.get("details") or "", f"Alternative: {day['alternative']}" if day.get("alternative") else ""] if x)
    minutes = int(day["duration_min"])
    strength = re.search(r"strength\s*(\d+)\s*min", day.get("details") or "", re.I)
    strength_min = int(strength.group(1)) if strength and sport != "strength" and int(strength.group(1)) < minutes else 0
    k_text = (day.get("details") or "")[strength.start():] if strength else ""
    sessions = [x for x in day.get("sessions") or [] if isinstance(x, dict)]
    if sessions:  # structured plan: one line per step / exercise (easier to read on the watch)
        main = [x for x in sessions if x.get("type") != "strength" or sport == "strength"]
        extra = next((x for x in sessions if x.get("type") == "strength" and sport != "strength"), None)
        alt = f"\nAlternative: {day['alternative']}" if day.get("alternative") else ""
        description = "\n\n".join(session_text(x, len(sessions) > 1) for x in main) + alt
        if extra:
            k_text = session_text(extra, False)
            if isinstance(extra.get("duration_min"), (int, float)) and extra["duration_min"] < minutes:
                strength_min = int(extra["duration_min"])
    if day.get("workout"):
        steps, _ = steps_from_definition(day["workout"], sport)
    else:
        steps = [step(1, "interval" if sport == "running" else "other", sport,
                            sec=(minutes - strength_min) * 60, hr=hr_range(day.get("target_hr")), note=title)]
    result = [(sport, workout_json(PREFIX + title, sport, steps, description))]
    if strength_min:
        result.append(("strength", workout_json(PREFIX + "Strength", "strength",
                                                  [step(1, "other", "strength", sec=strength_min * 60, note=k_text[:200])], k_text)))
    return result


# ---------------------------------------------------------------- Garmin
def login(interactive: bool = True):
    from garminconnect import Garmin
    try:
        g = Garmin()
        g.login(str(TOKENS))
        return g
    except Exception:
        if not interactive:
            print("GARMIN-CALENDAR: login needed – run garmin_calendar (.cmd on Windows, .command on macOS/Linux) once")
            sys.exit(3)
        print("First login to Garmin Connect (the password is not stored, only the tokens).")
        email = input("E-mail: ").strip()
        pw = getpass("Password: ")
        try:
            g = Garmin(email, pw, prompt_mfa=lambda: input("MFA code: ").strip())
        except TypeError:
            g = Garmin(email, pw)
        TOKENS.mkdir(exist_ok=True)
        g.login(str(TOKENS))
        return g


def fingerprint(w: dict) -> str:
    return hashlib.sha1(json.dumps(w, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()[:16]


def load_state() -> dict:
    try:
        return json.loads(STATE.read_text(encoding="utf-8"))
    except Exception:
        return {"workouts": []}


def save_state(state: dict):
    STATE.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--test", action="store_true")
    ap.add_argument("--remove", action="store_true")
    ap.add_argument("--auto", action="store_true")
    a = ap.parse_args()
    today = date.today().isoformat()
    plan = json.loads(PLAN.read_text(encoding="utf-8-sig"))
    global MAIN_SPORT, FTP_W
    MAIN_SPORT = str((plan.get("athlete") or {}).get("main_sport") or "running").lower()
    FTP_W = (plan.get("athlete") or {}).get("ftp_w") or None
    days = [t for t in plan.get("days", []) if t.get("date", "") >= today]

    planned = [(t["date"], *w) for t in days for w in workouts_for_day(t)]
    if a.test:
        for d, sport, w in planned:
            print(f"\n{d}  [{sport}]  {w['workoutName']}")
            print(json.dumps(w["workoutSegments"][0]["workoutSteps"], ensure_ascii=False, indent=1)[:1500])
        print(f"\n{len(planned)} workouts would be added (test, nothing changed).")
        return

    state = load_state()
    if a.auto and not a.remove:
        new = sorted(f"{d}|{fingerprint(w)}" for d, _s, w in planned)
        old = sorted(f"{e['date']}|{e.get('hash', '')}" for e in state.get("workouts", []) if e["date"] >= today)
        if new == old:
            print(f"GARMIN-CALENDAR: plan unchanged – {len(new)} workouts are already scheduled")
            return
    g = login(interactive=not a.auto)
    # remove own upcoming workouts (past ones stay as history)
    keep = []
    for e in state.get("workouts", []):
        if e["date"] >= today:
            try:
                g.delete_workout(e["workout_id"])
                print(f"removed: {e['date']} {e['name']}")
            except Exception as ex:
                print(f"  (could not delete {e['workout_id']}: {ex})")
        else:
            keep.append(e)
    state["workouts"] = keep
    if a.remove:
        save_state(state)
        print("Done: upcoming coach workouts removed.")
        return

    ok = error = 0
    for d, sport, w in planned:
        try:
            r = g.upload_workout(w)
            wid = r.get("workoutId") if isinstance(r, dict) else None
            if not wid:
                raise RuntimeError(f"no workoutId in response: {str(r)[:200]}")
            g.schedule_workout(wid, d)
            state["workouts"].append({"date": d, "workout_id": wid, "name": w["workoutName"], "hash": fingerprint(w)})
            print(f"scheduled: {d}  {w['workoutName']}")
            ok += 1
        except Exception as ex:
            print(f"ERROR for {d} {w['workoutName']}: {ex}")
            error += 1
    state["updated"] = date.today().isoformat()
    save_state(state)
    print(f"GARMIN-CALENDAR: {ok} workouts scheduled" + (f", {error} failed" if error else ""))
    if error:
        sys.exit(1)
    print("\nDone. Sync the watch with the Garmin Connect app, then the sessions appear in the training calendar of the watch.")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(1)
