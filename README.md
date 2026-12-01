# claude-garmin-running-coach

A local, private setup for training with **Claude as your trail-running coach** and your **Garmin** data:

- **`garmin_sync.py`** keeps your Garmin data (activities incl. FIT files, sleep, HRV, resting HR, Body Battery,
  stress, weight) up to date in a local folder – via the official *Garmin Connect Personal API*.
- **Claude** reads that data, writes your weekly plan to `coach/training_plan.json` and evaluates sessions.
- **`dashboard/`** is a local web page (Python standard library + Chart.js) that shows recovery, today's plan
  next to the completed session with a full interval analysis (VAM, grade-adjusted pace after Minetti, HR per rep),
  the week, season plan, fitness/fatigue/form, time in HR zones and progress of your interval sessions.
- **`garmin_calendar.py`** puts the planned sessions as structured workouts into your Garmin Connect calendar,
  so they appear on the watch.
- **`garmin_mcp.py`** is an optional MCP server so Claude Desktop can query the Garmin API directly.

Everything runs on your own computer. Nothing is uploaded anywhere except the requests to Garmin and two public
requests for weather (Open-Meteo) and the avalanche report.

> Built for Windows (batch/PowerShell helpers, scheduled task). The Python parts run anywhere with
> [uv](https://docs.astral.sh/uv/).

## How it fits together

```
Garmin watch ──► Garmin Connect ──► garmin_sync.py ──► data/            (your data, never in git)
                                                         │
                     Claude (coach) ◄────────────────────┤ reads data, writes
                         │                               │
                         ▼                               ▼
              coach/training_plan.json ──► dashboard/ (http://127.0.0.1:8050)
                         │
                         └──► garmin_calendar.py ──► Garmin Connect calendar ──► watch
```

## Setup

1. **Install uv** (it brings the right Python and installs dependencies per script automatically):
   `powershell -c "irm https://astral.sh/uv/install.ps1 | iex"`
2. **Garmin Connect Personal API key** for the data sync: save it in `~/.config/garmin/connect-personal-api-key`
   or set the environment variable `GARMIN_PERSONAL_API_KEY`. Keep it out of this folder.
3. **First sync:** `uv run garmin_sync.py` (loads 365 days into `data/`). For a daily automatic sync run
   `powershell -ExecutionPolicy Bypass -File .\setup_task.ps1` (scheduled task "Garmin Sync",
   06:30 and at logon; remove with `remove_task.ps1`).
4. **Your settings:** copy `settings.example.json` to `settings.json` and enter your home place (and optionally a
   mountain station) for the weather, plus avalanche regions if you train in winter terrain.
5. **Training plan:** copy `coach/training_plan.example.json` to `coach/training_plan.json` – or let Claude write
   it (see below). Set your own HR zones in `athlete.hr_zones_run`.
6. **Dashboard:** double-click `start_dashboard.cmd` (or `uv run dashboard/server.py`). Details in
   [`dashboard/README.md`](dashboard/README.md).
7. **Workouts on the watch (optional):** double-click `garmin_calendar.cmd`. The first run asks for your Garmin
   Connect e-mail and password in the console; only the login tokens are kept in `%USERPROFILE%\.garminconnect`
   (outside this folder). After that the dashboard's **Sync** button uploads changed workouts automatically.
   This part uses the unofficial [garminconnect](https://github.com/cyberjunky/python-garminconnect) library.

## Working with Claude

Create a Claude project (or give Claude Desktop access to this folder) with instructions such as:

> You are my trail-running coach. Work objectively and on a sound sports-science basis. Read my athlete profile
> and my current Garmin data in `data/` first. Write weekly plans to `coach/training_plan.json` in the existing
> schema and evaluate sessions with `dashboard/session.py`.

Keep your athlete profile (goals, injuries, zones, agreements) as a project document – not in this repository.

## Privacy – what never goes to GitHub

| Stays local (git-ignored) | Why |
|---|---|
| `data/` | all Garmin data: activities with GPS, health data, weight, profile |
| `coach/*` except the example | your training plan, notes, uploaded workouts |
| `settings.json` | your home location and regions |
| `dashboard/.cache/`, `*.log`, `*.fit`, `*.zip` | derived data |
| API key, Garmin tokens | stored outside the folder anyway (`~/.config/garmin/`, `%USERPROFILE%\.garminconnect`) |

A **privacy check** runs before every commit and stops it if it finds private files, credentials, e-mail
addresses, home paths with a user name or words from your local `.private-words` list:

```sh
git config core.hooksPath .githooks          # activate once after cloning
uv run tools/check_public.py --all       # check everything by hand
```

Put your real name, Garmin user name, street etc. into `.private-words` (one per line, git-ignored) to make the
check stronger.

## Notes

- Plan texts are parsed for a few patterns: target HR such as "under 150" or "168–176", "strength 30 min" for the
  strength share of a day, and "700–1,000 m" for planned climbing.
- Not affiliated with Garmin or Anthropic. Not medical advice – listen to your body and to a doctor.

## License

Copyright (C) 2026 the contributors of claude-garmin-running-coach.

This program is free software: you can redistribute it and/or modify it under the terms of the
**GNU General Public License v3.0** as published by the Free Software Foundation – see [`LICENSE`](LICENSE).
It is distributed WITHOUT ANY WARRANTY.

`dashboard/vendor/chart.umd.min.js` is [Chart.js](https://www.chartjs.org) (MIT License, see
`dashboard/vendor/LICENSE-chartjs.txt`).
