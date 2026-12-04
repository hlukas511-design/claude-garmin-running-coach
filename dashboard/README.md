# Training dashboard

Local web page with recovery, plan, session analysis, week and trends. Runs only on this computer
(`127.0.0.1`) and never changes files in `data\` or `coach\`.

## Start and stop
- **Start:** Windows: double-click `windows\start_dashboard.cmd` (or a desktop shortcut to it). macOS: double-click
  `mac-linux/start_dashboard.command`. Linux: `./mac-linux/start_dashboard.command`.
  If the server is not running yet, it starts in a minimised window "Training dashboard" and the browser opens
  `http://127.0.0.1:8050/`. If it is already running, only the browser opens.
- **Stop:** macOS/Linux: `mac-linux/stop_dashboard.command` (the server runs in the background, log in `dashboard/server.log`).
  Windows: close the window "Training dashboard" in the taskbar. Without a visible window, in PowerShell:
  ```powershell
  Get-CimInstance Win32_Process -Filter "Name='python.exe'" | Where-Object CommandLine -like '*dashboard\server.py*' | ForEach-Object { Stop-Process -Id $_.ProcessId }
  ```
- Changes to `app.js`, `style.css`, `index.html` or new data: reload the page. Changes to the Python files:
  restart the server.
- **Port:** default 8050; if it is in use, the server takes the next free one and writes it to `dashboard\.port`.
  Fixed port: `uv run dashboard\server.py --port 8060` or the environment variable `DASHBOARD_PORT`.

## Layout (most important on top, details collapsible)
- **Header:** current training block and week (e.g. "Base · Week 1/4"), age of the last sync
  (green < 24 h, yellow 24–36 h, red > 36 h), **Sync** (runs `garmin_sync.py`, then
  `garmin_calendar.py --auto` for the watch workouts) and reload view. The page reloads itself every 5 minutes.
- **Recovery today (one row):** status "Ready", "Caution" or "Easy today" with one sentence, next to it
  HRV, resting HR, sleep, Body Battery and **Form** as tiles with value and 21-day trend. Colour only when a value
  stands out; reasons under "Why?". Red: resting HR above the limit from the plan rules (52) or HRV below the
  band → quality session easy. The HRV band is Garmin's personal baseline (balanced range from `data/hrv.json`,
  it moves with you; fallback: band from the plan). The resting-HR baseline is the median of the last 28 days.
- **Plan today | Completed:** left the planned session with structure, chips (duration, target HR, intensity,
  target RPE) and targets; right every completed activity with metrics, for runs a **time-in-zone strip**
  (Z1–Z5 from the watch's HR data) and the **session analysis**:
  - one sentence as finding (structure, main values, the two most important deviations); colour green =
    everything on target, yellow = 1–2 deviations, orange = more,
  - for intervals one bar per rep (uphill VAM, otherwise GAP) with the plan band (`targets.vam`),
    next to it GAP and **HR 1′** = avg HR of the last minute (orange = above threshold),
  - one line of secondary metrics (GAP overall, consistency, HR drift, recovery),
  - collapsible: all checks ("x of y met"), all segments as a table, comparison with the last similar session.
  Plan compliance top right, by duration: green 80–120 %, yellow 50–150 %, orange beyond.
- **Tomorrow & conditions:** tomorrow's session (duration, HR, RPE, alternative), weather today and tomorrow for
  your home place and an optional mountain station, avalanche danger level for your regions. Places and regions
  come from `settings.json` in the project folder (not in git; template `settings.example.json`).
- **Day picker (header):** ‹ / › or the calendar (dot = activity, ring = planned) shows the whole dashboard as of
  another day – any past day or tomorrow at most. The day is kept in the URL (`?date=YYYY-MM-DD`), a banner offers
  “Back to today”. Past days show the actual weather of that day and the avalanche report that was valid then;
  both are stored once in `data/conditions/YYYY-MM-DD.json` (git-ignored) and read from there afterwards.
  Yesterday is filled in automatically whenever the dashboard fetches the live weather.
- **Check-in:** below today's plan – legs, motivation, stress (0–10), session effort RPE (1–10) and a niggle (0–10 +
  where, only if something hurts), plus a note. Tap a value, tap again to clear; saved automatically to
  `data/checkins.json` (private). Works for past days via the day picker, not for future days; read-only on the phone page.
- **Plan sessions:** a plan day can hold `sessions` (see `COACHING_WITH_CLAUDE.md`) – shown as numbered parts with
  steps and notes; exercises appear as a checklist you tick off during the workout (kept in the browser for 14 days).
  Plans without `sessions` are split from `details` automatically ("Then strength 30 min: …" becomes an exercise list).
- **Light / dark:** the switch next to Sync overrides the system setting (saved per browser, `theme.js`). Hover texts
  and chart tooltips use one card style; on phones tap to open them.
- **Phone snapshot:** `uv run dashboard/snapshot.py` writes a read-only copy of the dashboard with all data built in
  to `dashboard/snapshot/` (git-ignored – it contains your data): same views, day picker and hover cards, no Sync button.
  It needs no server and no internet; weather comes from `data/conditions/` (`live.json` is refreshed at the end of
  every `garmin_sync.py` run). Session analyses are included for runs of the last 120 days.
- **Week:** focus, coach note (collapsible), metrics with bars (time with planned-until-today marker, elevation,
  run km without target, quality, share easy = time in Z1 from the HR data) and a 7-day strip; dot per day = plan compliance (red ring = missed,
  empty ring = open, grey = unplanned). Click a day to see plan and activities.
- **Trends** (tabs, the choice is remembered):
  - *Season:* weekly hours actual/plan by sport, training blocks, races (3/6/12 months).
  - *Load:* fitness (42 days), fatigue (7 days), form and fitness change per week from the Garmin load of all
    sports, 7-day forecast from the week plan; below that weekly totals (run km, elevation, load – hours per
    sport are in *Season*). Form in % of fitness carries the same information as acute : chronic load
    (−30 % = ratio 1.3), so there is no separate ratio.
  - *Recovery:* HRV (with Garmin's moving baseline band), resting HR (28-day median baseline), sleep of the last 8 weeks.
  - *Intensity:* real **time in HR zones** of all runs (4 weeks; Garmin `hrTimeInZone` from `activities.json`,
    time below Z1 counts as easy, runs without zone data fall back to avg HR) and run time per week split into
    easy / moderate / hard (bar height = hours, current week pale).
  - *Progress:* runners: VAM and GAP of all interval sessions of the last 8 months (uphill/flat), tests as ★
    (name or plan title contains "Test"), table collapsible. Cyclists: FTP (plan or estimate), best 20 min per
    ride against FTP, best powers 5 s – 60 min season vs last 6 weeks. Axes keep a minimum span (300 m/h, 0:45 min/km) so
    small changes are not drawn as steep jumps; a different rep length is pointed out next to the change.
- **Activities:** last 15, sortable, with a time-in-zone strip per run; click a row for details and, for runs
  and rides, the session analysis. Rides (`ride.py`): with power avg / normalised power, IF, TSS, W/kg, power
  zones (Coggan Z1–Z7 from FTP), power per rep with the plan band, fade, decoupling; without power HR, speed and
  climbing. Indoor rides (Zwift, trainer) leave out the virtual speed and distance.

Intensity of a session (used for "hard sessions last week" and the load forecast): runs by time in zone –
hard = ≥ 5 min in Z4+ or ≥ 20 min in Z3+, moderate = ≥ 25 % of the time above Z1, otherwise easy; other sports
(the zones are running zones) by Garmin training effect – hard = anaerobic ≥ 2.0, moderate = aerobic ≥ 3.0.

Colours: sport = dot or stripe (running green, ski touring teal, bike violet, strength/bouldering brown),
status = green/yellow/orange/red – deliberately separate.

## Metrics
- **GAP** (grade-adjusted pace) after Minetti (2002): the route is split into pieces of at least 20 m, each counts
  with C(grade)/C(0) as flat distance. Downhill, GAP shows slower than the actual pace.
- **Form** = fitness − fatigue (as of the morning), ranges in % of fitness: above +20 % very rested, +5 to +20 %
  fresh, −10 to +5 % neutral, −10 to −30 % productive, below −30 % high fatigue.
- **RPE** (target exertion, Borg CR10) comes from the field `rpe` of each plan day.

## Files and technology
| File | Purpose |
|---|---|
| `server.py` | local web server and API: `/api/plan`, `/api/activities`, `/api/days`, `/api/status`, `GET`/`POST /api/sync`, `/api/session?id=…`, `/api/progress`, `/api/conditions[?date=…]` |
| `session.py` | session analysis from `data\fit\<activity_id>.zip` (library `fitparse`, installed by `uv` on start) |
| `ride.py` | FIT analysis of rides (power, NP, best efforts, intervals, decoupling) – called by `session.py` |
| `theme.js` | applies the saved light/dark choice before the page is drawn |
| `snapshot.py` | builds the read-only phone snapshot in `dashboard/snapshot/` |
| `conditions.py` | weather (Open-Meteo) and avalanche report (avalanche.report) – **the only internet access**, no account, no personal data; live data at most every 30 minutes, past days once (then from `data/conditions/`) |
| `index.html`, `app.js`, `style.css` | the page |
| `vendor\chart.umd.min.js` | Chart.js 4.4.7 (local, MIT licence) |
| `../data/checkins.json` | daily check-ins (written by the dashboard) |
| `.cache\sessions.json` | stored analyses (new runs are analysed in the background on start) |
| `.port` | current port |

**Sync endpoint:** `POST /api/sync` only from `127.0.0.1` with header `X-Dashboard: 1` (otherwise 403); if a sync is
already running, 409. After 5 minutes the server aborts the run. If the scheduled daily sync starts a sync at the
same time, `garmin_sync.py` stops itself ("another sync is already running").
