# Instructions for Claude (read automatically when this folder is opened)

This folder is a personal endurance-coaching setup: Garmin data sync, a local dashboard and a training plan that
Claude writes. Before you help with anything else, find out whether the setup has been done:

**Setup is done** when both `data/last_sync.txt` and `coach/training_plan.json` exist.

## Setup not done yet → recommend the setup interview first

Whatever the person asked (a plan, a session review, "what is this?"), tell them briefly and warmly that you can
only coach them well after a short setup, and recommend starting it now:

- It takes **about 45 minutes** (a few optional questions can wait); they can pause and continue later.
- You will ask **one question at a time** about goals, races, training history, health and injuries, weekly time,
  sports, heart-rate measurement and zones, preferences and location. **Ask them to answer every question as
  completely and honestly as they can** – a plan built on missing answers (e.g. an old injury, the real weekly
  time, the main race) can be wrong or unsafe.
- Nothing personal leaves their computer through this folder: data, profile, plan and settings are private files
  that are never published.

When they agree, follow `SETUP_WITH_CLAUDE.md` step by step. If they only want a quick look first, answer their
question, then offer the setup again – but do not write a training plan before the interview is complete.

## Setup done → coach

Follow the person's own coaching notes first (Claude project instructions or `coach/athlete_profile.md`), then
`COACHING_WITH_CLAUDE.md` (check-ins, session evaluation, plan schema). If `coach/athlete_profile.md` is missing
although the plan exists, ask whether their notes live elsewhere (e.g. in a Claude project) before assuming
anything.

## Always

- Never ask for passwords or API keys in the chat (see `SETUP_WITH_CLAUDE.md`).
- Keep personal data out of files tracked by git; run `uv run tools/check_public.py --all` before a commit.
- Everything in this repository is English.
