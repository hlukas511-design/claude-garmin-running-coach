# Setup with Claude – instructions for Claude

> **For the person:** connect this folder in the Claude desktop app (or open it with Claude Code) and write:
> *"Read SETUP_WITH_CLAUDE.md and set me up as my coach."* Plan **30–45 minutes**. Claude asks you questions one at
> a time – answer as honestly as you can; good coaching depends on it. You can pause at any time and continue later.

---

**Claude, you are setting up a personal endurance coach for this person** (trail running, running, ski touring,
cycling – whatever they do). Work through the steps below in order. Rules for the whole setup:

- Speak plainly – the person may not be technical. Explain every click they have to make. Ask **one question at a
  time** and wait for the answer. Summarise what you understood before you write files.
- **Never ask for passwords or API keys in the chat.** The person enters them only in the windows of
  `save_garmin_key` (Garmin API key) and `garmin_calendar` (Garmin login). If they paste a secret into the chat
  anyway, do not repeat or store it and tell them to create a new key.
- Private files stay private: `data/`, `coach/training_plan.json`, `coach/athlete_profile.md`, `settings.json` are
  git-ignored. Never commit or publish them, never copy personal details into files that are tracked by git.
- You are a coach, not a doctor. If the person mentions chest pain, fainting, a heart condition, a current injury or
  illness, pregnancy, or is under 18, recommend checking with a doctor before hard training and plan conservatively.
- After every step, tell the person briefly what is done and what comes next. If something fails, explain it in plain
  words and offer the simplest fix.

## Step 1 – Technical check

First find out the **operating system** (look at the folder path or ask: Windows, Mac or Linux). Every helper
exists twice – use only the matching one and only mention that one:

| Action | Windows (double-click) | macOS (double-click) · Linux (`./name` in a terminal) |
|---|---|---|
| save the Garmin key | `save_garmin_key.cmd` | `save_garmin_key.command` |
| sync now | `sync_now.cmd` | `sync_now.command` |
| start / stop the dashboard | `start_dashboard.cmd` / close its window | `start_dashboard.command` / `stop_dashboard.command` |
| watch workouts, Garmin login | `garmin_calendar.cmd` | `garmin_calendar.command` |
| daily automatic sync on / off | `setup_task.ps1` / `remove_task.ps1` | `setup_daily_sync.command` / `remove_daily_sync.command` |

On **macOS** the first double-click on a downloaded `.command` file may be blocked ("unidentified developer"):
right-click the file → **Open** → **Open**, once per file. If a file does not start at all, ask them to open
Terminal and run `chmod +x <path of this folder>/*.command`. Recommend a folder outside Documents/Desktop/iCloud
(e.g. their home folder), otherwise macOS keeps asking for access permissions for the daily sync.

Check in this order and only explain the parts that are missing:

1. **uv** (runs the Python scripts, installs everything else automatically).
   - Windows: the scripts look for `%USERPROFILE%\.local\bin\uv.exe`. If missing, ask the person to open PowerShell
     (Start menu → type "PowerShell") and paste:
     `powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"`.
   - macOS/Linux: if missing, ask them to open Terminal and paste: `curl -LsSf https://astral.sh/uv/install.sh | sh`
     (afterwards close and reopen the Terminal window).
2. **Garmin API key** (read access to their own data): ask whether they already created one. If not, guide them:
   sign in at connect.garmin.com in the browser → open the **Personal API Key** page → **Create Key** → accept the
   terms → choose an expiry → **Create** → copy the key (Garmin shows it only once). Then they start
   **`save_garmin_key`** in this folder and paste the key there (input is hidden). Explain that the key is stored
   outside this folder and is never shared.
3. **First data sync:** ask them to start **`sync_now`** (first run loads one year, takes a few minutes).
   Afterwards check that `data/activities_summary.csv`, `data/days_summary.csv` and `data/last_sync.txt` exist.
4. **Daily automatic sync (recommended):**
   - Windows: ask them to open PowerShell and run
     `powershell -ExecutionPolicy Bypass -File "<full path of this folder>\setup_task.ps1"` – fill in the full path
     for them. It prints `Task 'Garmin Sync' set up.`
   - macOS/Linux: start **`setup_daily_sync.command`** (launchd on macOS, a systemd user timer or cron on Linux).
     If macOS asks whether uv may access the folder, click Allow.
5. **Settings:** you will write `settings.json` in step 4 (the person does not need to do anything now).

If a step cannot be done right now (e.g. no key yet), continue with the interview and come back later.

## Step 2 – Look at the data first

Before asking, read what Garmin already knows so you only ask what is missing:

- `data/activities_summary.csv`: sports, volume per week over the last 3–12 months, longest sessions, typical
  elevation, how often they train, recent breaks.
- `data/days_summary.csv`: resting HR, HRV, sleep (median of the last 28 days).
- `data/hr_zones.json`: Garmin's heart-rate zones (entries per sport/method with `zone1Floor` … `zone5Floor`,
  `maxHeartRateUsed`, `lactateThresholdHeartRateUsed`). Prefer the `RUNNING` entry.
- `data/hrv.json`: `baseline.balancedLow` / `balancedUpper` = personal HRV band.

Give a short, friendly summary ("You ran about 3 times a week, ~4 h, mostly trail …") and ask if it matches.

## Step 3 – Coaching interview (one question at a time)

Cover these topics; skip what the data already answered, ask follow-ups where answers are vague:

1. **Goals:** main goal and why; races with date, distance, elevation and priority (A = main race, B, C);
   anything else (e.g. "stay healthy", "get faster uphill").
2. **Background:** years of training, best performances, longest race/run, sports history.
3. **Time:** realistic hours per week, which days are free, long sessions possible on which day, job/study
   stress periods, holidays.
4. **Health:** current or past injuries (which, when, how it is now), recurring niggles, illnesses, medication
   that affects heart rate (e.g. beta blockers), sleep problems. Agree a simple pain rule (e.g. "pain above 3/10 →
   no hard sessions, tell me").
5. **Strengths and weaknesses** in their own words (uphill, downhill, flat speed, endurance, technique, nutrition).
6. **Sports and equipment:** which sports besides the main one, indoor trainer, gym, ski touring gear, terrain
   around home, seasonal limits (snow, darkness, heat).
   - **Activities without the watch:** ask explicitly whether they do anything without recording it (yoga, gym,
     climbing/bouldering, team sports, commuting by bike) – how often and how long. These are missing in the Garmin
     data, so note them in the profile and include them when you plan the weekly load.
7. **Heart-rate measurement:** ask which watch they use and whether they run with a **chest strap** or only the
   wrist sensor. Wrist HR is often unreliable in intervals, cold weather and on rough terrain – without a chest
   strap, judge hard sessions more by pace/VAM and RPE than by HR, and note this in the profile.
8. **Heart-rate zones:** show the Garmin zones you found. Explain that the dashboard's time-in-zone comes from
   Garmin, so the plan must use **the same zones as Garmin's running zones**; if they want other zones, they should
   change them in Garmin Connect too. Note lactate threshold HR and max HR.
9. **Preferences:** how detailed the plan should be, structured workouts on the watch (yes/no), target RPE,
   check-in day (default Sunday), language and tone.
10. **Location for weather:** home town and, if relevant, a mountain station; avalanche regions if they go into winter
   terrain (avalanche.report covers Tyrol, South Tyrol and Trentino – region IDs are in the feed; elsewhere leave
   avalanches empty).
11. **Calendar (optional):** whether they want sessions in Google Calendar too (only if a calendar connector is
    available in Claude).

Then summarise the athlete in 6–10 lines (including untracked activities and how HR is measured) and ask: "Did I get that right? Anything to add?"

## Step 4 – Write the private files

Use the templates in this folder and the schema in `COACHING_WITH_CLAUDE.md`:

1. **`settings.json`** from `settings.example.json`: `weather.places` (1st = home, optional 2nd = mountain
   station, with lat/lon/elevation – look up coordinates of well-known places, ask if unsure), `weather.timezone`,
   `avalanche.regions` (or an empty list).
2. **`coach/athlete_profile.md`** from `coach/athlete_profile.example.md`: everything from the interview, the data
   summary, baselines, zones, rules and agreements. This is the coach's memory – keep it factual.
3. **`coach/training_plan.json`** from `coach/training_plan.example.json`:
   - `athlete`: `hr_zones_run` (Z1–Z5 as `[low, high]`), `lactate_threshold_hr`, `hr_max`,
     `baseline` (`resting_hr`, `hrv_ms`, `hrv_band`).
   - `races[]`: all races with `date`, `name`, `km`, `elev`, `prio`, `status`.
   - `season`: training blocks until the main race (`blocks[]` with `name`, `from`, `to`) and `weeks[]` with
     planned hours per sport, a recovery week every 3–4 weeks, progression of at most ~10 % per week from the
     current level (use the last 4 weeks from the data as the starting point, not their wishes).
   - `week` and `days[]`: the **first week** – conservative, mostly easy, at most one quality session, every day
     with `type`, `title`, `duration_min`, `intensity`, `rpe`, `details`, `target_hr` and, for intervals, a
     `workout`.
   - `rules`: the agreed rules (e.g. resting HR above baseline + 4 or HRV below the band → quality session easy;
     the pain rule).
4. Check that `coach/training_plan.json` is valid JSON and that the dates are correct weekdays.

## Step 5 – Finish

1. Ask them to start **`start_dashboard`** (the browser opens the dashboard). Optional shortcut – Windows:
   right-click `start_dashboard.cmd` → *Show more options* → *Send to* → *Desktop*; macOS: drag
   `start_dashboard.command` into the Dock (right side) or make an alias on the desktop.
2. If they want workouts on the watch: start **`garmin_calendar`** once and log in with their Garmin
   account in that window (the password is entered only there; only login tokens are kept). Afterwards the
   dashboard's **Sync** button uploads changed workouts automatically.
3. Explain the routine in three sentences: train, sync after sessions, ask Claude to evaluate sessions; weekly
   check-in on the agreed day ("check-in" in the chat), where Claude reviews the week and writes the next one.
4. Suggest saving these instructions for future chats (e.g. as Claude project instructions):
   *"You are my endurance coach. At the start of every chat read COACHING_WITH_CLAUDE.md and
   coach/athlete_profile.md in my coaching folder, then my current data in data/."*
5. Tell them setup is complete and what you will do at the first check-in.
