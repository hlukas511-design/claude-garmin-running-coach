# Setup with Claude – instructions for Claude

> **For the person:** connect this folder in the Claude desktop app (or open it with Claude Code) and write:
> *"Read SETUP_WITH_CLAUDE.md and set me up as my coach."* Plan **about 45 minutes** (plus 5–10 minutes of optional questions, which can also wait for the first check-in). Claude asks you questions one at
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
exists twice – in the folder `windows` and in the folder `mac-linux`; use only the matching one and only mention that one:

| Action | Windows (double-click) | macOS (double-click) · Linux (`./name` in a terminal) |
|---|---|---|
| save the Garmin key | `windows\save_garmin_key.cmd` | `mac-linux/save_garmin_key.command` |
| sync now | `windows\sync_now.cmd` | `mac-linux/sync_now.command` |
| start / stop the dashboard | `windows\start_dashboard.cmd` / close its window | `mac-linux/start_dashboard.command` / `mac-linux/stop_dashboard.command` |
| watch workouts, Garmin login | `windows\garmin_calendar.cmd` | `mac-linux/garmin_calendar.command` |
| daily automatic sync on / off | `windows\setup_task.ps1` / `windows\remove_task.ps1` | `mac-linux/setup_daily_sync.command` / `mac-linux/remove_daily_sync.command` |

On **macOS** the first double-click on a downloaded `.command` file may be blocked ("unidentified developer"):
right-click the file → **Open** → **Open**, once per file. If a file does not start at all, ask them to open
Terminal and run `chmod +x <path of this folder>/mac-linux/*.command`. Recommend a folder outside Documents/Desktop/iCloud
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
     `powershell -ExecutionPolicy Bypass -File "<full path of this folder>\windows\setup_task.ps1"` – fill in the full path
     for them. It prints `Task 'Garmin Sync' set up.`
   - macOS/Linux: start **`mac-linux/setup_daily_sync.command`** (launchd on macOS, a systemd user timer or cron on Linux).
     If macOS asks whether uv may access the folder, click Allow.
5. **Settings:** you will write `settings.json` in step 4 (the person does not need to do anything now).

If a step cannot be done right now (e.g. no key yet), continue with the interview and come back later.

## Step 2 – Look at the data first

Before asking, read what Garmin already knows so you only ask what is missing:

- `data/activities_summary.csv`: sports, volume per week over the last 3–12 months, longest sessions, typical
  elevation, how often they train, recent breaks.
- `data/days_summary.csv`: resting HR, HRV, sleep (median of the last 28 days).
- `data/hr_zones.json`: Garmin's heart-rate zones (entries per sport/method with `zone1Floor` … `zone5Floor`,
  `maxHeartRateUsed`, `lactateThresholdHeartRateUsed`). Use the entry of their main sport (`RUNNING` for runners,
  `CYCLING` for cyclists – ask first, see step 3).
- `data/hrv.json`: `baseline.balancedLow` / `balancedUpper` = personal HRV band.

Give a short, friendly summary ("You ran about 3 times a week, ~4 h, mostly trail …") and ask if it matches.

## Step 3 – Coaching interview (one question at a time)

**Ask first: "What is your main sport – running/trail running or cycling (road, gravel, MTB, indoor)?"** The answer
decides the zones, the dashboard's metrics and some questions below (marked *runners* / *cyclists*). Store it as
`athlete.main_sport` = `"running"` or `"cycling"` in the plan. Other sports (ski touring, strength, a cyclist's winter
runs) are fine as secondary sports.

Cover these topics; skip what the data already answered, ask follow-ups where answers are vague:

1. **Goals:** main goal and why; races with date, distance, elevation and priority (A = main race, B, C);
   anything else (e.g. "stay healthy", "get faster uphill").
2. **Background:** years of training, best performances, longest race/run, sports history.
   - **What went wrong in past races** – not only which races, but why: fuelling/stomach, overload or injury,
     pacing, a fall, heat. These lessons shape how carefully the plan builds up.
   - **Pacing of easy sessions** in their own words ("how easy are your easy runs/rides?") – then compare with the
     data (average HR of easy runs or rides vs Z1). Many runners run easy days too hard; if the data shows it, say so kindly and
     make "really easy" a priority.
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
7. **Heart-rate measurement:** ask which watch they use and whether they run with a **chest strap**, an
   **optical armband** or only the wrist sensor. Wrist and armband HR are often unreliable in intervals, strides,
   cold weather and on rough terrain (they can lock onto the step rhythm) – without a chest strap, judge hard
   sessions more by pace/VAM and RPE than by HR, and note this in the profile.
   - **Watch at night and in winter:** do they sleep with the watch? (Without it there is no HRV and sleep data,
     and the dashboard's recovery check does not work – recommend wearing it at night.) Do they wear it over their
     sleeve in winter? (Then the wrist sensor gives no HR – an armband or chest strap is needed.)
   - *Cyclists:* chest strap is common on the bike; the wrist sensor is unreliable on rough roads and with a tight
     grip. Ask about a **power meter or smart trainer** (yes/no, which), whether they ride **indoors** (Zwift,
     TrainerRoad …) and how much, and which bikes (road, gravel, MTB, TT).
8. **Heart-rate zones:** show the Garmin zones you found for their main sport. Explain that the dashboard's
   time-in-zone comes from Garmin, so the plan must use **the same zones as Garmin's zones for that sport**; if they
   want other zones, they should change them in Garmin Connect too. Note lactate threshold HR and max HR.
   - *Cyclists with a power meter:* their **FTP** in watts and when/how it was measured (20-min test, ramp test,
     estimate). No recent test → plan one in the first 2–3 weeks.
9. **Preferences:** how detailed the plan should be, structured workouts on the watch (yes/no), target RPE,
   check-in day (default Sunday), language and tone.
10. **Fuelling and stomach:** which products they use in races (drink/carb mix, gels, caffeine gels, bars), how
    many grams of carbohydrate per hour they manage now, and whether they have had **stomach problems** (cramps,
    nausea) in races or long runs. If fuelling is weak or caused problems, plan gut training in the long runs
    (start ~40–50 g/h with their race products, +10 g/h every 1–2 long runs if no symptoms).
11. **Winter terrain and safety** (only if they ski tour or go into snowy mountains): avalanche training and
    equipment (transceiver, shovel, probe), experience off-piste, or piste touring only. Without training and
    equipment, plan piste tours on signposted ascent routes only.
12. **Location for weather:** home town and, if relevant, a mountain station; avalanche regions if they go into winter
   terrain (avalanche.report covers Tyrol, South Tyrol and Trentino – region IDs are in the feed; elsewhere leave
   avalanches empty).
13. **Calendar (optional):** whether they want sessions in Google Calendar too (only if a calendar connector is
    available in Claude), and whether with or without reminders.

**Optional block – offer it:** "A few more quick questions now (about 5–10 minutes), or later at the first
check-in?" If later, note them as open in the profile and ask them at the first check-in.

- **Fixed and social sessions:** group runs, a weekly run with a friend, club training – the week is built
  around them (they count as easy runs unless they are hard).
- **Terrain and places:** do they love the mountains on nice days (then put mountain routes into easy and long
  runs)? Is there a flat route or a track nearby (needed for flat quality sessions)? A steady climb for tests?
  Nearest ski resorts or touring areas?
- **Watch workouts:** recoveries by time or "until lap button"? Target RPE in every session (yes/no)?
- **Check-in style:** weekly only, or also short daily check-ins? Should Claude ask about niggles at check-ins, or
  wait until they report them?
- **Strength:** gym or home, which equipment, experience with exercises like split squats, step-ups, eccentric
  calf raises.
- **Gear limits:** chest strap, poles, spikes/microspikes for icy trails, trainer – what is available.
- **Race admin:** registration status and opening/sell-out dates of their races; do they track an ITRA or UTMB
  score as a goal?
- **Tests:** are they willing to do two short field tests (30 min uphill, 20 min flat, both with a chest strap) a
  few times per season to check their zones and progress?

### Completeness check before writing anything

Go through this list and make sure every **required** point has a real answer (from the data or from the person).
If something is missing, explain in one sentence why it matters and ask for it – do not guess and do not skip it.
If the person cannot answer now, note it as open in the profile and plan conservatively until it is answered.

| Required | Why it matters |
|---|---|
| Main sport (running or cycling) | zones, dashboard metrics and the questions that follow |
| Main goal and main race (date, distance, elevation) – or "no race, general fitness" | the season plan is built backwards from it |
| Realistic hours per week and free days | the plan must fit real life |
| Current or past injuries, recurring niggles, health conditions, HR-affecting medication | safety and load limits |
| Training of the last 3 months (from the data – confirm it matches) | the starting volume |
| Heart-rate zones (Garmin running zones) and how HR is measured (chest strap / wrist / armband) | targets and evaluation |
| Sports besides the main one, incl. activities without the watch | total load |
| Location for weather (home town) | conditions in the dashboard |
| What went wrong in past races (or "no races yet") | the build-up and the main risks |
| Fuelling: products, current g/h, stomach problems yes/no | gut training in the long runs |
| Watch worn at night? Over the sleeve in winter? | recovery check and usable HR |
| How easy their easy sessions really are (own view + data) | the most common mistake in the plan |
| Cyclists only: power meter / smart trainer yes or no, FTP if known, indoor share | targets in watts or HR, test plan |
| Ski tourers only: avalanche training and equipment, or piste only | safety of winter tours |

Optional (ask, but fine to leave open): other races, best performances, strengths/weaknesses, mountain station and
avalanche regions, calendar, plan detail and tone, and the optional block above.

Then summarise the athlete in 6–10 lines (including untracked activities and how HR is measured), say which
optional points are still open, and ask: "Did I get that right? Anything to add?"

## Step 4 – Write the private files

Use the templates in this folder and the schema in `COACHING_WITH_CLAUDE.md`:

1. **`settings.json`** from `settings.example.json`: `weather.places` (1st = home, optional 2nd = mountain
   station, with lat/lon/elevation – look up coordinates of well-known places, ask if unsure), `weather.timezone`,
   `avalanche.regions` (or an empty list).
2. **`coach/athlete_profile.md`** from `coach/athlete_profile.example.md`: everything from the interview, the data
   summary, baselines, zones, rules and agreements. This is the coach's memory – keep it factual.
3. **`coach/training_plan.json`** from `coach/training_plan.example.json`:
   - `athlete`: `main_sport` (`"running"` or `"cycling"`), the zones of the main sport – `hr_zones_run` for runners,
     `hr_zones_bike` for cyclists (Z1–Z5 as `[low, high]`, from Garmin's `RUNNING` / `CYCLING` entry) –,
     `lactate_threshold_hr`, `hr_max`, `baseline` (`resting_hr`, `hrv_ms`, `hrv_band`); cyclists with a power meter
     also `ftp_w` and `ftp_date`.
   - `races[]`: all races with `date`, `name`, `km`, `elev`, `prio`, `status`.
   - `season`: training blocks until the main race (`blocks[]` with `name`, `from`, `to`) and `weeks[]` with
     planned hours per sport, a recovery week every 3–4 weeks, progression of at most ~10 % per week from the
     current level (use the last 4 weeks from the data as the starting point, not their wishes).
   - `week` and `days[]`: the **first week** – conservative, mostly easy, at most one quality session, every day
     with `type`, `title`, `duration_min`, `intensity`, `rpe`, `details`, `target_hr`, **`sessions`** (the readable
     structure: one part per session of the day, numbered `steps`, strength as `exercises` with name + dose, `notes`
     – see `COACHING_WITH_CLAUDE.md`) and, for intervals, a `workout`.
   - `rules`: the agreed rules (e.g. resting HR above baseline + 4 or HRV below the band → quality session easy;
     the pain rule).
4. Check that `coach/training_plan.json` is valid JSON and that the dates are correct weekdays.

## Step 5 – Finish

1. Ask them to start **`start_dashboard`** (the browser opens the dashboard). Optional shortcut – Windows:
   right-click `windows\start_dashboard.cmd` → *Show more options* → *Send to* → *Desktop*; macOS: drag
   `mac-linux/start_dashboard.command` into the Dock (right side) or make an alias on the desktop.
2. If they want workouts on the watch: start **`garmin_calendar`** once and log in with their Garmin
   account in that window (the password is entered only there; only login tokens are kept). Afterwards the
   dashboard's **Sync** button uploads changed workouts automatically.
3. Explain the routine in three sentences: train, sync after sessions, ask Claude to evaluate sessions; weekly
   check-in on the agreed day ("check-in" in the chat), where Claude reviews the week and writes the next one.
4. Optional: offer the **dashboard on the phone** (see the section "Optional – dashboard on the phone" below).
5. Suggest saving these instructions for future chats (e.g. as Claude project instructions):
   *"You are my endurance coach. At the start of every chat read COACHING_WITH_CLAUDE.md and
   coach/athlete_profile.md in my coaching folder, then my current data in data/."*
6. Tell them setup is complete and what you will do at the first check-in.

## Optional – dashboard on the phone

A read-only copy of the dashboard as a **private page in their Claude account**: same views, day picker, plan with
exercise checklist, check-ins (read-only); it works on iPhone and Android, also when the computer is off, and shows
the state of the last refresh. Offer it at the end of the setup or whenever they ask. It needs a page/artifact
publishing tool in Claude and scheduled tasks; if this session has neither, say so and skip it.

1. **Explain first and ask for consent:** the page holds their health data on Anthropic's servers (private to
   their account, never shared). The refresh runs only while their computer is on and the Claude desktop app is open.
2. **Build:** `uv run --quiet dashboard/snapshot.py` → `dashboard/snapshot/` (index.html, app.js, style.css,
   theme.js, snapshot.json, vendor/chart.umd.min.js; git-ignored). No internet needed – the weather comes from
   `data/conditions/`, which the daily sync fills.
3. **Publish** all files of `dashboard/snapshot/` as **one new private page** titled "Training", publishing the
   files as they are (a files-based publish tool, paths relative to the folder). Note the page's ID and link.
4. **Check** that the page opens and its HTML starts with `<!DOCTYPE html>`. Some publishing tools wrap the page in
   an extra HTML frame with a white base style; remove it if an edit tool is available – otherwise it is harmless
   (the page's own styles override it).
5. **Scheduled refresh:** create a scheduled task that needs this computer, e.g. daily at 12:00 and 20:00 (after
   the morning sync and after evening training), with this prompt – fill in the folder path and the page ID:

   ```
   Refresh the private phone snapshot of my training dashboard. Do only these steps, quietly, and do not change any other files.
   1. On my computer, run: cd "<project folder>" && uv run --quiet dashboard/snapshot.py
      If the computer cannot be reached or the command fails, stop and report the error in one line.
   2. Stage every file of <project folder>/dashboard/snapshot/ (recursively). Do not open, edit or re-type them,
      and do not read the page's current files.
   3. Republish the existing page <page ID> (never create a new one) with these unchanged files, paths relative to
      the snapshot folder with forward slashes (e.g. vendor/chart.umd.min.js), on top of the live version; keep the
      title. If the page is shared with anyone, keep its sharing as it is.
   4. If the published index.html starts with an extra wrapper before "<!DOCTYPE html>" and an edit tool is
      available, remove it; otherwise leave it – it is harmless – and do not report it as a problem.
   5. Finish with one line: snapshot size and build time.
   The snapshot contains my personal training data; it must only ever go to this private page.
   ```
6. **Home screen:** open the link in the phone's browser (iPhone: Safari, Android: Chrome), sign in to Claude once,
   then Share → "Add to Home Screen" (iPhone) or ⋮ → "Add to Home screen" (Android). The Claude app also lists the
   page under artifacts.
7. Note the page link, its ID and the task in `coach/athlete_profile.md`, so later chats can find them.
