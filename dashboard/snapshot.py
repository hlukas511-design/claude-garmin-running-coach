# /// script
# requires-python = ">=3.10"
# dependencies = ["fitparse>=1.2"]
# ///
"""Read-only phone snapshot of the dashboard.

    uv run dashboard/snapshot.py            -> dashboard/snapshot/

Writes the dashboard files plus snapshot.json (all data the dashboard needs: plan, activities,
daily values, session analyses, weather/avalanche archive) into dashboard/snapshot/. In snapshot
mode app.js reads snapshot.json instead of the local server, hides Sync/Reload and works offline.
No internet needed: weather comes from data/conditions/ (filled by the dashboard and garmin_sync.py).

The folder contains your personal data – it is git-ignored, never commit it.
"""
from __future__ import annotations

import argparse
import json
import re
import shutil
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

DASH = Path(__file__).resolve().parent
sys.path.insert(0, str(DASH))

import conditions  # noqa: E402
import server  # noqa: E402

try:
    import session  # noqa: E402
except Exception:  # without fitparse: snapshot without session analyses
    session = None

RUN = re.compile(r"run|cycl|ride|biking|bike", re.I)  # runs and rides get their analysis


def build(out: Path, session_days: int) -> dict:
    base = server.BASE
    conditions.set_store(base / "data" / "conditions")
    api = {path: fn() for path, fn in server.API.items() if path not in ("/api/sync", "/api/conditions", "/api/progress")}

    sessions = {}
    if session is not None:
        session.cache_file(DASH / ".cache" / "sessions.json")
        session.precompute(base)  # analyses missing runs (synchronously here)
        api["/api/progress"] = server._progress()
        acts = (api.get("/api/activities") or {}).get("data") or []
        since = (date.today() - timedelta(days=session_days)).isoformat()
        for a in acts:
            aid = str(a.get("activity_id") or "")
            if re.fullmatch(r"\d{1,20}", aid) and RUN.search(str(a.get("type") or "")) and str(a.get("date") or "") >= since:
                try:
                    sessions[aid] = session.evaluation(base, aid)
                except Exception as e:
                    sessions[aid] = {"ok": False, "error": f"Analysis failed: {e}"}
    else:
        api["/api/progress"] = {"ok": False, "error": "Not included in the snapshot (fitparse missing)"}

    cond = {"live": conditions.conditions_offline(None)}
    today = date.today().isoformat()
    for day in conditions.stored_days():
        if day < today:
            cond[day] = conditions.conditions_offline(day)

    built = datetime.now(timezone.utc).astimezone().isoformat(timespec="minutes")
    snap = {"version": 1, "built": built, "session_days": session_days, "api": api, "sessions": sessions, "conditions": cond}

    out.mkdir(parents=True, exist_ok=True)
    (out / "vendor").mkdir(exist_ok=True)
    for f in ("app.js", "style.css", "theme.js", "vendor/chart.umd.min.js"):
        shutil.copyfile(DASH / f, out / f)
    html = (DASH / "index.html").read_text(encoding="utf-8")
    html = html.replace("<title>Training · Dashboard</title>", "<title>Training</title>")
    html = html.replace('<script src="vendor/chart.umd.min.js"></script>',
                        '<script>window.SNAPSHOT_URL = "snapshot.json";</script>\n<script src="vendor/chart.umd.min.js"></script>')
    (out / "index.html").write_text(html, encoding="utf-8")
    tmp = out / "snapshot.json.tmp"
    tmp.write_text(json.dumps(snap, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    tmp.replace(out / "snapshot.json")
    return {"built": built, "sessions": len(sessions), "condition_days": len(cond) - 1,
            "bytes": (out / "snapshot.json").stat().st_size}


def main():
    ap = argparse.ArgumentParser(description="Phone snapshot of the dashboard")
    ap.add_argument("--out", type=Path, default=DASH / "snapshot")
    ap.add_argument("--session-days", type=int, default=120, help="include session analyses of runs from the last N days")
    args = ap.parse_args()
    r = build(args.out, args.session_days)
    print(f"Snapshot written to {args.out} ({r['bytes'] / 1024:.0f} KB, {r['sessions']} session analyses, "
          f"{r['condition_days']} archived days, built {r['built']})")


if __name__ == "__main__":
    main()
