# /// script
# requires-python = ">=3.12"
# dependencies = ["mcp>=1.2,<2", "garmin-connect-personal-api-python"]
# ///
"""
Local MCP server for Claude Desktop based on the official
Garmin Connect Personal API (Garmin's own Python client).

The API key is read from ~/.config/garmin/connect-personal-api-key
(or the environment variable GARMIN_PERSONAL_API_KEY).
The access token (valid ~24 h) is fetched and cached automatically.
"""
from datetime import date, timedelta
from pathlib import Path

from garmin_personal_api import (
    GarminPersonalApiClient,
    HttpError,
    PersonalApiAuthenticator,
    resolve_api_key,
)
from mcp.server.fastmcp import FastMCP

mcp = FastMCP("garmin")
_auth = PersonalApiAuthenticator()
FIT_DIR = Path.home() / "Garmin-FIT"


def _call(fn):
    """Runs fn(client); fetches a new token once if it is expired/invalid."""
    api_key = resolve_api_key()
    for attempt in range(2):
        token = _auth.obtain_token(api_key, force_refresh=attempt > 0)
        with GarminPersonalApiClient(token.access_token) as client:
            try:
                return fn(client)
            except HttpError as e:  # 401 -> renew token and retry
                if attempt == 0 and e.status_code == 401:
                    continue
                raise


def _today() -> str:
    return date.today().isoformat()


def _days_ago(n: int) -> str:
    return (date.today() - timedelta(days=n)).isoformat()


# ---------- Activities ----------

@mcp.tool()
def search_activities(start_date: str | None = None, end_date: str | None = None,
                      activity_type: str | None = None, limit: int = 20, start: int = 0):
    """Search activities. Dates YYYY-MM-DD. activity_type e.g. running, cycling, swimming."""
    return _call(lambda c: c.search_activities(start=start, limit=limit, start_date=start_date,
                                               end_date=end_date, activity_type=activity_type))


@mcp.tool()
def activity(activity_id: int):
    """Details of an activity."""
    return _call(lambda c: c.get_activity(activity_id))


@mcp.tool()
def activity_workouts(activity_id: int):
    """Workout/interval structure of an activity."""
    return _call(lambda c: c.get_activity_workouts(activity_id))


@mcp.tool()
def download_activity(activity_id: int) -> str:
    """Downloads the original activity file (FIT, as ZIP) to ~/Garmin-FIT and returns the path."""
    data = _call(lambda c: c.download_activity(activity_id))
    FIT_DIR.mkdir(exist_ok=True)
    path = FIT_DIR / f"{activity_id}.zip"
    path.write_bytes(data if isinstance(data, (bytes, bytearray)) else bytes(data))
    return str(path)


# ---------- Health / recovery ----------

@mcp.tool()
def sleep(calendar_date: str | None = None):
    """Sleep of one night (YYYY-MM-DD, default: today)."""
    return _call(lambda c: c.get_daily_sleep(calendar_date or _today()))


@mcp.tool()
def sleep_summaries(start_date: str | None = None, end_date: str | None = None):
    """Sleep summaries for a period (max. 31 days, default: last 14 days)."""
    return _call(lambda c: c.get_daily_sleep_summaries(start_date or _days_ago(13), end_date or _today()))


@mcp.tool()
def hrv(calendar_date: str | None = None):
    """HRV of one night incl. baseline and status."""
    return _call(lambda c: c.get_daily_hrv(calendar_date or _today()))


@mcp.tool()
def hrv_summaries(start_date: str | None = None, end_date: str | None = None):
    """HRV summaries for a period (default: last 28 days)."""
    return _call(lambda c: c.get_daily_hrv_summaries(start_date or _days_ago(27), end_date or _today()))


@mcp.tool()
def body_battery(start_date: str | None = None, end_date: str | None = None):
    """Body Battery for a period (max. 31 days, default: last 7 days)."""
    return _call(lambda c: c.get_daily_body_battery(start_date or _days_ago(6), end_date or _today()))


@mcp.tool()
def daily_summaries(start_date: str | None = None, end_date: str | None = None):
    """Daily summaries (resting HR, calories, intensity minutes …), default: last 7 days."""
    return _call(lambda c: c.get_daily_summaries(start_date or _days_ago(6), end_date or _today()))


@mcp.tool()
def stress(start_date: str | None = None, end_date: str | None = None):
    """Daily stress (max. 28 days, default: last 7 days)."""
    return _call(lambda c: c.get_daily_stress(start_date or _days_ago(6), end_date or _today()))


@mcp.tool()
def steps(start_date: str | None = None, end_date: str | None = None):
    """Steps per day (max. 28 days, default: last 7 days)."""
    return _call(lambda c: c.get_daily_steps(start_date or _days_ago(6), end_date or _today()))


@mcp.tool()
def heart_rate(calendar_date: str | None = None):
    """Heart rate curve of a day."""
    return _call(lambda c: c.get_daily_heart_rate(calendar_date or _today()))


@mcp.tool()
def spo2(calendar_date: str | None = None):
    """Pulse oximeter values of a day."""
    return _call(lambda c: c.get_daily_spo2(calendar_date or _today()))


@mcp.tool()
def weight(start_date: str | None = None, end_date: str | None = None):
    """Weight measurements/body composition (default: last 30 days)."""
    return _call(lambda c: c.get_weight_measurements(start_date or _days_ago(29), end_date or _today()))


# ---------- Profile ----------

@mcp.tool()
def profile_settings():
    """Profile: units, time zone, training days."""
    return _call(lambda c: c.get_user_profile_settings())


@mcp.tool()
def heart_rate_zones():
    """Configured heart rate zones."""
    return _call(lambda c: c.get_heart_rate_zones())


@mcp.tool()
def fitness_age(calendar_date: str | None = None):
    """Fitness age and influencing factors."""
    return _call(lambda c: c.get_fitness_age(calendar_date or _today()))


@mcp.tool()
def raw_get(path: str, params: dict | None = None):
    """Raw GET on any Personal API endpoint (for data without its own tool)."""
    return _call(lambda c: c.get(path, params=params))


if __name__ == "__main__":
    mcp.run()
