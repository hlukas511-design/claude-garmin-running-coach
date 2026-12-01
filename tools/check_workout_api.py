# /// script
# requires-python = ">=3.12"
# dependencies = ["garmin-connect-personal-api-python"]
# ///
"""Read-only: checks whether the Garmin Personal API client can create/schedule workouts.
Writes the result to tools/workout_api_result.txt (no changes in Garmin Connect)."""
import inspect, sys, traceback
from pathlib import Path
import garmin_personal_api as gpa
from garmin_personal_api import GarminPersonalApiClient, HttpError, PersonalApiAuthenticator, resolve_api_key

out = []
def p(*a): out.append(" ".join(str(x) for x in a))

p("Package version:", getattr(gpa, "__version__", "?"), "| file:", gpa.__file__)
methods = [m for m in dir(GarminPersonalApiClient) if not m.startswith("__")]
p("\n== All methods of the client ==")
for m in methods:
    f = getattr(GarminPersonalApiClient, m)
    try: sig = str(inspect.signature(f))
    except Exception: sig = ""
    p(f"{m}{sig}")
p("\n== Source of relevant methods (workout/schedule/calendar/training/request/post/put) ==")
for m in methods:
    if any(k in m.lower() for k in ("workout", "schedul", "calendar", "training", "request", "post", "put", "_get", "_send")):
        try: p(f"\n--- {m} ---\n" + inspect.getsource(getattr(GarminPersonalApiClient, m)))
        except Exception as e: p(f"--- {m}: no source ({e})")
try:
    p("\n== Module constants (URLs) ==")
    for mod in [gpa] + [sys.modules[n] for n in list(sys.modules) if n.startswith("garmin_personal_api")]:
        for k, v in vars(mod).items():
            if isinstance(v, str) and ("http" in v or "service" in v): p(f"{mod.__name__}.{k} = {v}")
except Exception: p(traceback.format_exc())

# read-only test: fetch the workout list if there is a method for it
try:
    token = PersonalApiAuthenticator().obtain_token(resolve_api_key())
    with GarminPersonalApiClient(token.access_token) as c:
        for m in methods:
            if "workout" in m.lower() and m.lower().startswith(("get", "list")) and "activity" not in m.lower():
                try:
                    r = getattr(c, m)()
                    p(f"\nTest {m}(): OK, response (shortened):", str(r)[:800])
                except TypeError as e: p(f"\nTest {m}: needs parameters ({e})")
                except HttpError as e: p(f"\nTest {m}: HTTP {getattr(e,'status_code','?')} {e}")
except Exception: p("\nToken/test error:\n" + traceback.format_exc())

target = Path(__file__).with_name("workout_api_result.txt")
target.write_text("\n".join(out), encoding="utf-8")
print("\n".join(out[:60])); print(f"\n... complete in {target}")
