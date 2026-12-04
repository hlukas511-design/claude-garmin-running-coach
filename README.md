# claude-garmin-running-coach

A local, private setup for training with **Claude as your endurance coach** – for **runners and cyclists** (main
sport chosen in the setup; ski touring, strength and other sports count as well) – and your **Garmin** data:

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

## Getting started – no programming needed

> **Setup is necessary and takes about 45 minutes.** Claude interviews you about your goals, races, training
> history, health, weekly time, fuelling and heart-rate zones before it writes your first plan. Without this it cannot coach
> you well – take your time and answer honestly. You can pause and continue later.

**You need:** a computer with **Windows, macOS or Linux**, a Garmin watch with a Garmin Connect account, and the
[Claude desktop app](https://claude.ai/download) (on Linux currently in beta, for Ubuntu/Debian).

1. **Download this project:** on this page click the green **Code** button → **Download ZIP**, then right-click
   the downloaded file → **Extract all** and choose a folder you will keep, e.g. `Documents\running-coach`.
   On a Mac, double-click the ZIP and move the folder to your home folder (not Documents, Desktop or iCloud –
   otherwise macOS keeps asking for permissions for the daily sync).
2. **Give Claude access to the folder:** open the Claude desktop app, start a new chat and add the extracted folder
   (the **+** button in the message box → **Add folder**). Allow Claude to read and change files in it.
3. **Start the setup:** write
   > *Read SETUP_WITH_CLAUDE.md and set me up as my coach.*

   (If you just say hello or ask for a plan, Claude notices that the setup has not been done yet and suggests it
   first – the file `CLAUDE.md` in this folder tells it to. Please answer every question as fully as you can;
   before writing your plan Claude checks that nothing important – goal, weekly time, injuries, heart-rate zones –
   is missing.)

   Claude then guides you through everything, one step at a time, with the helpers for your system
   (Windows: folder `windows`, macOS/Linux: folder `mac-linux` – see the table below):
   - installing the helper program **uv** (one command that Claude gives you),
   - creating your **Garmin API key** and saving it with `save_garmin_key` – you type the key only into that
     window, never into the chat,
   - loading your Garmin data (`sync_now`) and turning on the daily automatic sync,
   - the **coaching interview**, and writing your private profile, settings and first training plan,
   - starting your dashboard (`start_dashboard`) and, if you like, sending workouts to your watch
     (`garmin_calendar` – your Garmin password is entered only in that window).

| What | Windows (double-click) | macOS (double-click) · Linux (`./name` in a terminal) |
|---|---|---|
| save the Garmin key | `windows\save_garmin_key.cmd` | `mac-linux/save_garmin_key.command` |
| sync now | `windows\sync_now.cmd` | `mac-linux/sync_now.command` |
| start / stop the dashboard | `windows\start_dashboard.cmd` / close its window | `mac-linux/start_dashboard.command` / `mac-linux/stop_dashboard.command` |
| workouts to the watch | `windows\garmin_calendar.cmd` | `mac-linux/garmin_calendar.command` |
| daily automatic sync on / off | `windows\setup_task.ps1` / `windows\remove_task.ps1` | `mac-linux/setup_daily_sync.command` / `mac-linux/remove_daily_sync.command` |

> **macOS:** the first double-click on a downloaded `.command` file may be blocked ("unidentified developer") –
> right-click it → **Open** → **Open**, once per file. macOS support is new and not yet tested on a real Mac –
> please report problems as an issue. Windows and Linux are tested.

### Everyday use
- **After training:** click **Sync** in the dashboard. The session analysis appears under *Completed*. Ask Claude
  "evaluate today's session" for a full review.
- **Weekly check-in** (e.g. Sunday): write *"check-in"* in a Claude chat with the folder connected. Claude reviews
  the week, asks a few questions and writes next week's plan; one click on **Sync** sends the workouts to the watch.
- **On the phone (optional):** ask Claude *"set up the dashboard on my phone"* – it publishes a private, read-only copy
  of the dashboard in your Claude account, refreshes it twice a day while your computer is on, and you add it to the
  home screen (iPhone and Android). Steps: `SETUP_WITH_CLAUDE.md`, section "Optional – dashboard on the phone".
- **Anything changes** (illness, travel, a new race): just tell Claude – it adjusts the plan.
- So every new chat knows its role, save this as instructions in a Claude project:
  *"You are my endurance coach. At the start of every chat read COACHING_WITH_CLAUDE.md and coach/athlete_profile.md
  in my coaching folder, then my current data in data/."*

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

| File | For whom | What it is |
|---|---|---|
| `CLAUDE.md` | Claude | read automatically: checks whether setup is done, otherwise recommends the setup interview |
| `SETUP_WITH_CLAUDE.md` | Claude | the guided first setup and coaching interview |
| `COACHING_WITH_CLAUDE.md` | Claude | the weekly routine, session evaluation and the plan file format |
| `coach/athlete_profile.example.md`, `coach/training_plan.example.json`, `settings.example.json` | Claude / you | templates for your private files |
| `windows\` (`.cmd`, `.ps1`) · `mac-linux/` (`.command`) | you | double-click helpers (table above) |


## Manual setup (for technical users)

1. **Install uv:** Windows: `powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"` ·
   macOS/Linux: `curl -LsSf https://astral.sh/uv/install.sh | sh`
2. **Garmin Connect Personal API key:** create it on Garmin's *Personal API Key* page (signed in to Garmin Connect),
   then run `uv run tools/save_garmin_key.py` – or put it into `~/.config/garmin/connect-personal-api-key` or the
   environment variable `GARMIN_PERSONAL_API_KEY`. Keep it out of this folder.
3. **First sync:** `uv run garmin_sync.py` (loads 365 days into `data/`). Daily automatic sync (06:30 and at
   login, missed runs are caught up): Windows `powershell -ExecutionPolicy Bypass -File .\windows\setup_task.ps1`
   (remove: `windows\remove_task.ps1`); macOS (launchd) and Linux (systemd user timer, otherwise cron)
   `./mac-linux/setup_daily_sync.command` (remove: `./mac-linux/remove_daily_sync.command`).
4. **Settings:** copy `settings.example.json` to `settings.json` and enter your places and avalanche regions.
5. **Profile and plan:** copy `coach/athlete_profile.example.md` → `coach/athlete_profile.md` and
   `coach/training_plan.example.json` → `coach/training_plan.json` and fill them in (format in
   `COACHING_WITH_CLAUDE.md`). Use the same HR zones as your running zones in Garmin Connect.
6. **Dashboard:** `windows\start_dashboard.cmd` / `./mac-linux/start_dashboard.command` or `uv run dashboard/server.py --open`. Details in
   [`dashboard/README.md`](dashboard/README.md).
7. **Workouts on the watch (optional):** `windows\garmin_calendar.cmd` / `./mac-linux/garmin_calendar.command` / `uv run garmin_calendar.py`. The first run asks for
   your Garmin Connect e-mail and password in the console; only login tokens are kept in
   `~/.garminconnect` (Windows: `%USERPROFILE%\.garminconnect`, outside this folder). This part uses the unofficial
   [garminconnect](https://github.com/cyberjunky/python-garminconnect) library.

## Privacy – what never goes to GitHub

| Stays local (git-ignored) | Why |
|---|---|
| `data/` | all Garmin data: activities with GPS, health data, weight, profile |
| `coach/*` except the examples | your athlete profile, training plan, uploaded workouts |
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
