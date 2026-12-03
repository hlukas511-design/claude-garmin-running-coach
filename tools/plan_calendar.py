"""Calendar entries from the training plan – the plan file is the only source.

    python3 tools/plan_calendar.py                 entries from today on (JSON on stdout)
    python3 tools/plan_calendar.py --from 2026-12-07 --to 2026-12-13

For every plan day one all-day entry: {"date", "summary": "Training: <title>", "description"}. The description is
built from `sessions` (numbered parts, steps, exercises, notes), then target RPE and the alternative; without
`sessions` it uses `details`. Claude writes these texts into the calendar with the calendar connector (all-day,
shown as free, no reminders) – never by hand, so calendar, dashboard and watch always say the same.
"""
from __future__ import annotations

import argparse
import json
import sys
from datetime import date
from pathlib import Path

PLAN = Path(__file__).resolve().parent.parent / "coach" / "training_plan.json"


def as_list(v) -> list[str]:
    return [str(x) for x in (v if isinstance(v, list) else [v] if v else []) if str(x).strip()]


def hours(minutes) -> str:
    if not isinstance(minutes, (int, float)) or minutes <= 0:
        return ""
    m = int(round(minutes))
    return f"{m} min" if m < 60 else f"{m // 60}:{m % 60:02d} h"


def part_text(s: dict, number: int | None) -> list[str]:
    lines = []
    if number is not None:
        head = f"{number} · {s.get('title') or 'Session'}"
        if hours(s.get("duration_min")):
            head += f" ({hours(s.get('duration_min'))})"
        lines.append(head)
    steps = as_list(s.get("steps"))
    lines += [f"{i}. {t}" for i, t in enumerate(steps, 1)] if len(steps) > 1 else steps
    for e in s.get("exercises") or []:
        e = e if isinstance(e, dict) else {"name": str(e)}
        text = " – ".join(t for t in (str(e.get("name") or ""), str(e.get("dose") or "")) if t)
        lines.append(f"☐ {text}" + (f" ({e['note']})" if e.get("note") else ""))
    lines += [f"– {t}" for t in as_list(s.get("notes"))]
    return lines


def entry(day: dict) -> dict:
    sessions = [s for s in day.get("sessions") or [] if isinstance(s, dict)]
    blocks = []
    if sessions:
        many = len(sessions) > 1
        blocks += ["\n".join(part_text(s, i if many else None)) for i, s in enumerate(sessions, 1)]
    elif day.get("details"):
        blocks.append(str(day["details"]))
    tail = []
    if day.get("type") != "rest" and day.get("target_hr"):
        tail.append(f"HR: {day['target_hr']}")
    if day.get("rpe"):
        tail.append(f"Target RPE: {day['rpe']}")
    if day.get("alternative"):
        tail.append(f"Alternative: {day['alternative']}")
    if tail:
        blocks.append("\n".join(tail))
    return {"date": day["date"], "summary": f"Training: {day.get('title') or day.get('type') or 'session'}",
            "description": "\n\n".join(b for b in blocks if b.strip())}


def main() -> None:
    ap = argparse.ArgumentParser(description="Calendar entries from coach/training_plan.json")
    ap.add_argument("--from", dest="start", default=date.today().isoformat())
    ap.add_argument("--to", dest="end", default="9999-12-31")
    a = ap.parse_args()
    plan = json.loads(PLAN.read_text(encoding="utf-8-sig"))
    days = [d for d in plan.get("days") or [] if a.start <= str(d.get("date", "")) <= a.end]
    json.dump([entry(d) for d in days], sys.stdout, ensure_ascii=False, indent=1)
    print()


if __name__ == "__main__":
    main()
