/* Training dashboard – vanilla JS, no external calls except the local API. */
"use strict";

const RELOAD_MS = 5 * 60 * 1000;
const SYNC_YELLOW_H = 24, SYNC_RED_H = 36;
const charts = {};
let lastData = null;
let lastD = null;
let tableSort = { key: "date", direction: -1 };
let showAllActs = false;
let loadMetric = (() => { try { const m = localStorage.getItem("loadMetric"); return ["km", "elev", "load"].includes(m) ? m : "km"; } catch { return "km"; } })();

/* ------------------------------------------------------------ Helpers */
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const info = (t) => `<span class="info" tabindex="0" title="${esc(t)}">i</span>`;
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const nf = (v, d = 0) => (isNum(v) ? v.toLocaleString("en-GB", { minimumFractionDigits: d, maximumFractionDigits: d }) : "–");
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const sum = (arr, f) => arr.reduce((s, x) => { const v = f(x); return s + (isNum(v) ? v : 0); }, 0);

function parseDate(s) { // "YYYY-MM-DD[ hh:mm]" -> local Date (midnight)
  if (!s || typeof s !== "string") return null;
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
}
function key(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }
function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
function mondayOf(d) { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); return addDays(x, -((x.getDay() + 6) % 7)); }
function daysBetween(a, b) { return Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 864e5); }
function today() { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()); }
function isoWeek(d) { // ISO calendar week
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const wd = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - wd);
  const j1 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t - j1) / 864e5 + 1) / 7);
}
const fDate = (d, opt) => (d ? d.toLocaleDateString("en-GB", opt) : "–");
const fShort = (d) => fDate(d, { weekday: "short", day: "2-digit", month: "2-digit" });
const fTM = (d) => fDate(d, { day: "2-digit", month: "2-digit" });
const fWt = (d) => fDate(d, { weekday: "short" }).replace(".", "");
function fHours(min) {
  if (!isNum(min)) return "–";
  if (min < 60) return `${Math.round(min)} min`;
  const h = Math.floor(min / 60), m = Math.round(min % 60);
  return `${h}:${String(m).padStart(2, "0")} h`;
}

const PLAN_TYPES = {
  rest: "Rest day", easy_run: "Easy run", quality_run: "Quality run", long_run: "Long run",
  easy_ride: "Easy ride", quality_ride: "Quality ride", long_ride: "Long ride",
  bike: "Bike", ski_tour: "Ski touring", strength: "Strength", bouldering: "Bouldering", race: "Race",
};
const ACT_TYPES = {
  running: "Run", trail_running: "Trail run", track_running: "Track", treadmill_running: "Treadmill",
  virtual_run: "Virtual run", ultra_run: "Ultra", cycling: "Bike", road_biking: "Road bike",
  gravel_cycling: "Gravel", mountain_biking: "MTB", virtual_ride: "Zwift/trainer", indoor_cycling: "Indoor bike",
  backcountry_skiing: "Ski touring", resort_skiing: "Alpine skiing", cross_country_skiing: "XC skiing",
  skate_skiing: "Skate skiing", strength_training: "Strength", yoga: "Yoga", walking: "Walk", hiking: "Hike",
  mountaineering: "Mountaineering", indoor_cardio: "Cardio", bouldering: "Bouldering", indoor_climbing: "Climbing",
  rock_climbing: "Climbing", tennis_v2: "Tennis", tennis: "Tennis", lap_swimming: "Swim", open_water_swimming: "Swim",
};
const planTypeName = (t) => PLAN_TYPES[t] || (t ? String(t).replace(/_/g, " ") : "Session");
const actTypeName = (t) => ACT_TYPES[t] || (t ? String(t).replace(/_/g, " ") : "Activity");
const isRun = (t) => /run/i.test(t || "");
const isBike = (t) => /cycl|ride|biking|bike/i.test(t || "");
const isSkiTour = (t) => /backcountry|ski_tour|splitboard/i.test(t || "");
const isOnFoot = (t) => /run|backcountry|ski_tour|splitboard|hiking|mountaineering/i.test(t || "");
const counts = (a) => a.type !== "walking"; // walking does not count as training

/* ---------- Main sport (training_plan.json → athlete.main_sport: "running" default, or "cycling").
   Everything that counts "the main sport" – week metrics, time in zone, intensity tab, elevation, zones – reads
   SPORT; the rest of the dashboard (recovery, load, plan, season, check-ins) is the same for every sport. */
const SPORT_PROFILES = {
  running: {
    key: "running", season: "run", isMain: isRun, elevOf: isOnFoot, zonesKey: "hr_zones_run",
    noun: "run", nouns: "runs", Noun: "Run", kmLabel: "Run km", elevLabel: "Elevation on foot",
    elevInfo: "Running, ski touring, hiking, mountaineering – not cycling.",
    kmInfo: "No target: the plan steers time, elevation and intensity, not run km (in winter part of the volume may be ski touring).",
    planElev: (t) => /run|race/.test(t.type || "") || t.type === "ski_tour",
  },
  cycling: {
    key: "cycling", season: "bike", isMain: isBike, elevOf: isBike, zonesKey: "hr_zones_bike",
    noun: "ride", nouns: "rides", Noun: "Ride", kmLabel: "Ride km", elevLabel: "Elevation on the bike",
    elevInfo: "Climbing on all rides (road, gravel, MTB, indoor rides with simulated climbs).",
    kmInfo: "No target: the plan steers time, climbing and intensity, not km (indoor and outdoor km are not comparable).",
    planElev: (t) => /ride|bike|race/.test(t.type || ""),
  },
};
let SPORT = SPORT_PROFILES.running;
const TYPE_MATCHES = {
  easy_run: isRun, quality_run: isRun, long_run: isRun, race: (t) => SPORT.isMain(t),
  easy_ride: isBike, quality_ride: isBike, long_ride: isBike,
  bike: isBike, ski_tour: isSkiTour,
  strength: (t) => /strength|fitness|cardio|hiit/i.test(t),
  bouldering: (t) => /boulder|climb/i.test(t),
};

/* ---------- Colour categories (same everywhere: easy / moderate / hard / rest / bike / ski touring / other) */
const CAT_NAME = { easy: "easy", moderate: "moderate", hard: "hard", rest: "rest" };
function intensityFromText(day) {
  const i = String(day.intensity || "").toLowerCase();
  if (day.type === "race" || day.type === "quality_run" || day.type === "quality_ride" || /hard|intense|high|threshold|vo2|max/.test(i)) return "hard";
  if (/moderate|tempo|steady|brisk/.test(i)) return "moderate";
  return "easy";
}
function planKat(day) { // colour = intensity only
  if (!day || day.type === "rest") return "rest";
  return intensityFromText(day);
}
function zoneList(athlete) { // HR zones of the main sport (Garmin's zones for that sport), running zones as fallback
  const z = athlete && (athlete[SPORT.zonesKey] || athlete.hr_zones_run);
  if (!z || typeof z !== "object") return [];
  return Object.entries(z).filter(([, v]) => Array.isArray(v) && v.length === 2 && isNum(v[0]) && isNum(v[1])).sort((a, b) => a[1][0] - b[1][0]);
}
function zoneIndex(hr, zones) {
  if (!isNum(hr) || !zones.length) return -1;
  const i = zones.findIndex(([, [, hi]]) => hr <= hi);
  return i < 0 ? zones.length - 1 : i;
}
// Minutes per run zone for one activity. Preferred: time in zone from the watch's HR samples (hr_zones_s = Garmin
// hrTimeInZone, seconds Z1–Z5, same zones as athlete.hr_zones_run); time below the Z1 floor (walking, standing) counts as Z1.
// Fallback for activities without zone data: the whole duration in the zone of the avg HR.
function zoneMinutes(a, zones) {
  if (!zones.length || !isNum(a.duration_min) || a.duration_min <= 0) return null;
  const s = a.hr_zones_s;
  if (Array.isArray(s) && s.length === zones.length) {
    const m = s.map((v) => (isNum(v) && v > 0 ? v / 60 : 0));
    const sum = m.reduce((x, y) => x + y, 0);
    if (sum > 0) {
      const rest = a.duration_min - sum;
      if (rest > 0 && rest < a.duration_min * 0.25) m[0] += rest; // larger gaps = missing HR, not counted
      return { min: m, exact: true };
    }
  }
  if (!isNum(a.hr_avg)) return null;
  const m = zones.map(() => 0);
  m[zoneIndex(a.hr_avg, zones)] = a.duration_min;
  return { min: m, exact: false };
}
const zoneKat = (i) => (i <= 0 ? "easy" : i === 1 ? "moderate" : "hard");
// Intensity of an activity (easy / moderate / hard).
// Runs with zone data: time in zone – hard = ≥ 5 min in Z4+ or ≥ 20 min in Z3+, moderate = ≥ 25 % of the time above Z1.
// Other sports (zones are running zones): Garmin training effect – hard = anaerobic ≥ 2.0 (intervals),
// moderate = aerobic ≥ 3.0. Aerobic TE alone never makes a session hard: long easy sessions also reach 4.
function actCatInfo(a, zones) {
  const zm = SPORT.isMain(a.type) ? zoneMinutes(a, zones) : null;
  if (zm && zm.exact && zm.min.length >= 4) {
    const m = zm.min, tot = sum(m, (x) => x), z2 = tot - m[0], z3 = sum(m.slice(2), (x) => x), z4 = sum(m.slice(3), (x) => x);
    const kat = z4 >= 5 || z3 >= 20 ? "hard" : tot > 0 && z2 / tot >= 0.25 ? "moderate" : "easy";
    return { kat, reason: `${nf(z3)} min in ${zones[2][0]}+, ${nf(tot ? (z2 / tot) * 100 : 0)} % above ${zones[0][0]}` };
  }
  if (isNum(a.te_aerobic) && a.te_aerobic > 0) {
    const ana = isNum(a.te_anaerobic) ? a.te_anaerobic : 0;
    const kat = ana >= 2 ? "hard" : a.te_aerobic >= 3 ? "moderate" : "easy";
    return { kat, reason: `training effect aerobic ${nf(a.te_aerobic, 1)} / anaerobic ${nf(ana, 1)}` };
  }
  if (SPORT.isMain(a.type) && isNum(a.hr_avg) && zones.length) {
    const i = zoneIndex(a.hr_avg, zones);
    return { kat: zoneKat(i), reason: `avg HR in ${zones[i][0]}` };
  }
  return { kat: "easy", reason: null };
}
const actCat = (a, zones) => actCatInfo(a, zones).kat;

// Compact time-in-zone strip for one run (Z1 … Z5), same colours as the Intensity tab
function zoneStrip(a, D, { large = false } = {}) {
  if (!SPORT.isMain(a.type)) return "";
  const zm = zoneMinutes(a, D.zones);
  if (!zm || !zm.exact) return "";
  const tot = sum(zm.min, (x) => x);
  if (tot <= 0) return "";
  const parts = zm.min.map((m, i) => ({ m, i })).filter((t) => t.m >= 0.5);
  const title = zm.min.map((m, i) => `${D.zones[i][0]} ${fHours(m)}`).join(" · ");
  const tipText = zm.min.map((m, i) => `${D.zones[i][0]} · ${D.zones[i][1][0]}–${D.zones[i][1][1]} bpm\t${fHours(m)} · ${nf((m / tot) * 100)} %`).join("\n");
  return `<div class="zs${large ? " large" : ""}" data-tip-head="Time in zone" title="${esc(tipText)}" role="img" aria-label="Time in zone: ${esc(title)}">
    <span class="zs-track">${parts.map((t) => `<i class="zs-${t.i + 1}" style="flex-grow:${t.m.toFixed(2)}"></i>`).join("")}</span>
    ${large ? `<span class="zs-text">${isBike(a.type) ? `<span class="zs-lab">HR</span>` : ""}${parts.map((t) => `<span><b class="zs-p zs-${t.i + 1}"></b>${esc(D.zones[t.i][0])} ${fHours(t.m)}</span>`).join("")}</span>` : ""}
  </div>`;
}
const sportBadge = (text) => `<span class="sport">${esc(text)}</span>`;
function legendHtml() {
  return ["easy", "moderate", "hard", "rest"]
    .map((k) => `<span class="k-${k}"><span class="dot-int"></span>${esc(CAT_NAME[k])}</span>`).join("");
}
// Faulty recording: under 0.5 km AND under 2 min
const isFaulty = (a) => (!isNum(a.distance_km) || a.distance_km < 0.5) && (!isNum(a.duration_min) || a.duration_min < 2);

function targetHr(z) {
  if (z === null || z === undefined || z === "") return null;
  const s = String(z);
  return /\d$/.test(s) ? `${s} bpm` : s;
}
function prettyKey(k) {
  const s = String(k).replace(/_/g, " ");
  if (s.length <= 3 && /^[a-z]+$/i.test(s)) return s.toUpperCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}
function targetsHtml(obj) {
  if (obj === null || obj === undefined) return "";
  if (typeof obj !== "object") return esc(obj);
  if (Array.isArray(obj)) return esc(obj.join(", "));
  return "<dl>" + Object.entries(obj).map(([k, v]) =>
    `<dt>${esc(prettyKey(k))}</dt><dd>${typeof v === "object" && v !== null ? targetsHtml(v) : esc(v)}</dd>`).join("") + "</dl>";
}

/* ------------------------------------------------------------ Toasts */
function toast(kind, title, text, durationMs) {
  const box = $("toasts");
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.setAttribute("role", kind === "error" ? "alert" : "status");
  el.innerHTML = `<div><div class="t-title">${esc(title)}</div>${text ? `<div class="t-text">${esc(text)}</div>` : ""}</div><button type="button" aria-label="Close">×</button>`;
  const dismiss = () => el.remove();
  el.querySelector("button").addEventListener("click", dismiss);
  box.appendChild(el);
  setTimeout(dismiss, durationMs || (kind === "error" ? 12000 : 6000));
}

/* ------------------------------------------------------------ Loading */
// Phone snapshot (dashboard/snapshot.py): all API answers come from snapshot.json, read-only, no server.
const SNAP_URL = window.SNAPSHOT_URL || null;
let snapPromise = null;
if (SNAP_URL) document.documentElement.classList.add("snapshot");
async function snapFetch(url) {
  if (!snapPromise) snapPromise = fetch(SNAP_URL, { cache: "no-store" }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))));
  let snap;
  try { snap = await snapPromise; } catch (e) { snapPromise = null; return { ok: false, error: "Snapshot data not available" }; }
  const u = new URL(url, "https://snapshot.local"), p = u.pathname;
  if (p === "/api/conditions") {
    const d = u.searchParams.get("date");
    const missing = { ok: false, error: "Not stored for this day" };
    return snap.conditions[d || "live"] || { ok: true, weather: missing, avalanches: missing };
  }
  if (p === "/api/session") return snap.sessions[u.searchParams.get("id")] || { ok: false, error: `The phone snapshot includes analyses of runs from the last ${snap.session_days} days only – open the dashboard on your PC for older sessions.` };
  if (p === "/api/sync") return { ok: true, running: false };
  if (p === "/api/status") return { ...(snap.api[p] || { ok: false }), snapshot_built: snap.built };
  return snap.api[p] || { ok: false, error: "Not included in the snapshot" };
}
async function fetchJson(url) {
  if (SNAP_URL) return snapFetch(url);
  try {
    const r = await fetch(url, { cache: "no-store" });
    if (!r.ok) return { ok: false, error: `HTTP ${r.status}` };
    return await r.json();
  } catch (e) {
    return { ok: false, error: "Server not reachable" };
  }
}

let loading = false;
async function load() {
  if (loading) return;
  loading = true;
  snapPromise = null; // snapshot: read the (possibly republished) file again
  const btn = $("reload-btn");
  btn.classList.add("loading"); btn.setAttribute("aria-busy", "true");
  const [plan, act, days, status, checkins] = await Promise.all([
    fetchJson("/api/plan"), fetchJson("/api/activities"), fetchJson("/api/days"), fetchJson("/api/status"), fetchJson("/api/checkins"),
  ]);
  evaluationFetched.clear(); // fetch session analyses again on the next render
  progressData = null;
  lastData = { plan, act, days, status, checkins };
  renderAll();
  setTimeout(() => { btn.classList.remove("loading"); btn.removeAttribute("aria-busy"); }, 300);
  loading = false;
  if (!SNAP_URL && !status.ok && status.error === "Server not reachable") toast("error", "Server not reachable", "Is dashboard\\server.py still running?");
}

/* ------------------------------------------------------------ Garmin-Sync */
let syncTimer = null, syncTracked = false;

function syncUi(running, title) {
  const btn = $("sync-btn");
  btn.classList.toggle("running", running);
  btn.setAttribute("aria-busy", running ? "true" : "false");
  btn.querySelector(".long").textContent = running ? "Syncing …" : "Sync";
  btn.querySelector(".short").textContent = running ? "Sync …" : "Sync";
  btn.setAttribute("aria-label", running ? "Sync running" : "Sync Garmin");
  btn.title = title || (running ? "Sync running" : "Load Garmin data and push changed workouts to the Garmin calendar");
}

function trackSync() {
  syncTracked = true;
  if (!syncTimer) syncTimer = setTimeout(pollSync, 1500);
}

async function pollSync() {
  syncTimer = null;
  const st = await fetchJson("/api/sync");
  if (!st.ok) { syncUi(false); syncTracked = false; toast("error", "Sync status not available", st.error); return; }
  const rows = (st.output || []).filter((z) => z.trim());
  if (st.running) {
    syncUi(true, rows.length ? rows.slice(-12).join("\n") : "Sync running");
    syncTimer = setTimeout(pollSync, 2000);
    return;
  }
  syncUi(false);
  if (!syncTracked) return;
  syncTracked = false;
  if (st.error_line) {
    const otherRun = /another sync/i.test(st.error_line);
    toast(otherRun ? "warn" : "error", otherRun ? "Sync not run" : "Sync failed",
      st.error_line + (otherRun ? "" : (st.exitcode !== null && st.exitcode !== undefined ? ` (Code ${st.exitcode})` : "")));
  } else if (st.exitcode === 0) {
    const complete = rows.filter((z) => /Done/.test(z)).pop();
    toast("ok", "Garmin data synced", complete ? complete.replace(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\s+/, "").replace(/^=+\s*/, "") : "Reloading the view.");
  } else {
    toast("error", "Sync failed", `Code ${st.exitcode}`);
  }
  if (st.calendar) toast("ok", "Garmin calendar", st.calendar);
  else if (st.calendar_error) toast("warn", "Garmin calendar not updated", st.calendar_error);
  await load();
}

async function startSync() {
  const wasRunning = $("sync-btn").classList.contains("running");
  if (!wasRunning) syncUi(true);
  let r = null, st;
  try {
    r = await fetch("/api/sync", { method: "POST", headers: { "X-Dashboard": "1" }, cache: "no-store" });
    st = await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }));
  } catch (e) { st = { ok: false, error: "Server not reachable" }; }
  if (r && r.status === 409) {
    toast("warn", "Sync already running", "A second run was rejected. Please wait until the current one has finished.");
    syncUi(true); trackSync();
    return;
  }
  if (!st.ok) { syncUi(false); toast("error", "Sync could not start", st.error || (r ? `HTTP ${r.status}` : "")); return; }
  trackSync();
}

/* ------------------------------------------------------------ Preparation */
function prepare({ plan, act, days, status, checkins }) {
  const p = plan && plan.ok && plan.data && typeof plan.data === "object" ? plan.data : null;
  const activities = (act && act.ok && Array.isArray(act.data) ? act.data : [])
    .filter((a) => a && parseDate(a.date) && a.type !== "incident_detected")
    .map((a) => ({ ...a, day: String(a.date).slice(0, 10), _d: parseDate(a.date) }));
  activities.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const activitiesAll = activities.slice();
  for (let i = activities.length - 1; i >= 0; i--) if (isFaulty(activities[i])) activities.splice(i, 1);
  const daysList = (days && days.ok && Array.isArray(days.data) ? days.data : []).filter((t) => t && parseDate(t.date));
  const dayMap = new Map(daysList.map((t) => [String(t.date).slice(0, 10), t]));
  const actsPerDay = new Map();
  for (const a of activities) { if (!actsPerDay.has(a.day)) actsPerDay.set(a.day, []); actsPerDay.get(a.day).push(a); }
  const athlete = (p && p.athlete) || {};
  SPORT = SPORT_PROFILES[String(athlete.main_sport || "").toLowerCase()] || SPORT_PROFILES.running;
  const planDays = (p && Array.isArray(p.days) ? p.days : []).filter((t) => t && parseDate(t.date));
  return {
    plan: p, planError: plan && !plan.ok ? plan.error : null,
    actError: act && !act.ok ? act.error : null, daysError: days && !days.ok ? days.error : null,
    activities, activitiesAll, dayMap, actsPerDay, status: status && status.ok ? status : null, athlete,
    zones: zoneList(athlete), planDays, planMap: new Map(planDays.map((t) => [t.date, t])),
    today: viewDate(), realToday: today(), isToday: key(viewDate()) === key(today()),
    checkMap: new Map((checkins && checkins.ok && Array.isArray(checkins.data) ? checkins.data : []).filter((c) => c && c.date).map((c) => [c.date, c])),
  };
}

function renderAll() {
  if (!lastData) return;
  const D = prepare(lastData);
  D.readiness = computeReadiness(D);
  D.pmc = computePmc(D);
  lastD = D;
  const parts = [
    ["daynav", renderDayNav], ["sync-chip", renderSyncChip], ["season-row", renderSeasonLine],
    ["readiness-content", renderReadiness], ["today-content", renderToday], ["checkin", renderCheckin], ["conditions", renderConditions], ["week-days", renderWeek],
    ["trends", renderTrendTabs], ["act-table", renderTable], ["footer", renderFooter],
  ];
  for (const [id, fn] of parts) {
    try { fn(D); } catch (e) {
      console.error(id, e);
      const el = $(id);
      if (el && el.tagName !== "CANVAS") el.innerHTML = `<p class="empty">no data (error: ${esc(e.message)})</p>`;
    }
  }
}

/* ------------------------------------------------------------ Header: sync status */
function renderSyncChip(D) {
  const el = $("sync-chip"), txt = $("sync-chip-text");
  const st = D ? D.status : null;
  el.classList.remove("fresh", "moderate", "stale");
  if (!st || !st.last_sync) {
    el.classList.add("stale");
    txt.innerHTML = `<span class="garmin">Garmin · </span>unknown`;
    el.title = "Sync status unknown (data/last_sync.txt missing)";
    return;
  }
  const t = new Date(st.last_sync);
  const min = (Date.now() - t.getTime()) / 6e4, h = min / 60;
  const age = min < 5 ? "just now" : min < 60 ? `${Math.round(min)} min ago` : h < 48 ? `${Math.floor(h)} h ago` : `${Math.floor(h / 24)} days ago`;
  el.classList.add(h < SYNC_YELLOW_H ? "fresh" : h <= SYNC_RED_H ? "moderate" : "stale");
  const fmt = (d) => d.toLocaleString("en-GB", { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  txt.innerHTML = `<span class="garmin">${SNAP_URL ? "Snapshot · " : "Garmin · "}</span>${esc(age)}`;
  el.title = `Last sync\t${fmt(t)}`
    + (SNAP_URL && st.snapshot_built ? `\nSnapshot built\t${fmt(new Date(st.snapshot_built))}\nRead-only copy – it updates after the next sync on your PC.` : "")
    + (!SNAP_URL && h > SYNC_RED_H ? `\nOlder than ${SYNC_RED_H} h – please sync.` : "");
  if (SNAP_URL) el.dataset.tipHead = "Phone snapshot";
  el.setAttribute("aria-label", el.title);
}

/* ------------------------------------------------------------ Day selection (calendar in the header)
   The whole dashboard is drawn "as of" one day: D.today = chosen day, D.realToday = the real today.
   Past days and tomorrow at most (plan + forecast); the day is kept in the URL (?date=YYYY-MM-DD). */
let viewDay = (() => { const m = /[?&]date=(\d{4}-\d{2}-\d{2})/.exec(location.search); return m && parseDate(m[1]) ? m[1] : null; })();
let calMonth = null, calFocus = null;
function maxDay() { return addDays(today(), 1); }
function viewDate() {
  const d = viewDay ? parseDate(viewDay) : null;
  if (!d) return today();
  return d > maxDay() ? maxDay() : d;
}
function dayRel(d) { // "today" | "tomorrow" | "yesterday" | null
  const n = daysBetween(today(), d);
  return n === 0 ? "today" : n === 1 ? "tomorrow" : n === -1 ? "yesterday" : null;
}
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const fLong = (d) => fDate(d, { weekday: "long", day: "numeric", month: "long", ...(d.getFullYear() !== today().getFullYear() ? { year: "numeric" } : {}) });
function setViewDay(d) {
  if (!d) return;
  if (d > maxDay()) d = maxDay();
  viewDay = key(d) === key(today()) ? null : key(d);
  if (!SNAP_URL) {
    try {
      const u = new URL(location.href);
      if (viewDay) u.searchParams.set("date", viewDay); else u.searchParams.delete("date");
      history.replaceState(null, "", u);
    } catch { /* ignore */ }
  }
  weekSelected = null;
  ciDraft = null;
  renderAll();
}
function renderDayNav(D) {
  const d = D.today, rel = dayRel(d);
  $("day-text").innerHTML = `${rel ? `<span class="dn-rel">${esc(cap(rel))}</span><span class="dn-sep" aria-hidden="true"> · </span>` : ""}<span class="dn-date">${esc(fDate(d, { weekday: "short", day: "numeric", month: "short" }))}</span>`
    + (d.getFullYear() !== today().getFullYear() ? ` <span class="dn-year">${d.getFullYear()}</span>` : "");
  $("day-btn").classList.toggle("other", !D.isToday);
  $("day-btn").setAttribute("aria-label", `Shown day: ${fLong(d)}. Choose a day`);
  $("day-next").disabled = d >= maxDay();
  const b = $("view-banner");
  if (D.isToday) { b.hidden = true; b.innerHTML = ""; }
  else {
    const future = d > D.realToday;
    b.hidden = false;
    b.innerHTML = `<span class="vb-icon" aria-hidden="true">${future ? "→" : "◷"}</span>
      <span class="vb-text">${future
        ? `Looking ahead to <b>${esc(rel === "tomorrow" ? "tomorrow, " : "")}${esc(fLong(d))}</b> – plan, weather forecast and avalanche report as far as published.`
        : `Showing <b>${esc(rel === "yesterday" ? "yesterday, " : "")}${esc(fLong(d))}</b> – recovery, plan, week and trends as of that day; weather and avalanche report are archived values.`}</span>
      <button type="button" class="btn vb-back" data-today>Back to today</button>`;
  }
  if (!$("cal").hidden) renderCal();
}

function calOpen(open) {
  const cal = $("cal"), btn = $("day-btn");
  if (open === undefined) open = cal.hidden;
  if (open) {
    const d = viewDate();
    calMonth = new Date(d.getFullYear(), d.getMonth(), 1);
    calFocus = d;
    renderCal();
    cal.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    const f = cal.querySelector(".cal-d[tabindex='0']");
    if (f) f.focus();
  } else if (!cal.hidden) {
    cal.hidden = true;
    btn.setAttribute("aria-expanded", "false");
  }
}
function renderCal() {
  const D = lastD, cal = $("cal");
  if (!calMonth) return;
  const first = calMonth, start = mondayOf(first), max = maxDay(), now = today(), view = viewDate();
  const lastOfMonth = new Date(first.getFullYear(), first.getMonth() + 1, 0);
  const n = Math.ceil((daysBetween(start, lastOfMonth) + 1) / 7) * 7;
  let focusKey = calFocus && calFocus.getMonth() === first.getMonth() && calFocus.getFullYear() === first.getFullYear() ? key(calFocus) : null;
  if (!focusKey) focusKey = key(view.getMonth() === first.getMonth() && view.getFullYear() === first.getFullYear() ? view : first);
  const heads = Array.from({ length: 7 }, (_, i) => `<span class="cal-wd" aria-hidden="true">${esc(fDate(addDays(start, i), { weekday: "narrow" }))}</span>`).join("");
  const cells = [];
  for (let i = 0; i < n; i++) {
    const d = addDays(start, i), k = key(d);
    const acts = D ? (D.actsPerDay.get(k) || []).filter(counts) : [];
    const plan = D ? D.planMap.get(k) : null;
    const planned = !acts.length && plan && plan.type !== "rest" && d >= now;
    const mark = acts.length ? `<i class="cal-dot" style="--sport: var(${sportColorAct(acts[0].type)})"></i>`
      : planned ? `<i class="cal-dot planned" style="--sport: var(${sportColorPlan(plan.type)})"></i>` : `<i class="cal-dot none"></i>`;
    const cls = ["cal-d", d.getMonth() !== first.getMonth() ? "out" : "", k === key(now) ? "is-today" : "", k === key(view) ? "is-view" : ""].filter(Boolean).join(" ");
    const what = acts.length ? acts.map((a) => actTypeName(a.type)).join(", ") : planned ? `planned: ${plan.title || planTypeName(plan.type)}` : "";
    cells.push(`<button type="button" class="${cls}" data-day="${k}" ${d > max ? "disabled" : ""} tabindex="${k === focusKey ? 0 : -1}"
      aria-label="${esc(fDate(d, { weekday: "long", day: "numeric", month: "long", year: "numeric" }) + (what ? ` – ${what}` : ""))}"${k === key(view) ? ' aria-current="date"' : ""}><span>${d.getDate()}</span>${mark}</button>`);
  }
  const nextOk = new Date(first.getFullYear(), first.getMonth() + 1, 1) <= max;
  cal.innerHTML = `<div class="cal-head">
      <button type="button" class="dn-arrow" data-m="-1" aria-label="Previous month"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg></button>
      <b>${esc(fDate(first, { month: "long", year: "numeric" }))}</b>
      <button type="button" class="dn-arrow" data-m="1" aria-label="Next month" ${nextOk ? "" : "disabled"}><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg></button>
    </div>
    <div class="cal-grid">${heads}${cells.join("")}</div>
    <div class="cal-foot">
      <span class="cal-legend"><span><i class="cal-dot" style="--sport: var(--c-run)"></i>activity</span><span><i class="cal-dot planned" style="--sport: var(--c-run)"></i>planned</span></span>
      <span class="cal-quick"><button type="button" class="cal-btn" data-quick="0">Today</button><button type="button" class="cal-btn" data-quick="1">Tomorrow</button></span>
    </div>`;
}
function calMoveFocus(d) {
  const max = maxDay();
  if (d > max) d = max;
  calFocus = d;
  if (d.getMonth() !== calMonth.getMonth() || d.getFullYear() !== calMonth.getFullYear()) calMonth = new Date(d.getFullYear(), d.getMonth(), 1);
  renderCal();
  const b = $("cal").querySelector(`.cal-d[data-day="${key(d)}"]`);
  if (b) b.focus();
}
function initDayNav() {
  const cal = $("cal"), btn = $("day-btn");
  btn.addEventListener("click", () => calOpen());
  $("day-prev").addEventListener("click", () => setViewDay(addDays(viewDate(), -1)));
  $("day-next").addEventListener("click", () => setViewDay(addDays(viewDate(), 1)));
  $("view-banner").addEventListener("click", (e) => { if (e.target.closest("[data-today]")) setViewDay(today()); });
  cal.addEventListener("click", (e) => {
    const m = e.target.closest("[data-m]"), q = e.target.closest("[data-quick]"), d = e.target.closest(".cal-d");
    if (m && !m.disabled) {
      calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + +m.dataset.m, 1);
      calFocus = null;
      renderCal();
      const again = cal.querySelector(`[data-m="${m.dataset.m}"]`);
      if (again && !again.disabled) again.focus(); else { const f = cal.querySelector(".cal-d[tabindex='0']"); if (f) f.focus(); }
    } else if (q) { calOpen(false); setViewDay(addDays(today(), +q.dataset.quick)); btn.focus(); }
    else if (d && !d.disabled) { calOpen(false); setViewDay(parseDate(d.dataset.day)); btn.focus(); }
  });
  cal.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); calOpen(false); btn.focus(); return; }
    const d = e.target.closest(".cal-d");
    if (!d) return;
    const cur = parseDate(d.dataset.day);
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (step) { e.preventDefault(); calMoveFocus(addDays(cur, step)); }
    else if (e.key === "PageUp" || e.key === "PageDown") {
      e.preventDefault();
      calMoveFocus(new Date(cur.getFullYear(), cur.getMonth() + (e.key === "PageUp" ? -1 : 1), Math.min(cur.getDate(), 28)));
    } else if (e.key === "Home" || e.key === "End") { e.preventDefault(); calMoveFocus(e.key === "Home" ? mondayOf(cur) : addDays(mondayOf(cur), 6)); }
  });
  document.addEventListener("mousedown", (e) => { if (!cal.hidden && !$("daynav").contains(e.target)) calOpen(false); });
  document.addEventListener("focusin", (e) => { if (!cal.hidden && !$("daynav").contains(e.target)) calOpen(false); });
}

/* ------------------------------------------------------------ Header: season line (block · week · next race) */
function renderSeasonLine(D) {
  const el = $("season-row");
  if (!el) return;
  const h = D.today, sz = (D.plan && D.plan.season) || {};
  const parts = [];
  const block = (Array.isArray(sz.blocks) ? sz.blocks : []).map((b) => ({ ...b, _v: parseDate(b.from), _b: parseDate(b.to) }))
    .find((b) => b._v && b._b && h >= b._v && h <= b._b);
  if (block) {
    const n = Math.max(1, Math.round((daysBetween(block._v, block._b) + 1) / 7));
    const i = Math.min(n, Math.floor(daysBetween(block._v, h) / 7) + 1);
    parts.push(`<span title="Training block ${esc(block.name)}: ${esc(fTM(block._v))}–${esc(fTM(block._b))}"><b>${esc(block.name)}</b> · Week ${i}/${n}</span>`);
  }
  el.innerHTML = parts.join("");
}

/* ------------------------------------------------------------ Compliance (TrainingPeaks logic, by duration) */
function compliance(day, d, acts, h) {
  const min = sum(acts.filter(counts), (a) => a.duration_min);
  const future = d > h, isToday = key(d) === key(h);
  if (!day || day.type === "rest") {
    if (min > 0) return { k: "extra", t: day ? "Activity on a rest day" : "unplanned" };
    return { k: "rest", t: day ? "Rest day" : "no plan" };
  }
  if (min <= 0) return future || isToday ? { k: "open", t: "planned" } : { k: "missed", t: "missed" };
  if (!isNum(day.duration_min) || day.duration_min <= 0) return { k: "green", t: "done" };
  const p = (min / day.duration_min) * 100;
  const k = p >= 80 && p <= 120 ? "green" : p >= 50 && p <= 150 ? "yellow" : "orange";
  return { k, t: `${Math.round(p)} % of the planned duration`, p };
}
const STATUS_TEXT = { green: "on plan", yellow: "deviation", orange: "major deviation", missed: "missed", open: "planned", rest: "rest", extra: "unplanned" };
function statusDot(c, withText) {
  return `<span class="cp cp-${c.k}" title="${esc(c.t)}"><i aria-hidden="true"></i>${withText ? esc(STATUS_TEXT[c.k] || c.t) : `<span class="sr">${esc(c.t)}</span>`}</span>`;
}
function sportVar(sp) { return { run: "--c-run", ski_tour: "--c-ski_tour", bike: "--c-bike", strength: "--c-strength", other: "--c-other" }[sp] || "--c-rest"; }
const sportColorPlan = (type) => sportVar(sportOfPlan(type));
const sportColorAct = (type) => sportVar(sportOfAct(type));

/* ------------------------------------------------------------ Today: plan + completed session */
/* ------------------------------------------------------------ Plan text as structured sessions
   day.sessions (written by the coach): [{title, type, duration_min, steps: [..], exercises: [{name, dose, note}], notes}]
   Without it the free text in day.details is split up: sentences become steps, "Then strength 30 min: a 2 × 15, b, …"
   becomes its own session with an exercise list. Exercises can be ticked off (kept per browser). */
const ABBR = /\b(approx|e\.g|i\.e|ca|vs|incl|etc|min|max|no|resp)\.$/i;
function sentences(text) {
  const parts = String(text || "").trim().split(/(?<=[.!?])\s+(?=[A-Z0-9(„"])/);
  const out = [];
  for (const p of parts) { if (out.length && ABBR.test(out[out.length - 1])) out[out.length - 1] += " " + p; else out.push(p); }
  return out.map((t) => t.trim().replace(/\.$/, "")).filter(Boolean);
}
function exercise(item) {
  const t = item.trim().replace(/\.$/, "");
  const m = t.match(/^(.*?)\s+((?:\d+\s*[×x]\s*)?\d+(?:[–-]\d+)?\s*(?:s|sec|min|m)?(?:\s+(?:per|each)\s+\w+)?(?:\s*\(.*\))?)$/i);
  const [name, dose] = m && /\d/.test(m[2]) && m[1] ? [m[1], m[2]] : [t, ""];
  return { name: cap(name.trim()), dose: dose.replace(/\s*x\s*/i, " × ").trim() };
}
function autoSessions(day) {
  const text = String(day.details || "").trim();
  if (!text) return [];
  const m = text.match(/(?:^|[.;]\s+)(?:then|afterwards|after that|plus|followed by)\s+(strength|mobility|core|stretching|stability)(?:\s+training)?\s*(\d+\s*min)?\s*:\s*/i);
  if (!m) return [{ steps: sentences(text) }];
  const before = text.slice(0, m.index + (m[0].match(/^[.;]/) ? 1 : 0));
  let rest = text.slice(m.index + m[0].length);
  const end = rest.search(/\.\s+(?=[A-Z])|\.$/);
  const list = end >= 0 ? rest.slice(0, end) : rest;
  const after = end >= 0 ? rest.slice(end + 1) : "";
  const kind = m[1].toLowerCase();
  return [
    { title: planTypeName(day.type), type: day.type, steps: sentences(before), notes: sentences(after) },
    { title: cap(kind), type: kind === "strength" ? "strength" : "other", duration_min: m[2] ? parseInt(m[2], 10) : null,
      exercises: list.split(/,\s*(?![^()]*\))|;\s*/).filter((x) => x.trim()).map(exercise) },
  ];
}
function sessionsOf(day) {
  const list = (v) => (Array.isArray(v) ? v : v ? [v] : []).map(String).filter(Boolean);
  if (Array.isArray(day.sessions) && day.sessions.length) {
    return day.sessions.map((x) => ({ ...x, steps: list(x.steps), notes: list(x.notes),
      exercises: (Array.isArray(x.exercises) ? x.exercises : []).map((e) => (typeof e === "string" ? exercise(e) : { name: String(e.name || ""), dose: String(e.dose || e.sets || ""), note: e.note ? String(e.note) : "" })) }));
  }
  return autoSessions(day);
}
const exDone = (() => { try { return JSON.parse(localStorage.getItem("exDone") || "{}"); } catch { return {}; } })();
function saveExDone() {
  const cut = key(addDays(today(), -14)); // keep two weeks
  for (const k of Object.keys(exDone)) if (k.slice(0, 10) < cut) delete exDone[k];
  try { localStorage.setItem("exDone", JSON.stringify(exDone)); } catch { /* ignore */ }
}
function sessionsHtml(day) {
  const parts = sessionsOf(day);
  if (!parts.length) return "";
  const many = parts.length > 1;
  if (!many && !parts[0].exercises.length && parts[0].steps.length <= 1 && !parts[0].notes.length)
    return `<p class="plan-text">${esc(parts[0].steps[0] || day.details || "")}</p>`;
  return `<div class="sessions${many ? " many" : ""}">${parts.map((p, si) => {
    const n = p.exercises.length, k = (ei) => `${day.date}|${si}|${ei}`;
    const done = p.exercises.filter((_, ei) => exDone[k(ei)]).length;
    const sport = p.type ? sportColorPlan(p.type) : sportColorPlan(day.type);
    return `<section class="sess" style="--sport: var(${sport})">
      ${many || p.title ? `<div class="sess-head">${many ? `<span class="sess-n">${si + 1}</span>` : ""}<b>${esc(p.title || planTypeName(day.type))}</b>
        ${isNum(p.duration_min) ? `<span class="sess-dur">${esc(fHours(p.duration_min))}</span>` : ""}
        ${n ? `<span class="sess-count" data-count="${esc(day.date)}|${si}">${done}/${n}</span>` : ""}</div>` : ""}
      ${p.steps.length ? (p.steps.length > 1 ? `<ol class="sess-steps">${p.steps.map((t) => `<li>${esc(t)}</li>`).join("")}</ol>` : `<p class="sess-text">${esc(p.steps[0])}</p>`) : ""}
      ${n ? `<ul class="ex-list">${p.exercises.map((e, ei) => `<li><button type="button" class="ex${exDone[k(ei)] ? " done" : ""}" data-ex="${esc(k(ei))}" aria-pressed="${exDone[k(ei)] ? "true" : "false"}">
          <span class="ex-check" aria-hidden="true"></span><span class="ex-name">${esc(e.name)}${e.note ? `<small>${esc(e.note)}</small>` : ""}</span>${e.dose ? `<span class="ex-dose">${esc(e.dose)}</span>` : ""}</button></li>`).join("")}</ul>` : ""}
      ${p.notes.length ? `<ul class="sess-notes">${p.notes.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>` : ""}
    </section>`;
  }).join("")}</div>`;
}
function initExercises() {
  document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("button.ex");
    if (!b) return;
    const k = b.dataset.ex, on = !exDone[k];
    if (on) exDone[k] = 1; else delete exDone[k];
    saveExDone();
    document.querySelectorAll(`button.ex[data-ex="${CSS.escape(k)}"]`).forEach((x) => { x.classList.toggle("done", on); x.setAttribute("aria-pressed", String(on)); });
    const [d, si] = k.split("|");
    const all = document.querySelectorAll(`button.ex[data-ex^="${CSS.escape(`${d}|${si}|`)}"]`);
    const seen = new Set(), doneN = [...all].filter((x) => { if (seen.has(x.dataset.ex)) return false; seen.add(x.dataset.ex); return x.classList.contains("done"); }).length;
    document.querySelectorAll(`[data-count="${CSS.escape(`${d}|${si}`)}"]`).forEach((c) => { c.textContent = `${doneN}/${seen.size}`; });
  });
}

function planBlock(day, D, done) {
  const chips = [];
  if (day.type !== "rest") {
    if (isNum(day.duration_min)) chips.push(fHours(day.duration_min));
    const hr = targetHr(day.target_hr);
    if (hr) chips.push(`HR ${hr}`);
    if (day.intensity) chips.push(day.intensity);
  }
  if (day.rpe) chips.push({ t: `RPE ${day.rpe}`, k: "rpe", title: "Target RPE: perceived exertion 1–10 (Borg CR10) – 1–2 very easy, 3–4 easy, 5–6 moderate, 7–8 hard, 9–10 maximal" });
  const hasTargets = day.targets && typeof day.targets === "object" && Object.keys(day.targets).length;
  // before training: structure visible, targets collapsible; afterwards everything collapsible
  const details = sessionsHtml(day);
  const more = `${hasTargets ? `<div class="targets">${targetsHtml(day.targets)}</div>` : ""}${day.alternative ? `<p class="alternative"><b>Alternative:</b> ${esc(day.alternative)}</p>` : ""}`;
  return `<div class="plan-block" style="--sport: var(${sportColorPlan(day.type)})">
    <div class="overline"><span class="sport-badge">${esc(planTypeName(day.type))}</span><span class="muted">planned</span></div>
    <div class="plan-title">${esc(day.title || planTypeName(day.type))}</div>
    ${chips.length ? `<div class="chips">${chips.map((c) => (typeof c === "string" ? `<span>${esc(c)}</span>` : `<span class="chip-${esc(c.k)}" title="${esc(c.title)}">${esc(c.t)}</span>`)).join("")}</div>` : ""}
    ${done ? (details || more ? `<details class="more"><summary>Plan details</summary>${details}${more}</details>` : "")
      : `${details}${more ? `<details class="more"><summary>Targets${day.alternative ? " & alternative" : ""}</summary>${more}</details>` : ""}`}
  </div>`;
}

function figure(label, value, title) {
  return `<div class="figure"${title ? ` title="${esc(title)}"` : ""}><span class="w">${value}</span><span class="l">${esc(label)}</span></div>`;
}

function actBlock(a, day, D) {
  const run = isRun(a.type);
  const z = [figure("Duration", esc(a.duration || fHours(a.duration_min)))];
  const virtual = /virtual_ride|indoor_cycling/i.test(a.type || "");  // Zwift / trainer: km and climbing are simulated
  if (!virtual && isNum(a.distance_km) && a.distance_km > 0) z.push(figure("km", nf(a.distance_km, 2)));
  if (!virtual && isNum(a.elevation_gain) && a.elevation_gain > 0) {
    const vam = isOnFoot(a.type) && a.elevation_gain >= 200 && isNum(a.duration_min) && a.duration_min > 0 ? `${nf(a.elevation_gain / (a.duration_min / 60))} m of climbing per hour of total time (not VAM)` : "";
    z.push(figure("m gain", nf(a.elevation_gain), vam));
  }
  if (run && a.pace_min_km) z.push(figure("Pace", `${esc(a.pace_min_km)}<small>/km</small>`));
  else if (!run && !virtual && isNum(a.kmh)) z.push(figure("km/h", nf(a.kmh, 1)));
  if (isNum(a.hr_avg)) {
    z.push(figure("Avg / max HR", `${nf(a.hr_avg)}<small> / ${nf(a.hr_max)}</small>`, actCatInfo(a, D.zones).reason || ""));
  }
  if (isNum(a.training_load)) z.push(figure("Load", nf(a.training_load), isNum(a.te_aerobic) ? `Training effect aerobic ${nf(a.te_aerobic, 1)} / anaerobic ${nf(a.te_anaerobic, 1)}` : ""));
  const ratable = (run || isBike(a.type)) && /^\d+$/.test(String(a.activity_id || ""));
  let bottom = "";
  if (ratable) bottom = `<div class="evaluation" data-act="${esc(a.activity_id)}">${evaluationContent(String(a.activity_id), D)}</div>`;
  else if (day && day.type !== "rest" && (!TYPE_MATCHES[day.type] || TYPE_MATCHES[day.type](a.type || ""))) {
    const c = targetHrCheck(day.target_hr, a.hr_avg);
    if (c) bottom = `<p class="finding-short st-${c.ok ? "good" : "warn"}">${esc(c.text)}</p>`;
  }
  return `<div class="act-block" style="--sport: var(${sportColorAct(a.type)})">
    <div class="overline"><span class="sport-badge">${esc(actTypeName(a.type))}</span><span class="act-name">${esc(a.name || "")}</span><span class="muted">${esc(String(a.date).slice(11, 16))}</span></div>
    <div class="figures">${z.join("")}</div>
    ${zoneStrip(a, D, { large: true })}
    ${bottom}
  </div>`;
}

function renderToday(D) {
  const h = D.today, rel = dayRel(h), future = h > D.realToday;
  $("today-label").textContent = rel ? `Plan ${rel}` : "Plan";
  $("today-date").textContent = fLong(h);
  const day = D.planMap.get(key(h));
  const acts = D.actsPerDay.get(key(h)) || [];
  let html = "";
  const cp = compliance(day, h, acts, h);
  $("today-status").innerHTML = acts.length && day && day.type !== "rest" ? statusDot(cp, true) : "";
  if (!D.plan) {
    html += `<p class="empty">No training plan available${D.planError ? ` – ${esc(D.planError)}` : ""}.</p>`;
  } else if (day) {
    if (D.isToday && D.readiness.level === "red" && /quality|race/.test(day.type || "") && !acts.length) {
      html += `<div class="banner st-red"><b>Recovery red:</b> run today's quality session easy (rule from the plan).</div>`;
    }
    html += planBlock(day, D, false).replace('<details class="more">', '<details class="more" open>');
  } else {
    const w = D.plan.week || {};
    const start = parseDate(w.start), end = parseDate(w.end);
    const next = D.planDays.filter((t) => parseDate(t.date) > h).sort((a, b) => a.date.localeCompare(b.date))[0];
    const past = h < D.realToday;
    let text = `Nothing planned for ${D.isToday ? "today" : rel || "this day"}`;
    if (past && start && h < start) text = "No plan entry for this day – the training plan file only holds the current plan";
    else if (start && h < start) text += ` – the plan starts on ${fDate(start, { weekday: "long", day: "numeric", month: "long" })}`;
    else if (end && h > end) text += " – a new plan from the coach is pending";
    html += `<p class="muted">${esc(text)}.</p>`;
    if (next && !past) html += `<p class="small muted next">Next session ${esc(fShort(parseDate(next.date)))}:</p>` + planBlock(next, D, false);
  }
  $("today-content").innerHTML = html;
  $("today-actual").innerHTML = acts.length ? `<div class="completed">${acts.map((a) => actBlock(a, day, D)).join("")}</div>`
    : `<div class="actual-empty"><span class="actual-empty-icon" aria-hidden="true">◷</span><p>${future ? "This day is still ahead." : day && day.type === "rest" ? "Rest day – no activity recorded." : D.isToday ? "No activity recorded yet." : "No activity recorded."}</p>
       ${D.isToday ? `<p class="muted small">${SNAP_URL ? "Sessions appear here after the next sync on your PC." : "After training, click “Sync” – the analysis appears here automatically."}${D.actError ? ` (${esc(D.actError)})` : ""}</p>`
        : future ? `<p class="muted small">Completed sessions appear here after the sync on that day.</p>` : D.actError ? `<p class="muted small">${esc(D.actError)}</p>` : ""}</div>`;
  loadEvaluations(D);
}

function targetHrCheck(target, hr) { // -> {ok, text} or null
  if (!isNum(hr) || target === null || target === undefined) return null;
  const s = String(target);
  let m = s.match(/(?:under|below|<|max\.?)\s*(\d{2,3})/i);
  if (m) {
    const g = +m[1];
    return hr < g ? { ok: true, text: `Avg HR ${hr} on target (under ${g})` } : { ok: false, text: `Avg HR ${hr} above target (under ${g})` };
  }
  m = s.match(/(\d{2,3})\s*[–\-—]\s*(\d{2,3})/);
  if (m) {
    const lo = +m[1], hi = +m[2];
    if (hr < lo) return { ok: true, text: `Avg HR ${hr} below the target range ${lo}–${hi}` };
    if (hr > hi) return { ok: false, text: `Avg HR ${hr} above the target range ${lo}–${hi}` };
    return { ok: true, text: `Avg HR ${hr} in the target range ${lo}–${hi}` };
  }
  return null;
}

/* ------------------------------------------------------------ Session analysis (FIT file, /api/session) */
const evaluations = new Map();     // activity_id -> last response
const evaluationFetched = new Set(); // already requested since the last load
const pad2 = (n) => String(n).padStart(2, "0");
function fPace(s) {
  if (!isNum(s) || s <= 0) return "–";
  const x = Math.round(s);
  return `${Math.floor(x / 60)}:${pad2(x % 60)}`;
}
function fDurationS(s) {
  if (!isNum(s)) return "–";
  const x = Math.round(s), h = Math.floor(x / 3600), m = Math.floor((x % 3600) / 60), r = x % 60;
  return h ? `${h}:${pad2(m)}:${pad2(r)}` : `${m}:${pad2(r)}`;
}
const fPct = (v, d = 0) => (isNum(v) ? `${v > 0 ? "+" : v < 0 ? "−" : "±"}${nf(Math.abs(v), d)} %` : "–");
const fVam = (v) => (!isNum(v) ? "–" : v < 0 ? `<span class="muted">↓ ${nf(-v)}</span>` : nf(v));

function evaluationContent(id, D) {
  return evaluations.has(id) ? evaluationHtml(evaluations.get(id), D) : `<p class="loading-text">Analysing session …</p>`;
}
function loadEvaluations(D) {
  for (const el of document.querySelectorAll(".evaluation[data-act]")) {
    const id = el.dataset.act;
    if (evaluationFetched.has(id)) continue;
    evaluationFetched.add(id);
    fetchJson(`/api/session?id=${encodeURIComponent(id)}`).then((r) => {
      evaluations.set(id, r);
      if (!r.ok) evaluationFetched.delete(id); // retry later (e.g. after the sync)
      for (const target of document.querySelectorAll(`.evaluation[data-act="${CSS.escape(id)}"]`)) {
        try { target.innerHTML = evaluationHtml(r, lastD || D); } catch (e) {
          console.error("evaluation", e);
          target.innerHTML = `<p class="empty">Analysis cannot be displayed (${esc(e.message)})</p>`;
        }
      }
    });
  }
}

function repBars(r, D) {
  const ints = (r.sections || []).filter((a) => a.phase === "int");
  const z = r.intervals || {};
  if (ints.length < 2) return "";
  const uphill = !!z.uphill;
  const value = (a) => (uphill ? a.vam : isNum(a.gap_s) && a.gap_s > 0 ? 1000 / a.gap_s : null);
  const day = D.planMap.get(String(r.start || "").slice(0, 10));
  const targets = day && day.targets && typeof day.targets === "object" ? day.targets : null;
  let band = null;
  if (uphill && targets && targets.vam) {
    const m = String(targets.vam).match(/(\d[\d.,]*)\s*[–\-—]\s*(\d[\d.,]*)/);
    if (m) band = [+m[1].replace(/[.,]/g, ""), +m[2].replace(/[.,]/g, "")];
  }
  const values = ints.map(value).filter(isNum);
  if (!values.length) return "";
  const lo = Math.min(...values, band ? band[0] : Infinity) * 0.82;
  const hi = Math.max(...values, band ? band[1] : -Infinity) * 1.04;
  const pos = (v) => Math.max(0, Math.min(100, ((v - lo) / (hi - lo || 1)) * 100));
  const threshold = (D.athlete && D.athlete.lactate_threshold_hr) || 180;
  const withTarget = ints.find((a) => Array.isArray(a.target_hr) && isNum(a.target_hr[0]));
  const target = withTarget ? withTarget.target_hr : null;
  const rows = ints.map((a, i) => {
    const v = value(a), hr = isNum(a.hr_last60) ? a.hr_last60 : a.hr_avg, above = isNum(hr) && hr > threshold;
    return `<div class="repeat" data-tip-head="Rep ${i + 1} · ${fDurationS(a.time_s)}" title="Distance\t${nf(a.dist_m)} m · ${nf(a.up_m)} m gain · ${nf(a.grade_pct, 1)} %\nPace / GAP\t${fPace(a.pace_s)} / ${fPace(a.gap_s)}\nVAM\t${nf(a.vam)} m/h\nHR avg / last min / end\t${nf(a.hr_avg)} / ${nf(a.hr_last60)} / ${nf(a.hr_end)}">
      <span class="repeat-n">${i + 1}</span>
      <span class="repeat-track">${band ? `<i class="band" style="left:${pos(band[0])}%;width:${pos(band[1]) - pos(band[0])}%"></i>` : ""}<b style="width:${isNum(v) ? pos(v) : 0}%"></b></span>
      <span class="repeat-value">${uphill ? nf(a.vam) : fPace(a.gap_s)}</span>
      <span class="repeat-gap">${uphill ? fPace(a.gap_s) : fPace(a.pace_s)}</span>
      <span class="repeat-hr ${above ? "above" : ""}">${nf(hr)}</span>
    </div>`;
  }).join("");
  return `<div class="repeat-list" role="table" aria-label="Repetitions">
    <div class="repeat repeat-head"><span></span><span>${uphill ? "VAM per rep" : "GAP per rep"}${band ? ` <span class="band-leg"></span> Plan ${nf(band[0])}–${nf(band[1])}` : ""}</span>
      <span>${uphill ? "m/h" : "GAP"}</span><span>${uphill ? "GAP" : "Pace"}</span><span title="Avg HR of the last minute; orange = above threshold ${threshold}${target ? ` · target avg ${target[0]}–${target[1]}` : ""}">HR 1′</span></div>
    ${rows}</div>`;
}

function sectionTable(r, D) {
  const iv = !!r.interval;
  const zone = (hr) => { const i = zoneIndex(hr, D.zones); return i >= 0 ? esc(D.zones[i][0]) : "–"; };
  const rows = (r.sections || []).map((a) => `<tr class="ph-${esc(a.phase)}">
      <td class="l">${esc(a.label)}</td><td>${fDurationS(a.time_s)}</td><td>${isNum(a.dist_m) ? nf(a.dist_m / 1000, 2) : "–"}</td>
      <td>${nf(a.up_m)} / ${nf(a.down_m)}</td><td>${isNum(a.grade_pct) ? `${nf(a.grade_pct, 1)} %` : "–"}</td>
      <td>${fPace(a.pace_s)}</td><td class="gap">${fPace(a.gap_s)}</td><td>${fVam(a.vam)}</td>
      <td>${nf(a.hr_avg)} <span class="muted">/ ${nf(a.hr_max)}</span></td>
      <td>${iv ? `${nf(a.hr_last60)} <span class="muted">/ ${nf(a.hr_end)}</span>` : nf(a.hr_end)}</td><td>${zone(a.hr_avg)}</td></tr>`).join("");
  return `<div class="table-wrap"><table class="table mini"><thead><tr><th class="l">Segment</th><th>Time</th><th>km</th><th title="Elevation gain / loss (m)">Elev ↑/↓</th><th>Grade</th><th>Pace</th>
    <th title="Grade-adjusted pace (Minetti)">GAP</th><th title="Vertical metres per hour (↓ = downhill)">VAM</th><th>Avg / max HR</th>
    ${iv ? `<th title="Avg HR of the last minute / last 10 s">HR 1′ / end</th>` : `<th title="Avg HR of the last 10 s">HR end</th>`}<th>Zone</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function evaluationHtml(r, D) {
  if (!r || !r.ok) return `<p class="loading-text">Analysis not available${r && r.error ? ` – ${esc(r.error)}` : ""}.</p>`;
  if (r.kind === "ride") return rideHtml(r, D);
  const pr = r.checks || r.hints || [];
  const nWarn = pr.filter((p) => p.st === "warn").length;
  const st = !r.rated ? "neutral" : nWarn === 0 ? "good" : nWarn <= 2 ? "warn" : "strong";
  const icon = { good: "✓", warn: "!", strong: "!", neutral: "i" }[st];
  const g = r.total || {}, z = r.intervals, rec = r.recovery, iv = !!r.interval;

  // secondary metrics in one quiet line
  const secondary = [`GAP overall <b>${fPace(g.gap_s)}</b>`];
  if (iv && z) {
    const cv = z.uphill ? z.vam_cv_pct : z.gap_cv_pct;
    if (isNum(cv)) secondary.push(`Consistency <b>±${nf(cv, 1)} %</b>`);
    if (isNum(z.hr_drift)) secondary.push(`HR drift <b>${z.hr_drift >= 0 ? "+" : "−"}${Math.abs(z.hr_drift)}</b>`);
    if (rec) secondary.push(`Recovery avg <b>${fDurationS(rec.time_s)}</b>${isNum(rec.hr_end_min) ? ` <span class="muted">(HR at end ${nf(rec.hr_end_min)}–${nf(rec.hr_end_max)})</span>` : ""}`);
  } else {
    if (isNum(g.up_m)) secondary.push(`<b>${nf(g.up_m)}</b> m ↑ / <b>${nf(g.down_m)}</b> m ↓`);
    if (isNum(g.share_above_easy)) secondary.push(`HR ≥ 150: <b>${nf(g.share_above_easy)} %</b> of the time`);
  }

  const expand = [];
  if (pr.length) {
    expand.push(`<details class="more"><summary>Checks${r.rated ? ` · ${r.met} of ${r.rated} met` : ""}</summary>
      <ul class="checks">${pr.map((p) => `<li class="p-${esc(p.st)}"><i aria-hidden="true">${p.st === "ok" ? "✓" : p.st === "warn" ? "!" : "·"}</i>${esc(p.t)}</li>`).join("")}</ul></details>`);
  }
  expand.push(`<details class="more"><summary>${iv ? "All segments" : "Laps"} (${(r.sections || []).length})</summary>${sectionTable(r, D)}
    <p class="footnote">GAP = grade-adjusted pace after ${esc(r.gap_method || "Minetti")}: how fast the segment would be on the flat at the same energy cost. Downhill it shows slower than the actual pace.</p></details>`);
  const v = r.comparison;
  if (v && z) {
    const rows = [];
    const d = (prev, newVal, fmt, higherIsBetter) => {
      if (!isNum(prev) || !isNum(newVal)) return "";
      const diff = newVal - prev;
      return `<td>${fmt(prev)}</td><td><b>${fmt(newVal)}</b></td><td class="${diff === 0 ? "" : (diff > 0) === higherIsBetter ? "better" : "worse"}">${diff === 0 ? "±0" : (diff > 0 ? "+" : "−") + fmt(Math.abs(diff))}</td>`;
    };
    if (z.uphill) rows.push(`<tr><th class="l">VAM avg</th>${d(v.vam, z.vam && z.vam.mean, (x) => nf(x), true)}</tr>`);
    rows.push(`<tr><th class="l">GAP avg</th>${d(v.gap_s, z.gap_s && z.gap_s.mean, fPace, false)}</tr>`);
    rows.push(`<tr><th class="l">Avg HR</th>${d(v.hr_avg, z.hr_avg && z.hr_avg.mean, (x) => nf(x), false)}</tr>`);
    rows.push(`<tr><th class="l">HR end</th>${d(v.hr_end, z.hr_end && z.hr_end.mean, (x) => nf(x), false)}</tr>`);
    const differs = isNum(v.time_s) && isNum(z.time_s) && Math.abs(v.time_s - z.time_s) > 20;
    expand.push(`<details class="more"><summary>Comparison with ${esc(fShort(parseDate(v.date)))} · ${nf(v.n)} × ${fDurationS(v.time_s)}</summary>
      <table class="table mini comparison"><thead><tr><th></th><th>${esc(fTM(parseDate(v.date)))}</th><th>today</th><th>Δ</th></tr></thead><tbody>${rows.join("")}</tbody></table>
      ${differs ? `<p class="footnote">Different rep length (${fDurationS(v.time_s)} instead of ${fDurationS(z.time_s)}) – shorter reps usually allow a little more output.</p>` : ""}</details>`);
  }
  return `<div class="finding st-${st}"><span class="finding-icon" aria-hidden="true">${icon}</span><p>${esc(r.finding || "")}</p></div>
    ${iv ? repBars(r, D) : ""}
    <p class="secondary">${secondary.join('<span class="sep">·</span>')}</p>
    <div class="expand">${expand.join("")}</div>`;
}

/* ------------------------------------------------------------ Ride analysis (dashboard/ride.py + session.ride_evaluation) */
function rideHtml(r, D) {
  const pr = r.checks || [];
  const nWarn = pr.filter((p) => p.st === "warn").length;
  const st = !r.rated ? "neutral" : nWarn === 0 ? "good" : nWarn <= 2 ? "warn" : "strong";
  const icon = { good: "✓", warn: "!", strong: "!", neutral: "i" }[st];
  const g = r.total || {}, z = r.intervals, iv = !!r.interval, ftp = (r.ftp || {}).w;
  const tiles = [];
  if (r.has_power) {
    tiles.push(figure("Avg power", `${nf(g.power_avg)}<small> W</small>`));
    if (isNum(g.power_np)) tiles.push(figure("NP", `${nf(g.power_np)}<small> W</small>`, "Normalised power: what the ride cost physiologically – weights hard efforts more than the plain average"));
    if (isNum(r.if)) tiles.push(figure("IF", nf(r.if, 2), `Intensity factor = NP / FTP (${nf(ftp)} W). ~0.65 easy · 0.75 endurance · 0.85–0.95 tempo/sweet spot · 1.0 one hour all-out`));
    if (isNum(r.tss)) tiles.push(figure("TSS", nf(r.tss), "Training stress score: duration × intensity² – 100 = one hour at FTP"));
    if (isNum(r.w_per_kg)) tiles.push(figure("W/kg", nf(r.w_per_kg, 2), `Avg power per kg (${nf(r.weight_kg, 1)} kg from Garmin)`));
    if (isNum(g.cadence)) tiles.push(figure("Cadence", `${nf(g.cadence)}<small> rpm</small>`));
  }

  let zones = "";
  const pz = r.power_zones || [];
  const tot = sum(pz, (x) => x.s);
  if (tot > 0) {
    const parts = pz.map((x, i) => ({ ...x, i })).filter((x) => x.s >= 30);
    const tip = pz.map((x) => `${x.z} ${x.name} · ${x.lo}${x.hi ? `–${x.hi}` : "+"} W\t${fHours(x.s / 60)} · ${nf((x.s / tot) * 100)} %`).join("\n");
    zones = `<div class="zs large pz" data-tip-head="Time in power zones (FTP ${nf(ftp)} W)" title="${esc(tip)}" role="img" aria-label="Time in power zones">
      <span class="zs-track">${parts.map((x) => `<i class="pz-${x.i + 1}" style="flex-grow:${x.s}"></i>`).join("")}</span>
      <span class="zs-text"><span class="zs-lab">Power</span>${parts.map((x) => `<span><b class="zs-p pz-${x.i + 1}"></b>${esc(x.z)} ${fHours(x.s / 60)}</span>`).join("")}</span></div>`;
  }

  let reps = "";
  const ints = (r.sections || []).filter((a) => a.phase === "int");
  if (iv && ints.length >= 2 && ints.some((a) => isNum(a.power_avg))) {
    const target = (ints.find((a) => Array.isArray(a.target_w)) || {}).target_w || null;
    const vals = ints.map((a) => a.power_avg).filter(isNum);
    const lo = 0, hi = Math.max(...vals, target ? target[1] : -Infinity) * 1.04;
    const pos = (v) => Math.max(0, Math.min(100, ((v - lo) / (hi - lo || 1)) * 100));
    reps = `<div class="repeat-list" role="table" aria-label="Power per rep">
      <div class="repeat repeat-head"><span></span><span>Power per rep${target ? ` <span class="band-leg"></span> Plan ${nf(target[0])}–${nf(target[1])} W` : ""}</span><span>W</span><span>% FTP</span><span>HR</span></div>
      ${ints.map((a, i) => `<div class="repeat" data-tip-head="Rep ${i + 1} · ${fDurationS(a.time_s)}" title="Power avg / NP\t${nf(a.power_avg)} / ${nf(a.power_np)} W\nHR avg / end\t${nf(a.hr_avg)} / ${nf(a.hr_end)}\nCadence\t${nf(a.cadence)} rpm">
        <span class="repeat-n">${i + 1}</span>
        <span class="repeat-track">${target ? `<i class="band" style="left:${pos(target[0])}%;width:${pos(target[1]) - pos(target[0])}%"></i>` : ""}<b style="width:${isNum(a.power_avg) ? pos(a.power_avg) : 0}%"></b></span>
        <span class="repeat-value">${nf(a.power_avg)}</span><span class="repeat-gap">${isNum(a.pct_ftp) ? `${a.pct_ftp} %` : "–"}</span><span class="repeat-hr">${nf(a.hr_avg)}</span></div>`).join("")}
    </div>`;
  }

  const secondary = [];
  if (isNum(r.kj)) secondary.push(`<b>${nf(r.kj)}</b> kJ`);
  if (isNum(g.power_np) && isNum(g.power_avg) && g.power_avg > 0) secondary.push(`VI <b>${nf(g.power_np / g.power_avg, 2)}</b>`);
  if (isNum(r.decoupling_pct)) secondary.push(`Decoupling <b>${nf(r.decoupling_pct, 1)} %</b>`);
  if (iv && z && isNum(z.fade_pct)) secondary.push(`2nd half <b>${z.fade_pct > 0 ? "+" : ""}${nf(z.fade_pct, 1)} %</b>`);
  if (ftp && r.has_power) secondary.push(`FTP <b>${nf(ftp)} W</b> <span class="muted">(${r.ftp.source === "plan" ? "plan" : `estimate: 95 % of the best 20 min since ${esc(fTM(parseDate(r.ftp.date)))}`})</span>`);
  secondary.push(r.indoor ? "indoor" : "outdoor");

  const cols = r.has_power;
  const rows = (r.sections || []).map((a) => `<tr class="ph-${esc(a.phase)}"><td class="l">${esc(a.label)}</td><td>${fDurationS(a.time_s)}</td>
      ${r.indoor ? "" : `<td>${isNum(a.dist_m) ? nf(a.dist_m / 1000, 1) : "–"}</td><td>${nf(a.up_m)}</td><td>${isNum(a.speed_kmh) ? nf(a.speed_kmh, 1) : "–"}</td>`}
      ${cols ? `<td>${nf(a.power_avg)}</td><td>${nf(a.power_np)}</td><td>${isNum(a.pct_ftp) ? `${a.pct_ftp} %` : "–"}</td>` : ""}
      <td>${nf(a.hr_avg)} <span class="muted">/ ${nf(a.hr_max)}</span></td><td>${nf(a.cadence)}</td></tr>`).join("");
  const table = `<div class="table-wrap"><table class="table mini"><thead><tr><th class="l">Segment</th><th>Time</th>
      ${r.indoor ? "" : `<th>km</th><th>m ↑</th><th>km/h</th>`}${cols ? `<th>Avg W</th><th title="Normalised power (segments ≥ 5 min)">NP</th><th>% FTP</th>` : ""}<th>Avg / max HR</th><th>rpm</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  const expand = [];
  if (pr.length) expand.push(`<details class="more"><summary>Checks${r.rated ? ` · ${r.met} of ${r.rated} met` : ""}</summary>
      <ul class="checks">${pr.map((p) => `<li class="p-${esc(p.st)}"><i aria-hidden="true">${p.st === "ok" ? "✓" : p.st === "warn" ? "!" : "·"}</i>${esc(p.t)}</li>`).join("")}</ul></details>`);
  expand.push(`<details class="more"><summary>${iv ? "All segments" : "Segments"} (${(r.sections || []).length})</summary>${table}
    <p class="footnote">${r.has_power ? "NP = normalised power, IF = NP / FTP, TSS = training stress (100 = one hour at FTP), VI = NP / average power (1.00 = perfectly steady). Decoupling = how much HR rose against power from the first to the second half of a steady ride (below 5 % = good aerobic durability)." : "No power data in this ride – analysis by HR, speed and climbing."}${r.indoor ? " Indoor: virtual speed, distance and climbing are left out." : ""}</p></details>`);
  return `<div class="finding st-${st}"><span class="finding-icon" aria-hidden="true">${icon}</span><p>${esc(r.finding || "")}</p></div>
    ${tiles.length ? `<div class="figures ride-figures">${tiles.join("")}</div>` : ""}
    ${zones}${reps}
    <p class="secondary">${secondary.join('<span class="sep">·</span>')}</p>
    <div class="expand">${expand.join("")}</div>`;
}

/* ------------------------------------------------------------ Progress for cyclists: best powers and FTP */
const BEST_LABEL = { 5: "5 s", 60: "1 min", 300: "5 min", 1200: "20 min", 3600: "60 min" };
function renderProgressRide(r, D) {
  const el = $("progress-content");
  clearTimeout(progressTimer);
  if (r.open > 0) progressTimer = setTimeout(() => { progressData = null; if (trendsTab === "progress" && lastD) renderProgress(lastD); }, 5000);
  const rides = (r.rides || []).filter((x) => x.best && Object.keys(x.best).length);
  const ftp = r.ftp || {};
  if (!rides.length) {
    el.innerHTML = `<p class="empty">No rides with power yet${r.open ? ` – ${r.open} activities are still being analysed` : ""}.</p>`;
    return;
  }
  const recentFrom = key(addDays(D.realToday, -42));
  const bestOf = (list, s) => Math.max(0, ...list.map((x) => x.best[s]).filter(isNum));
  const rowsBest = Object.keys(BEST_LABEL).map((s) => {
    const season = bestOf(rides, s), recent = bestOf(rides.filter((x) => x.date >= recentFrom), s);
    return `<tr><td class="l">${BEST_LABEL[s]}</td><td>${season ? `${nf(season)} W` : "–"}</td><td>${recent ? `<b>${nf(recent)} W</b>` : "–"}</td><td>${season && recent ? `${nf((recent / season) * 100)} %` : "–"}</td></tr>`;
  }).join("");
  const b20 = rides.filter((x) => isNum(x.best["1200"]));
  el.innerHTML = `<div class="pmc-kpis">
      <div class="kv"><span class="kv-w">${ftp.w ? `${nf(ftp.w)}<small> W</small>` : "–"}</span><span class="kv-l">FTP · ${ftp.source === "plan" ? "from the plan" : ftp.source === "estimate" ? "estimate (95 % of best 20 min, 90 days)" : "unknown"} ${info("Set athlete.ftp_w in the plan after a test (20-min test × 0.95 or ramp test). Without it the dashboard estimates it from your best 20 minutes of the last 90 days.")}</span></div>
      <div class="kv"><span class="kv-w">${nf(bestOf(rides.filter((x) => x.date >= recentFrom), "1200")) || "–"}<small> W</small></span><span class="kv-l">best 20 min · last 6 weeks</span></div>
      <div class="kv"><span class="kv-w">${nf(bestOf(rides.filter((x) => x.date >= recentFrom), "300")) || "–"}<small> W</small></span><span class="kv-l">best 5 min · last 6 weeks</span></div>
      <div class="kv"><span class="kv-w">${nf(rides.length)}</span><span class="kv-l">rides with power · last ${nf(Math.round((r.days || 240) / 30))} months</span></div>
    </div>
    <figure class="chart"><figcaption>Best 20-min power per ride <span class="muted">W · ★ = test · dashed = FTP</span></figcaption><div class="chart-h"><canvas id="c-prog-ride" role="img" aria-label="Best 20-min power per ride"></canvas></div></figure>
    <h3 class="sub-title">Best powers <span class="muted">· season vs last 6 weeks</span></h3>
    <div class="table-wrap"><table class="table mini"><thead><tr><th class="l">Duration</th><th>Season best</th><th>Last 6 weeks</th><th>of season best</th></tr></thead><tbody>${rowsBest}</tbody></table></div>
    ${r.open ? `<p class="hint">${r.open} of ${r.total} activities are still being analysed – the view updates itself.</p>` : ""}`;
  if (!b20.length) { emptyChart("c-prog-ride", "no rides of 20 min or longer with power"); return; }
  draw("c-prog-ride", {
    type: "line",
    data: { labels: b20.map((x) => fTM(parseDate(x.date))), datasets: [
      { label: "Best 20 min", data: b20.map((x) => x.best["1200"]), borderColor: css("--c-bike"), backgroundColor: css("--c-bike"), borderWidth: 2, tension: 0,
        pointRadius: b20.map((x) => (x.test ? 6 : 3)), pointStyle: b20.map((x) => (x.test ? "star" : "circle")) },
      ...(ftp.w ? [{ label: "FTP", data: b20.map(() => ftp.w), borderColor: css("--ink-2"), borderDash: [4, 3], borderWidth: 1.5, pointRadius: 0 }] : []),
    ] },
    options: { scales: { x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true } }, y: { border: { display: false }, ticks: { callback: (v) => `${nf(v)} W` } } },
      plugins: { tooltip: { callbacks: { title: (it) => { const x = b20[it[0].dataIndex]; return [`${fShort(parseDate(x.date))} · ${x.name}`, x.indoor ? "indoor" : "outdoor"]; },
        label: (c) => (c.dataset.label === "FTP" ? `FTP\t${nf(c.raw)} W` : `Best 20 min\t${nf(c.raw)} W`),
        afterLabel: (c) => { if (c.dataset.label === "FTP") return ""; const x = b20[c.dataIndex]; return isNum(x.power_np) ? `NP of the ride ${nf(x.power_np)} W` : ""; } } } } },
  });
}

/* ------------------------------------------------------------ Readiness (recovery today) */
function sparkline(values, { band, line, limit, bad } = {}) {
  const W = 132, H = 34, px = 3, py = 4;
  const v = values.filter(isNum);
  if (v.length < 2) return `<svg class="spark" viewBox="0 0 ${W} ${H}" aria-hidden="true"></svg>`;
  const extra = [...(band || []), line, limit].filter(isNum);
  let lo = Math.min(...v, ...extra), hi = Math.max(...v, ...extra);
  const pad = (hi - lo) * 0.08 || 1; lo -= pad; hi += pad;
  const x = (i) => px + (i * (W - 2 * px)) / (values.length - 1);
  const y = (val) => H - py - ((val - lo) / (hi - lo)) * (H - 2 * py);
  let d = "", pen = false;
  values.forEach((val, i) => {
    if (!isNum(val)) { pen = false; return; }
    d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(val).toFixed(1)}`; pen = true;
  });
  let latest = -1;
  for (let i = values.length - 1; i >= 0; i--) if (isNum(values[i])) { latest = i; break; }
  const badDots = bad ? values.map((val, i) => (isNum(val) && bad(val) && i !== latest ? `<circle class="sp-bad" cx="${x(i).toFixed(1)}" cy="${y(val).toFixed(1)}" r="2"/>` : "")).join("") : "";
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
    ${band ? `<rect class="sp-band" x="0" y="${y(band[1]).toFixed(1)}" width="${W}" height="${(y(band[0]) - y(band[1])).toFixed(1)}"/>` : ""}
    ${isNum(line) ? `<line class="sp-line" x1="0" x2="${W}" y1="${y(line).toFixed(1)}" y2="${y(line).toFixed(1)}"/>` : ""}
    ${isNum(limit) ? `<line class="sp-limit" x1="0" x2="${W}" y1="${y(limit).toFixed(1)}" y2="${y(limit).toFixed(1)}"/>` : ""}
    <path class="sp-path" d="${d}"/>${badDots}
    ${latest >= 0 ? `<circle class="sp-latest ${bad && bad(values[latest]) ? "bad" : ""}" cx="${x(latest).toFixed(1)}" cy="${y(values[latest]).toFixed(1)}" r="3"/>` : ""}
  </svg>`;
}

function renderReadiness(D) {
  const a = D.readiness;
  const rel = dayRel(D.today), future = D.today > D.realToday;
  const word = { green: "Ready", yellow: "Caution", red: D.isToday ? "Easy today" : "Easy day", grey: "No morning data" }[a.level];
  const sentence = { green: "Train as planned.", yellow: "Consider reducing intensity.",
    red: D.isToday ? "Run today's quality session easy (rule from the plan)." : "Quality session easy (rule from the plan).",
    grey: D.isToday ? "Sync the watch – no rating without HRV and resting HR." : future ? "Morning values only exist on the day itself." : "No HRV or resting HR recorded for this day." }[a.level];
  const recTitle = `Recovery ${rel || ""}${rel ? "" : `<span class="muted"> · ${esc(fDate(D.today, { weekday: "short", day: "numeric", month: "short" }))}</span>`}`;
  const icon = { green: "✓", yellow: "!", red: "✕", grey: "?" }[a.level];
  const days = [];
  for (let i = 20; i >= 0; i--) days.push(addDays(D.today, -i));
  const series = (field) => days.map((d) => { const v = (D.dayMap.get(key(d)) || {})[field]; return isNum(v) ? v : null; });
  const b = (D.athlete && D.athlete.baseline) || {};
  const fields = [
    { field: "hrv_night", spark: { band: a.band, bad: (v) => v < a.band[0] } },
    { field: "resting_hr", spark: { line: a.rhrBase, limit: a.rhrLimit, bad: (v) => v > a.rhrLimit } },
    { field: "sleep_h", spark: { line: 7, bad: (v) => v < 6.5 } },
    { field: "bb_max", spark: { line: 50, bad: (v) => v < 50 } },
  ];
  const short = { "HRV last night": "HRV", "Resting HR": "Resting HR", "Sleep": "Sleep", "Body Battery (morning)": "Body Battery" };
  const tiles = a.metrics.map((m, i) => {
    const f = fields[i];
    const value = m.missing ? `<span class="muted">–</span>` : `${m.value}${m.unit ? `<small> ${esc(m.unit)}</small>` : ""}`;
    const note = m.missing ? (m.prev ? `last ${nf(m.prev.v, m.unit === "h" ? 1 : 0)} (${fShort(m.prev.d)})` : "no data") : m.st === "green" ? m.ref.replace(/ · [Bb]aseline.*$/, "") : m.rating.replace(/^[✓!✕]\s*/, "");
    return `<div class="factor st-${m.st}" data-tip-head="${esc(m.label)}" title="${esc(cap(String(m.title || m.ref).split(" · ").join("\n")))}\nLine: last 21 days">
      <div class="f-head"><span class="f-name">${esc(short[m.label] || m.label)}</span><span class="f-value">${value}</span></div>
      ${sparkline(series(f.field), f.spark)}
      <span class="f-note">${esc(note)}</span>
    </div>`;
  }).join("");
  const why = a.reasons.length ? `<details class="mini-expand"><summary>Why?</summary><ul class="list">${a.reasons.map((g) => `<li>${esc(g)}</li>`).join("")}</ul></details>` : "";
  $("readiness-content").innerHTML = `<div class="ready-head st-${a.level}" role="status">
      <span class="ring" aria-hidden="true">${icon}</span>
      <div><div class="card-title">${recTitle} ${info(`Line\tlast 21 days\nShaded\tHRV band ${a.band[0]}–${a.band[1]} ms${a.bandGarmin ? " (Garmin baseline)" : ""}\nDashed\tlimit or guide value\nRed when resting HR is above ${a.rhrLimit} or HRV below ${a.band[0]} → run the quality session easy.`)}</div>
        <div class="ready-word">${esc(word)}</div><div class="ready-sentence">${esc(sentence)}</div>${why}</div>
    </div>
    <div class="factors">${tiles}${formTile(D)}</div>
    ${D.daysError ? `<p class="empty">${esc(D.daysError)}</p>` : ""}`;
}

function formTile(D) {
  const P = D.pmc;
  if (!P) return "";
  const i = P.iToday, z = P.zone, tsb = P.tsb[i];
  const series = []; for (let k = Math.max(0, i - 20); k <= i; k++) series.push(+P.tsb[k].toFixed(1));
  const st = z.k === "risk" ? "yellow" : "green";
  return `<div class="factor form st-${st}" data-tip-head="Form" title="Fitness minus fatigue (Garmin load of all sports, 42 / 7 days)\nDetails under Trends → Load">
      <div class="f-head"><span class="f-name">Form</span><span class="f-value form-${z.k}">${(tsb > 0 ? "+" : tsb < 0 ? "−" : "") + nf(Math.abs(tsb))}</span></div>
      ${sparkline(series, { line: 0 })}
      <span class="f-note">${esc(z.t)} · fitness ${nf(P.ctl[i])}</span>
    </div>`;
}

/* ------------------------------------------------------------ Recovery today (traffic light) */
function ruleRestingHrLimit(plan) {
  for (const r of (plan && Array.isArray(plan.rules) ? plan.rules : [])) {
    const m = String(r).match(/(?:resting HR|resting heart rate)[^0-9]*?(?:above|>)\s*(\d{2,3})/i);
    if (m) return +m[1];
  }
  return 52;
}
// HRV band of a day: Garmin's personal baseline (balanced range, moves with the athlete) – latest value up to 7 days back,
// otherwise the static band from the plan.
function hrvBandOn(D, d) {
  for (let i = 0; i <= 7; i++) {
    const t = D.dayMap.get(key(addDays(d, -i)));
    if (t && isNum(t.hrv_band_lo) && isNum(t.hrv_band_hi)) return { band: [t.hrv_band_lo, t.hrv_band_hi], garmin: true };
  }
  const b = (D.athlete && D.athlete.baseline) || {};
  return { band: Array.isArray(b.hrv_band) && b.hrv_band.length === 2 ? b.hrv_band : [79, 129], garmin: false };
}
// Resting HR baseline: median of the 28 days before the day (at least 7 values), otherwise the plan value
function rhrBaselineOn(D, d) {
  const w = [];
  for (let i = 1; i <= 28; i++) { const v = (D.dayMap.get(key(addDays(d, -i))) || {}).resting_hr; if (isNum(v)) w.push(v); }
  if (w.length >= 7) { w.sort((x, y) => x - y); const m = w.length >> 1; return { value: w.length % 2 ? w[m] : (w[m - 1] + w[m]) / 2, rolling: true }; }
  const b = (D.athlete && D.athlete.baseline) || {};
  return isNum(b.resting_hr) ? { value: b.resting_hr, rolling: false } : null;
}

function computeReadiness(D) {
  const b = (D.athlete && D.athlete.baseline) || {};
  const hb = hrvBandOn(D, D.today), band = hb.band;
  const rb = rhrBaselineOn(D, D.today), rhrBase = rb ? Math.round(rb.value) : null;
  const rhrLimit = ruleRestingHrLimit(D.plan);
  const t = D.dayMap.get(key(D.today)) || {};
  const latest = (field) => {
    for (let i = 1; i <= 3; i++) {
      const d = addDays(D.today, -i), v = (D.dayMap.get(key(d)) || {})[field];
      if (isNum(v)) return { v, d };
    }
    return null;
  };
  const metrics = [], reasons = [];
  let red = false, yellow = false;
  { // HRV
    const v = t.hrv_night;
    const m = { label: "HRV last night", unit: "ms", ref: `band ${band[0]}–${band[1]}${isNum(t.hrv_week) ? ` · 7-day ${t.hrv_week}` : ""}`, title: `${hb.garmin ? "Garmin's personal HRV baseline (moves with you)" : "HRV band from the plan"} ${band[0]}–${band[1]} ms${isNum(t.hrv_week) ? ` · 7-day avg ${t.hrv_week} ms` : ""}` };
    if (isNum(v)) {
      m.value = nf(v);
      if (v < band[0]) { m.st = "red"; m.rating = "✕ below the band"; red = true; reasons.push(`HRV ${v} ms below ${band[0]} ms`); }
      else if (v < band[0] + 5) { m.st = "yellow"; m.rating = "! just above the lower limit"; yellow = true; reasons.push(`HRV ${v} ms just above the lower limit`); }
      else if (v > band[1]) { m.st = "yellow"; m.rating = "! above the band"; yellow = true; reasons.push(`HRV ${v} ms unusually high`); }
      else { m.st = "green"; m.rating = "✓ in band"; }
    } else { m.st = "grey"; m.missing = true; m.prev = latest("hrv_night"); }
    metrics.push(m);
  }
  { // resting HR
    const v = t.resting_hr;
    const m = { label: "Resting HR", unit: "bpm", ref: `${rhrBase ? `baseline ${rhrBase} · ` : ""}limit ${rhrLimit}`, title: `${rhrBase ? `Baseline ${rhrBase} = ${rb.rolling ? "median of the last 28 days" : "value from the plan"} · ` : ""}limit ${rhrLimit} from the plan rule` };
    if (isNum(v)) {
      m.value = nf(v);
      if (v > rhrLimit) { m.st = "red"; m.rating = `✕ above ${rhrLimit}`; red = true; reasons.push(`Resting HR ${v} above ${rhrLimit}`); }
      else if (rhrBase && v >= rhrBase + 3) { m.st = "yellow"; m.rating = `! +${v - rhrBase} above baseline`; yellow = true; reasons.push(`Resting HR ${v} elevated (+${v - rhrBase})`); }
      else { m.st = "green"; m.rating = "✓ normal"; }
    } else { m.st = "grey"; m.missing = true; m.prev = latest("resting_hr"); }
    metrics.push(m);
  }
  { // sleep
    const h = t.sleep_h, sc = t.sleep_score;
    const m = { label: "Sleep", unit: "h", ref: isNum(sc) ? `Score ${sc}/100` : "Score –" };
    if (isNum(h) || isNum(sc)) {
      m.value = isNum(h) ? nf(h, 1) : "–";
      const short = isNum(h) && h < 6.5, bad = isNum(sc) && sc < 60;
      if (short || bad) { m.st = "yellow"; m.rating = short ? "! short" : "! low score"; yellow = true; reasons.push(short ? `only ${nf(h, 1)} h of sleep` : `sleep score ${sc}`); }
      else { m.st = "green"; m.rating = "✓ sufficient"; }
    } else { m.st = "grey"; m.missing = true; m.prev = latest("sleep_h"); }
    metrics.push(m);
  }
  { // Body Battery
    const v = t.bb_max;
    const m = { label: "Body Battery (morning)", unit: "", ref: "daily high", title: "Highest value today – usually reached at waking" };
    if (isNum(v)) {
      m.value = nf(v);
      if (v < 50) { m.st = "yellow"; m.rating = "! low"; yellow = true; reasons.push(`Body Battery only ${v}`); }
      else { m.st = "green"; m.rating = "✓ well charged"; }
    } else { m.st = "grey"; m.missing = true; m.prev = latest("bb_max"); }
    metrics.push(m);
  }
  const hasCore = isNum(t.hrv_night) || isNum(t.resting_hr);
  let level, title;
  if (red) { level = "red"; title = "Quality session easy today"; }
  else if (!hasCore) { level = "grey"; title = "No morning data for this day"; }
  else if (yellow) { level = "yellow"; title = "Caution – consider reducing intensity"; }
  else { level = "green"; title = "Ready – train as planned"; }
  const missingList = metrics.filter((m) => m.missing).map((m) => m.label);
  if (missingList.length && hasCore) reasons.push(`no value for ${D.isToday ? "today" : "this day"}: ${missingList.join(", ")} (not rated)`);
  return { level, title, reasons, metrics, band, bandGarmin: hb.garmin, rhrLimit, rhrBase };
}

/* ------------------------------------------------------------ Week (plan + actual together) */
function dayStatus(day, d, acts, h) {
  const min = sum(acts.filter(counts), (a) => a.duration_min);
  const isToday = key(d) === key(h), future = d > h;
  if (day && day.type === "rest") return { k: "rest", t: "Rest day" };
  if (!day) {
    if (min > 0) return { k: "done", t: "active, unplanned" };
    return future || isToday ? { k: "upcoming", t: "no entry" } : { k: "rest", t: "no plan" };
  }
  if (min <= 0) return future || isToday ? { k: "upcoming", t: "still to come" } : { k: "missing", t: "missed" };
  if (!isNum(day.duration_min) || min >= 0.8 * day.duration_min) return { k: "done", t: "done" };
  return { k: "partial", t: `partly · ${Math.round((min / day.duration_min) * 100)} %` };
}
function volumeMid(u) {
  const z = String(u ?? "").match(/\d+(?:[.,]\d+)?/g);
  if (!z) return null;
  const w = z.map((s) => parseFloat(s.replace(",", ".")));
  return w.reduce((a, b) => a + b, 0) / w.length;
}
function elevFromText(text) { // "700–1,000 m" -> 850 ; "600 m" -> 600 ; "m/h" is ignored
  const s = String(text || "");
  const figure = (x) => +String(x).replace(/[.,]/g, "");
  let m = s.match(/(\d[\d.,]*)\s*[–\-]\s*(\d[\d.,]*)\s*m\b(?!\s*\/)/);
  if (m) return (figure(m[1]) + figure(m[2])) / 2;
  m = s.match(/(\d[\d.,]*)\s*m\b(?!\s*\/)/);
  return m ? figure(m[1]) : null;
}
function weekValues(acts, zones) {
  const w = { min: 0, km: 0, elev: 0, load: 0, n: 0, runMin: 0, runEasy: 0 };
  for (const a of acts.filter(counts)) {
    w.n++;
    if (isNum(a.duration_min)) w.min += a.duration_min;
    if (SPORT.isMain(a.type) && isNum(a.distance_km)) w.km += a.distance_km;
    if (SPORT.elevOf(a.type) && isNum(a.elevation_gain)) w.elev += a.elevation_gain;
    if (isNum(a.training_load)) w.load += a.training_load;
    const zm = SPORT.isMain(a.type) ? zoneMinutes(a, zones) : null;
    if (zm) {
      w.runMin += sum(zm.min, (m) => m);
      w.runEasy += zm.min[0];
    }
  }
  return w;
}
function actsBetween(D, from, to) { // "to" inclusive
  const out = [];
  for (let d = new Date(from); d <= to; d = addDays(d, 1)) out.push(...(D.actsPerDay.get(key(d)) || []));
  return out;
}
function progress({ label, value, unit, extra, share, marker, cls, info: infoText }) {
  const p = isNum(share) ? Math.max(0, Math.min(100, share * 100)) : 0;
  return `<div class="prog">
    <div class="l">${esc(label)}${infoText ? " " + info(infoText) : ""}</div>
    <div class="w">${value}${unit ? ` <small>${unit}</small>` : ""}</div>
    <div class="bar ${cls || ""}" role="progressbar" aria-label="${esc(label)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(p)}">
      <span style="width:${p}%"></span>${isNum(marker) ? `<i style="left:calc(${Math.min(100, marker * 100)}% - 1px)"></i>` : ""}</div>
    ${extra ? `<div class="z">${extra}</div>` : ""}
  </div>`;
}

function planWeek(D) { // plan values of the current calendar week
  const mo = mondayOf(D.today), so = addDays(mo, 6);
  const w = D.plan && D.plan.week ? D.plan.week : {};
  const planStart = parseDate(w.start);
  const planIsThisWeek = !!(planStart && key(mondayOf(planStart)) === key(mo));
  const active = D.planDays.filter((t) => { const d = parseDate(t.date); return d >= mo && d <= so && t.type !== "rest"; });
  const planMin = sum(active, (t) => t.duration_min);
  const targetH = (planIsThisWeek ? volumeMid(w.volume_h) : null) ?? (planMin ? planMin / 60 : null);
  const planElev = sum(active, (t) => (SPORT.planElev(t) ? elevFromText(t.details) : null));
  return { active, planMin, targetH, planElev, planIsThisWeek };
}

/* ------------------------------------------------------------ Week: metrics + 7-day strip */
let weekSelected = null; // date (YYYY-MM-DD) of the expanded day

function kpi({ label, value, unit, share, marker, cls, extra, info: infoText }) {
  const p = isNum(share) ? Math.max(0, Math.min(100, share * 100)) : null;
  return `<div class="kpi">
    <div class="kpi-l">${esc(label)}${infoText ? " " + info(infoText) : ""}</div>
    <div class="kpi-w">${value}${unit ? `<small> ${unit}</small>` : ""}</div>
    ${p !== null ? `<div class="bullet ${cls || ""}" role="progressbar" aria-label="${esc(label)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(p)}"><span style="width:${p}%"></span>${isNum(marker) ? `<i style="left:${Math.min(100, marker * 100)}%"></i>` : ""}</div>` : `<div class="bullet empty-b"></div>`}
    ${extra ? `<div class="kpi-z">${extra}</div>` : ""}
  </div>`;
}

function renderWeek(D) {
  const h = D.today, mo = mondayOf(h), so = addDays(mo, 6);
  const w = D.plan && D.plan.week ? D.plan.week : {};
  const planStart = parseDate(w.start);
  const planIsThisWeek = planStart && key(mondayOf(planStart)) === key(mo);
  const planDaysWeek = D.planDays.filter((t) => { const d = parseDate(t.date); return d >= mo && d <= so; });

  const now = weekValues(actsBetween(D, mo, h), D.zones);
  const prevWeek = weekValues(actsBetween(D, addDays(mo, -7), addDays(mo, -1)), D.zones);
  const { active, planMin, targetH, planElev } = planWeek(D);
  const plannedUntilToday = sum(active.filter((t) => parseDate(t.date) <= h), (t) => t.duration_min);
  const quality = planDaysWeek.filter((t) => planKat(t) === "hard");
  const qualityDone = quality.filter((t) => { const c = compliance(t, parseDate(t.date), D.actsPerDay.get(t.date) || [], h); return ["green", "yellow", "orange"].includes(c.k); });
  const prevHard = actsBetween(D, addDays(mo, -7), addDays(mo, -1)).filter((a) => counts(a) && actCat(a, D.zones) === "hard").length;
  const fmtH = (m) => `${nf(m / 60, 1)} h`;
  const easyShare = now.runMin > 0 ? now.runEasy / now.runMin : null;
  const prevEasy = prevWeek.runMin > 0 ? prevWeek.runEasy / prevWeek.runMin : null;
  const z1 = D.zones.length ? D.zones[0][0] : "Z1";
  const elevRef = planElev || prevWeek.elev;
  const lastWk = (t) => `last week ${t}`;

  const weekOff = Math.round(daysBetween(mondayOf(D.realToday), mo) / 7);
  const title = planIsThisWeek && w.title ? w.title : { 0: "This week", 1: "Next week", [-1]: "Last week" }[weekOff] || "Training week";
  let hint = "";
  if (!D.plan) hint = `No training plan available${D.planError ? ` – ${D.planError}` : ""}.`;
  else if (planStart && !planIsThisWeek) hint = planStart > so ? `The new plan (“${w.title || "training week"}”) starts on ${fShort(planStart)}.` : "There is no new plan for this week yet.";

  $("week-head").innerHTML = `<div class="week-title">
      <h2 id="week-title">${esc(title)}</h2><span class="muted">Week ${isoWeek(mo)} · ${fTM(mo)}–${fTM(so)}</span>
    </div>
    ${planIsThisWeek && w.focus ? `<p class="focus">${esc(w.focus)}</p>` : ""}
    ${planIsThisWeek && w.coach_note ? `<details class="more note"><summary>Coach note</summary><p>${esc(w.coach_note)}</p></details>` : ""}
    ${hint ? `<p class="hint">${esc(hint)}</p>` : ""}`;

  $("week-kpis").innerHTML = [
    kpi({ label: "Training time", value: nf(now.min / 60, 1), unit: targetH ? `/ ${esc(planIsThisWeek && w.volume_h ? w.volume_h : nf(targetH, 1))} h` : "h",
      share: targetH ? now.min / 60 / targetH : null, marker: targetH && plannedUntilToday ? plannedUntilToday / 60 / targetH : null, extra: lastWk(fmtH(prevWeek.min)),
      info: targetH ? `Marker = planned until today (${fmtH(plannedUntilToday)}). Planned sessions without rest days: ${fmtH(planMin)}.` : "There is no plan for this week." }),
    kpi({ label: SPORT.elevLabel, value: nf(now.elev), unit: elevRef ? `/ ≈ ${nf(elevRef)} m` : "m", share: elevRef > 0 ? now.elev / elevRef : null, extra: lastWk(`${nf(prevWeek.elev)} m`),
      info: `${SPORT.elevInfo} ${planElev ? "Target from the elevation figures in the plan (middle of the ranges)." : "No plan figure: last week as reference."}` }),
    kpi({ label: SPORT.kmLabel, value: nf(now.km, 1), unit: "km", extra: lastWk(`${nf(prevWeek.km, 1)} km`),
      info: SPORT.kmInfo }),
    kpi({ label: "Quality", value: `${qualityDone.length}`, unit: `/ ${quality.length}`, share: quality.length ? qualityDone.length / quality.length : null,
      extra: lastWk(`${prevHard} hard`), info: (quality.length ? "Planned: " + quality.map((t) => `${t.weekday || fWt(parseDate(t.date))} ${t.title || planTypeName(t.type)}`).join(" · ") : "No quality session planned.")
        + ` Hard sessions last week: ${SPORT.nouns} with ≥ 5 min in Z4+ or ≥ 20 min in Z3+, other sports with anaerobic training effect ≥ 2.` }),
    kpi({ label: `Easy (${z1})`, value: easyShare === null ? "–" : nf(easyShare * 100), unit: easyShare === null ? "" : "%",
      share: easyShare, marker: 0.75, cls: easyShare === null ? "" : easyShare >= 0.75 ? "good" : easyShare >= 0.6 ? "warn" : "bad",
      extra: `target ≥ 75 % · ${lastWk(prevEasy === null ? "–" : `${nf(prevEasy * 100)} %`)}`,
      info: `Share of ${SPORT.noun} time in ${z1}, from the HR data of the watch (time below ${z1} counts as easy). Marker = target 75 %.` }),
  ].join("");

  const cells = [];
  for (let i = 0; i < 7; i++) {
    const d = addDays(mo, i), k = key(d), day = D.planMap.get(k);
    const acts = (D.actsPerDay.get(k) || []).filter(counts);
    const c = compliance(day, d, acts, D.realToday);
    const isView = k === key(h), isToday = k === key(D.realToday);
    const sp = day && day.type !== "rest" ? sportColorPlan(day.type) : acts.length ? sportColorAct(acts[0].type) : "--c-rest";
    const meta = acts.length
      ? acts.map((a) => `${actTypeName(a.type)} ${fHours(a.duration_min)}`).join(" · ")
      : day && day.type !== "rest" ? [isNum(day.duration_min) ? fHours(day.duration_min) : "", targetHr(day.target_hr) ? `HR ${targetHr(day.target_hr)}` : ""].filter(Boolean).join(" · ") : "";
    cells.push(`<button type="button" class="dc ${isView ? "today" : ""} ${d < D.realToday ? "past" : ""} ${weekSelected === k ? "selected" : ""} ${day && day.type === "rest" && !acts.length ? "rest_day" : ""}"
        data-day="${k}" style="--sport: var(${sp})" aria-expanded="${weekSelected === k}" aria-label="${esc(fDate(d, { weekday: "long", day: "numeric", month: "long" }))}: ${esc(day ? day.title || planTypeName(day.type) : "no plan")}, ${esc(c.t)}">
      <span class="dc-head"><span class="dc-dow">${fWt(d)}</span><span class="dc-dt">${d.getDate()}.</span>${isToday ? `<span class="dc-today">today</span>` : ""}${statusDot(c)}</span>
      <span class="dc-title">${esc(day ? day.title || planTypeName(day.type) : acts.length ? actTypeName(acts[0].type) : "–")}</span>
      <span class="dc-meta">${esc(meta)}</span>
    </button>`);
  }
  $("week-days").innerHTML = cells.join("");
  renderWeekDetail(D);
}

function renderWeekDetail(D) {
  const el = $("week-detail");
  if (!weekSelected) { el.hidden = true; el.innerHTML = ""; return; }
  const d = parseDate(weekSelected), day = D.planMap.get(weekSelected);
  const acts = D.actsPerDay.get(weekSelected) || [];
  const c = compliance(day, d, acts.filter(counts), D.realToday);
  el.hidden = false;
  el.innerHTML = `<div class="wd-head"><b>${esc(fDate(d, { weekday: "long", day: "numeric", month: "long" }))}</b>${statusDot(c, true)}
      <button type="button" class="btn-ico small-x" data-close aria-label="Close day details">×</button></div>
    <div class="wd-grid">
      <div>${day ? planBlock(day, D, false) : `<p class="muted">No plan entry.</p>`}</div>
      <div>${acts.length ? acts.map((a) => actRow(a, D)).join("") : `<p class="muted">${d > D.realToday ? "Not yet." : "No activity recorded."}</p>`}</div>
    </div>`;
}

function actRow(a, D) {
  return `<div class="act-row" style="--sport: var(${sportColorAct(a.type)})"><span class="sport-badge">${esc(actTypeName(a.type))}</span>
    <span>${[esc(a.duration || fHours(a.duration_min)), isNum(a.distance_km) && a.distance_km > 0 ? `${nf(a.distance_km, 1)} km` : "", isNum(a.elevation_gain) && a.elevation_gain > 0 ? `${nf(a.elevation_gain)} m gain` : "",
      isNum(a.hr_avg) ? `avg HR ${nf(a.hr_avg)}` : "", isNum(a.training_load) ? `Load ${nf(a.training_load)}` : ""].filter(Boolean).join(" · ")}</span></div>`;
}

/* ------------------------------------------------------------ Trends: tabs */
let trendsTab = (() => { try { return localStorage.getItem("trendsTab") || "season"; } catch { return "season"; } })();
const TREND_TABS = {
  season: (D) => renderSeason(D),
  last: (D) => { renderPmc(D); renderLoad(D); },
  progress: (D) => renderProgress(D),
  recovery: (D) => renderTrends(D),
  intensity: (D) => renderIntensity(D),
};
function renderTrendTabs(D) {
  if (!TREND_TABS[trendsTab]) trendsTab = "season";
  document.querySelectorAll("#trends-tabs [role=tab]").forEach((b) => {
    const isOn = b.dataset.tab === trendsTab;
    b.setAttribute("aria-selected", String(isOn));
    b.tabIndex = isOn ? 0 : -1;
  });
  document.querySelectorAll(".tab-panel").forEach((p) => { p.hidden = p.id !== `p-${trendsTab}`; });
  TREND_TABS[trendsTab](D);
}

/* ------------------------------------------------------------ Intensity (last 4 weeks) */
function renderIntensity(D) {
  const el = $("intensity");
  const zones = D.zones;
  if (!zones.length) { el.innerHTML = `<p class="empty">no HR zones in the training plan</p>`; return; }
  const since = addDays(D.today, -27);
  const runs = D.activities.filter((a) => SPORT.isMain(a.type) && a._d >= since && isNum(a.duration_min) && a.duration_min > 0);
  const min = zones.map(() => 0);
  let withoutHr = 0, estimated = 0;
  for (const a of runs) {
    const zm = zoneMinutes(a, zones);
    if (!zm) { withoutHr += a.duration_min; continue; }
    if (!zm.exact) estimated++;
    zm.min.forEach((m, i) => (min[i] += m));
  }
  const total = min.reduce((s, v) => s + v, 0);
  if (total <= 0) { el.innerHTML = `<p class="empty">no ${SPORT.nouns} with HR in the last 4 weeks</p>`; return; }
  const pct = min.map((v) => (v / total) * 100);
  const z1 = pct[0];
  const st = z1 >= 75 ? "good" : z1 >= 60 ? "warn" : "bad";
  // weekly distribution (easy / moderate / hard) as 100 % bars
  const weeks = [];
  for (let i = 7; i >= 0; i--) {
    const mo = addDays(mondayOf(D.today), -7 * i), so = addDays(mo, 6);
    const w = { mo, k: [0, 0, 0] };
    for (const a of D.activities) {
      if (!SPORT.isMain(a.type) || a._d < mo || a._d > so) continue;
      const zm = zoneMinutes(a, zones);
      if (zm) zm.min.forEach((m, i) => (w.k[Math.min(2, i)] += m));
    }
    weeks.push(w);
  }
  const maxWeek = Math.max(60, ...weeks.map((w) => w.k[0] + w.k[1] + w.k[2]));
  el.innerHTML = `<div class="int-grid">
    <div>
      <div class="kv"><span class="kv-w st-text-${st}">${nf(z1)} %</span><span class="kv-l">easy (${esc(zones[0][0])}) · last 4 weeks</span></div>
      <div class="target-scale" role="img" aria-label="${nf(z1)} percent, target 75 to 80 percent">
        <span class="target_zone" style="left:75%;width:5%"></span><span class="actual-mark" style="left:${Math.min(100, z1)}%"></span>
        <span class="lab" style="left:0;transform:none">0</span><span class="lab" style="left:75%">target 75–80</span><span class="lab" style="left:100%;transform:translateX(-100%)">100 %</span></div>
      <div class="zones">${zones.map(([n, [lo, hi]], i) => `<div class="zone k-${zoneKat(i)}" data-tip-head="${esc(n)} · ${lo}–${hi} bpm" title="Share\t${nf(pct[i], 1)} %\nTime\t${fHours(min[i])}">
        <span class="zn"><b>${esc(n)}</b> ${lo}–${hi}</span><span class="zb"><span style="width:${pct[i]}%"></span></span><span class="zw">${nf(pct[i])} % · ${fHours(min[i])}</span></div>`).join("")}</div>
      <p class="footnote">${runs.length} ${SPORT.nouns}, ${fHours(total)} with HR${withoutHr ? `, ${fHours(withoutHr)} without HR not counted` : ""}. Time in zone from the HR data of the watch – an interval session splits into warm-up, reps and recoveries. Time below ${esc(zones[0][0])} counts as easy.${estimated ? ` ${estimated} ${estimated === 1 ? SPORT.noun : SPORT.nouns} without zone data counted by avg HR.` : ""}</p>
    </div>
    <div>
      <div class="kv-l">${SPORT.Noun} time per week <span class="muted">(easy / moderate / hard · height = hours)</span></div>
      <div class="weeks-stack">${weeks.map((w, j) => {
        const s = w.k[0] + w.k[1] + w.k[2], running = j === weeks.length - 1;
        return `<div class="ws${running ? " running" : ""}" data-tip-head="Week ${isoWeek(w.mo)}${running ? " · in progress" : ""}" title="${s ? `${SPORT.Noun} time\t${fHours(s)}\n` + w.k.map((m, i) => `${["Easy", "Moderate", "Hard"][i]}\t${fHours(m)} · ${nf((m / s) * 100)} %`).join("\n") : `No ${SPORT.nouns}`}">
          <span class="ws-h">${s ? nf(s / 60, 1) : ""}</span>
          <span class="ws-bal">${s ? w.k.map((m, i) => `<i class="k-${["easy", "moderate", "hard"][i]}" style="height:${(m / maxWeek) * 100}%"></i>`).join("") : ""}</span>
          <span class="ws-l">${running ? "now" : isoWeek(w.mo)}</span></div>`;
      }).join("")}</div>
      <div class="legend">${["easy", "moderate", "hard"].map((k) => `<span class="k-${k}"><span class="dot-int"></span>${CAT_NAME[k]}</span>`).join("")}</div>
    </div>
  </div>`;
}

/* ------------------------------------------------------------ Activities (expandable, with analysis) */
let actOpen = new Set();
const COLUMNS2 = [
  { k: "date", t: "Date", l: true, v: (a) => a.date, f: (a) => `${fWt(a._d)} ${fTM(a._d)}` },
  { k: "type", t: "Sport", l: true, v: (a) => actTypeName(a.type), f: (a) => `<span class="sport-badge">${esc(actTypeName(a.type))}</span>` },
  { k: "name", t: "Name", l: true, cls: "name", v: (a) => a.name || "", f: (a) => esc(a.name || "–") },
  { k: "duration", t: "Time", v: (a) => a.duration_min, f: (a) => esc(a.duration || fHours(a.duration_min)) },
  { k: "km", t: "km", v: (a) => a.distance_km, f: (a) => (isNum(a.distance_km) && a.distance_km > 0 ? nf(a.distance_km, 1) : "–") },
  { k: "elev", t: "Elev", v: (a) => a.elevation_gain, f: (a) => nf(a.elevation_gain) },
  { k: "hr", t: "Avg HR", v: (a) => a.hr_avg, f: (a) => nf(a.hr_avg) },
  { k: "zones", t: "Zones", cls: "zones-sp", v: (a, D) => (lastD ? (zoneMinutes(a, lastD.zones) || { min: [] }).min[0] : null), f: (a, D) => zoneStrip(a, D) || `<span class="muted">–</span>` },
  { k: "load", t: "Load", cls: "secondary", v: (a) => a.training_load, f: (a) => nf(a.training_load) },
];
function renderTable(D) {
  const tab = $("act-table");
  const source = showAllActs ? D.activitiesAll : D.activities;
  if (!source.length) { tab.innerHTML = `<tbody><tr><td class="empty l">no data${D.actError ? ` – ${esc(D.actError)}` : ""}</td></tr></tbody>`; return; }
  const last = source.slice(-15);
  const sp = COLUMNS2.find((s) => s.k === tableSort.key) || COLUMNS2[0];
  last.sort((a, b) => {
    const x = sp.v(a), y = sp.v(b);
    if (x === null || x === undefined) return 1;
    if (y === null || y === undefined) return -1;
    return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "en")) * tableSort.direction;
  });
  const clsOf = (s) => [s.l ? "l" : "", s.cls || ""].filter(Boolean).join(" ");
  const id = (a) => String(a.activity_id || a.date);
  tab.innerHTML = `<thead><tr>${COLUMNS2.map((s) => `<th data-k="${s.k}" scope="col" class="${clsOf(s)}" aria-sort="${s.k === tableSort.key ? (tableSort.direction > 0 ? "ascending" : "descending") : "none"}">${esc(s.t)}${s.k === tableSort.key ? ` <span class="arrow">${tableSort.direction > 0 ? "▲" : "▼"}</span>` : ""}</th>`).join("")}<th class="expand" aria-label="Details"></th></tr></thead>
    <tbody>${last.map((a) => {
      const open = actOpen.has(id(a));
      return `<tr class="row${isFaulty(a) ? " faulty" : ""}${open ? " open" : ""}" data-id="${esc(id(a))}" aria-expanded="${open}" style="--sport: var(${sportColorAct(a.type)})" tabindex="0">
        ${COLUMNS2.map((s) => `<td class="${clsOf(s)}">${s.f(a, D)}</td>`).join("")}<td class="expand" aria-hidden="true"><span>›</span></td></tr>
        <tr class="detail${open ? " open" : ""}"><td colspan="${COLUMNS2.length + 1}">${open ? actDetail(a, D) : ""}</td></tr>`;
    }).join("")}</tbody>`;
  tab.querySelectorAll("th[data-k]").forEach((th) => th.addEventListener("click", () => {
    const k = th.dataset.k;
    tableSort = tableSort.key === k ? { key: k, direction: -tableSort.direction } : { key: k, direction: k === "type" || k === "name" ? 1 : -1 };
    renderTable(D);
  }));
  const toggleRow = (tr) => {
    const i = tr.dataset.id;
    if (actOpen.has(i)) actOpen.delete(i); else actOpen.add(i);
    renderTable(D);
    loadEvaluations(D);
  };
  tab.querySelectorAll("tr.row").forEach((tr) => {
    tr.addEventListener("click", () => toggleRow(tr));
    tr.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleRow(tr); } });
  });
  loadEvaluations(D);
}
function actDetail(a, D) {
  const run = isRun(a.type);
  const ki = actCatInfo(a, D.zones);
  const z = [
    ["Name", esc(a.name || "–")], ["Start", esc(String(a.date).slice(11, 16))],
    ["Pace / speed", paceText(a)], ["Avg / max HR", isNum(a.hr_avg) ? `${nf(a.hr_avg)} / ${nf(a.hr_max)}` : "–"],
    ["Intensity", ki.reason ? `<span title="${esc(ki.reason)}">${esc(CAT_NAME[ki.kat])}</span>` : "–"],
    ["TE aerobic / anaerobic", isNum(a.te_aerobic) ? `${nf(a.te_aerobic, 1)} / ${nf(a.te_anaerobic, 1)}` : "–"], ["Load", nf(a.training_load)],
  ];
  const ratable = (run || isBike(a.type)) && /^\d+$/.test(String(a.activity_id || ""));
  return `<div class="act-det">
    <dl class="det-figures">${z.map(([l, w]) => `<div><dt>${l}</dt><dd>${w}</dd></div>`).join("")}</dl>
    ${run ? zoneStrip(a, D, { large: true }) : ""}
    ${ratable ? `<div class="evaluation" data-act="${esc(a.activity_id)}">${evaluationContent(String(a.activity_id), D)}</div>` : ""}
  </div>`;
}

/* ------------------------------------------------------------ Daily check-in (data/checkins.json via POST /api/checkin)
   Tap a value to set it, tap it again to clear it; saved automatically. Read-only in the phone snapshot. */
const CI_FIELDS = [
  { k: "legs", label: "Legs", lo: 0, hi: 10, ends: ["heavy", "fresh"], good: "high" },
  { k: "motivation", label: "Motivation", lo: 0, hi: 10, ends: ["low", "high"], good: "high" },
  { k: "stress", label: "Stress", lo: 0, hi: 10, ends: ["none", "very high"], good: "low", info: "Life stress: study, job, everything outside training" },
  { k: "rpe", label: "Session effort (RPE)", lo: 1, hi: 10, ends: ["very easy", "maximal"], good: null, info: "How hard today's training felt overall (Borg CR10)" },
  { k: "niggle", label: "Niggle", lo: 0, hi: 10, ends: ["nothing", "severe"], good: "low", info: "Only if something hurts – 0 or empty = all good" },
];
let ciDraft = null, ciTimer = 0;
function ciTone(f, v) {
  if (!isNum(v) || !f.good) return "";
  const bad = f.good === "high" ? 1 - v / 10 : v / 10;
  return bad <= 0.35 ? "good" : bad <= 0.6 ? "warn" : "bad";
}
function renderCheckin(D) {
  const el = $("checkin"), d = D.today, k = key(d), rel = dayRel(d);
  $("ci-date").textContent = rel ? rel : fDate(d, { weekday: "short", day: "numeric", month: "short" });
  if (d > D.realToday) { el.innerHTML = `<p class="muted small">The check-in opens on the day itself.</p>`; $("ci-status").textContent = ""; return; }
  const e = ciDraft && ciDraft.date === k ? ciDraft : { ...(D.checkMap.get(k) || { date: k }) };
  const day = D.planMap.get(k), ro = !!SNAP_URL;
  const fields = CI_FIELDS.map((f) => {
    const v = e[f.k], nums = []; for (let n = f.lo; n <= f.hi; n++) nums.push(n);
    const hint = f.k === "rpe" && day && day.rpe ? `planned ${day.rpe}` : `${f.lo} ${f.ends[0]} · ${f.hi} ${f.ends[1]}`;
    const scale = ro
      ? `<span class="ci-value ${ciTone(f, v)}">${isNum(v) ? v : "–"}</span>`
      : `<div class="ci-scale" role="radiogroup" aria-label="${esc(f.label)} ${f.lo} to ${f.hi}">${nums.map((n) => `<button type="button" role="radio" aria-checked="${v === n}" data-ci="${f.k}" data-v="${n}" class="${v === n ? `on ${ciTone(f, n)}` : ""}">${n}</button>`).join("")}</div>`;
    return `<div class="ci-field${ro ? " ro" : ""}" data-field="${f.k}">
      <div class="ci-head"><span class="ci-label"${f.info ? ` title="${esc(f.info)}"` : ""}>${esc(f.label)}</span><span class="ci-hint">${esc(hint)}</span></div>
      ${scale}
      ${f.k === "niggle" && (isNum(v) && v > 0 || e.niggle_where) ? (ro ? `<span class="ci-where">${esc(e.niggle_where || "")}</span>` : `<input class="ci-text" data-ci-text="niggle_where" maxlength="60" placeholder="Where? (e.g. left calf)" value="${esc(e.niggle_where || "")}">`) : ""}
    </div>`;
  }).join("");
  const note = ro ? (e.note ? `<p class="ci-note-ro">${esc(e.note)}</p>` : "")
    : `<input class="ci-text ci-note" data-ci-text="note" maxlength="300" placeholder="Note (optional) – sleep, how the session went, anything the coach should know" value="${esc(e.note || "")}">`;
  el.innerHTML = `<div class="ci-grid">${fields}</div>${note}${ro ? `<p class="muted small">Read-only here – enter the check-in in the dashboard on your PC.</p>` : ""}`;
  if (!ciDraft || ciDraft.date !== k) $("ci-status").textContent = e.saved ? `saved ${String(e.saved).slice(11, 16)}` : "";
}
async function saveCheckin(entry) {
  const st = $("ci-status");
  st.textContent = "saving …"; st.classList.remove("err");
  let r = null, data = null;
  try {
    r = await fetch("/api/checkin", { method: "POST", headers: { "X-Dashboard": "1", "Content-Type": "application/json" }, body: JSON.stringify(entry), cache: "no-store" });
    data = await r.json();
  } catch { data = { ok: false, error: "Server not reachable" }; }
  if (!data || !data.ok) { st.textContent = `not saved – ${(data && data.error) || `HTTP ${r && r.status}`}`; st.classList.add("err"); return; }
  const list = (lastData.checkins && Array.isArray(lastData.checkins.data) ? lastData.checkins.data : []).filter((c) => c.date !== entry.date);
  if (data.entry) list.push(data.entry);
  lastData.checkins = { ok: true, data: list };
  if (lastD) lastD.checkMap = new Map(list.map((c) => [c.date, c]));
  if (ciDraft && ciDraft.date === entry.date && data.entry) ciDraft.saved = data.entry.saved;
  st.textContent = data.entry ? `saved ${String(data.entry.saved).slice(11, 16)}` : "cleared";
}
function initCheckin() {
  const el = $("checkin");
  const draft = () => {
    const k = key(lastD.today);
    if (!ciDraft || ciDraft.date !== k) ciDraft = { ...(lastD.checkMap.get(k) || { date: k }) };
    return ciDraft;
  };
  const queue = (ms) => { clearTimeout(ciTimer); const e = { ...ciDraft }; ciTimer = setTimeout(() => saveCheckin(e), ms); };
  el.addEventListener("click", (ev) => {
    const b = ev.target.closest("button[data-ci]");
    if (!b || !lastD || SNAP_URL) return;
    const e = draft(), f = b.dataset.ci, v = +b.dataset.v;
    if (e[f] === v) delete e[f]; else e[f] = v;
    if (f === "niggle" && !(e.niggle > 0)) delete e.niggle_where;
    renderCheckin(lastD);
    const again = el.querySelector(`button[data-ci="${f}"][data-v="${v}"]`); if (again) again.focus();
    queue(300);
  });
  el.addEventListener("input", (ev) => {
    const t = ev.target.closest("[data-ci-text]");
    if (!t || !lastD || SNAP_URL) return;
    draft()[t.dataset.ciText] = t.value;
    $("ci-status").textContent = "…";
    queue(900);
  });
}

/* ------------------------------------------------------------ Tooltips: one card style for charts and hover texts
   Hover texts: every element with title="…" shows the dashboard card instead of the browser's box (the title is
   moved to data-tip on first hover). Optional data-tip-head = bold first line; "\n" = new line;
   "key\tvalue" = aligned key/value row. Charts use the same card via Chart.js' external tooltip. */
let tipFor = null, tipPending = null, tipTimer = 0, tipCanvas = null, lastTouch = 0;
function tipRows(lines) {
  return (lines || []).filter((l) => l !== "" && l !== null && l !== undefined).map((l) => {
    const t = String(l);
    if (t.includes("\t")) { const [k, ...v] = t.split("\t"); return `<div class="tip-kv"><span class="tip-k">${esc(k)}</span><span class="tip-v">${esc(v.join(" "))}</span></div>`; }
    return `<div class="tip-line">${esc(t)}</div>`;
  }).join("");
}
function placeTip(el, r, prefer) { // r = anchor rectangle in the viewport
  el.style.transform = "translate(-9999px, 0)";
  const w = el.offsetWidth, h = el.offsetHeight, vw = document.documentElement.clientWidth, vh = window.innerHeight, m = 8, gap = 10;
  let x, y;
  if (prefer === "side") {
    x = r.right + gap; if (x + w > vw - m) x = r.left - gap - w;
    y = r.top + r.height / 2 - h / 2;
  } else {
    x = r.left + r.width / 2 - w / 2;
    y = r.bottom + gap; if (y + h > vh - m && r.top - gap - h > m) y = r.top - gap - h;
  }
  x = Math.max(m, Math.min(x, vw - w - m)); y = Math.max(m, Math.min(y, vh - h - m));
  el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
}
function adoptTitle(el) {
  const t = el.getAttribute("title");
  el.removeAttribute("title");
  if (!t) return;
  el.dataset.tip = t;
  if (el.classList.contains("info") && !el.hasAttribute("aria-label")) el.setAttribute("aria-label", t.replace(/\t/g, " ").replace(/\n/g, ". "));
}
function showTip(el) {
  tipPending = null;
  if (el.hasAttribute("title")) adoptTitle(el);
  const text = el.dataset.tip;
  if (!text || !document.contains(el)) return;
  const t = $("tip"), head = el.dataset.tipHead;
  t.innerHTML = (head ? `<div class="tip-head">${esc(head)}</div>` : "") + tipRows(text.split("\n"));
  t.classList.toggle("compact", !head && text.length <= 48 && !text.includes("\n"));
  t.classList.add("on");
  placeTip(t, el.getBoundingClientRect(), "below");
  el.setAttribute("aria-describedby", "tip");
  tipFor = el;
}
function hideTip() {
  clearTimeout(tipTimer); tipPending = null;
  $("tip").classList.remove("on");
  if (tipFor) { tipFor.removeAttribute("aria-describedby"); tipFor = null; }
}
function hideChartTip() { $("ctip").classList.remove("on"); }
function chartTip({ chart, tooltip: m }) {
  const t = $("ctip");
  if (chart.canvas !== tipCanvas) { if (m.opacity === 0 && t.dataset.chart === chart.canvas.id) hideChartTip(); return; }
  if (m.opacity === 0 || !m.body || !m.body.length) { hideChartTip(); return; }
  const shown = chart.data.datasets.filter((ds) => !/^Band/.test(ds.label || "")).length;
  const [title, ...sub] = (m.title || []).filter(Boolean);
  let html = title ? `<div class="tip-head">${esc(title)}${sub.length ? `<span class="tip-head-sub">${sub.map(esc).join(" · ")}</span>` : ""}</div>` : "";
  html += tipRows(m.beforeBody);
  html += `<div class="tip-body">${m.body.map((b, i) => {
    const [first, ...more] = b.lines.flatMap((l) => String(l).split("\n"));
    const c = m.labelColors[i] || {};
    const bg = c.backgroundColor, bd = c.borderColor;
    const sw = shown > 1 ? `<i class="tip-sw" style="background:${esc(bg)};box-shadow:inset 0 0 0 1px ${esc(bd)}"></i>` : "";
    const cut = String(first ?? "").includes("\t") ? "\t" : String(first ?? "").includes(": ") ? ": " : null;
    const row = cut ? (() => { const k = first.split(cut)[0], v = first.slice(k.length + cut.length);
      return `<div class="tip-row">${sw}<span class="tip-k">${esc(k)}</span><span class="tip-v">${esc(v)}</span></div>`; })()
      : `<div class="tip-row">${sw}<span class="tip-k strong">${esc(first ?? "")}</span></div>`;
    const extra = [...more, ...b.after].filter(Boolean);
    return row + (extra.length ? `<div class="tip-sub${sw ? " indent" : ""}">${extra.map(esc).join("<br>")}</div>` : "");
  }).join("")}</div>`;
  const foot = [...(m.afterBody || []), ...(m.footer || [])].filter(Boolean);
  if (foot.length) html += `<div class="tip-foot">${tipRows(foot)}</div>`;
  t.innerHTML = html;
  t.dataset.chart = chart.canvas.id;
  t.classList.add("on");
  const r = chart.canvas.getBoundingClientRect(), px = r.left + m.caretX, py = r.top + m.caretY;
  const el = m.dataPoints && m.dataPoints[0] && m.dataPoints[0].element, half = el && isNum(el.width) ? el.width / 2 : 4;
  placeTip(t, { left: px - half, right: px + half, top: py, bottom: py, width: 2 * half, height: 0 }, "side");
}
function initTips() {
  const target = (e) => (e.target && e.target.closest ? e.target.closest("[title], [data-tip]") : null);
  const touchy = () => Date.now() - lastTouch < 1000; // ignore the mouse events browsers emulate after a tap
  document.addEventListener("mouseover", (e) => {
    const el = target(e);
    if (touchy()) { if (el && el.hasAttribute("title")) adoptTitle(el); return; }
    if (el && el.hasAttribute("title")) adoptTitle(el); // no browser box
    if (el && (el === tipFor || el === tipPending)) return;
    hideTip();
    if (!el) return;
    tipPending = el;
    tipTimer = setTimeout(() => showTip(el), el.classList.contains("info") ? 80 : 300);
  });
  document.addEventListener("mouseout", (e) => { if (touchy()) return; const el = target(e); if (el && !el.contains(e.relatedTarget)) hideTip(); });
  document.addEventListener("focusin", (e) => { const el = target(e); if (el && e.target === el && el.matches(":focus-visible")) showTip(el); });
  document.addEventListener("focusout", () => { if (!touchy()) hideTip(); });
  document.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse") { hideTip(); return; }
    lastTouch = Date.now();
    const el = target(e); // touch: tap shows, tap elsewhere hides
    if (el && el !== tipFor) { hideTip(); showTip(el); } else hideTip();
  }, true);
  document.addEventListener("pointermove", (e) => {
    const c = e.target && e.target.tagName === "CANVAS" ? e.target : null;
    if (c !== tipCanvas) { tipCanvas = c; if (!c) hideChartTip(); }
  }, { passive: true });
  document.addEventListener("pointerdown", (e) => { tipCanvas = e.target && e.target.tagName === "CANVAS" ? e.target : null; if (!tipCanvas) hideChartTip(); }, { passive: true });
  window.addEventListener("scroll", () => { hideTip(); hideChartTip(); }, { passive: true, capture: true });
  window.addEventListener("blur", () => { hideTip(); hideChartTip(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") { hideTip(); hideChartTip(); } });
}

/* ------------------------------------------------------------ Navigation (active section) */
function headHeight() {
  const h = $("head").getBoundingClientRect().height;
  document.documentElement.style.setProperty("--head-h", `${Math.round(h)}px`);
  return h;
}
function markActive() {
  const targets = ["today", "week", "trends", "activities"];
  const limit = headHeight() + 80;
  let active = targets[0];
  for (const id of targets) { const el = $(id); if (el && el.getBoundingClientRect().top <= limit) active = id; }
  if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) active = targets[targets.length - 1];
  document.querySelectorAll(".jump a").forEach((a) => {
    const an = a.dataset.target === active;
    a.classList.toggle("active", an);
    if (an) a.setAttribute("aria-current", "true"); else a.removeAttribute("aria-current");
  });
}

/* ------------------------------------------------------------ Start */
document.addEventListener("DOMContentLoaded", () => {
  if (typeof Chart === "undefined") document.body.insertAdjacentHTML("afterbegin", '<p class="hint st-red">Chart.js missing (vendor/chart.umd.min.js).</p>');
  else chartBasis();
  $("reload-btn").addEventListener("click", load);
  initDayNav();
  initTips();
  initExercises();
  initCheckin();
  $("sync-btn").addEventListener("click", startSync);
  $("all-act").addEventListener("change", (e) => { showAllActs = e.target.checked; if (lastD) renderTable(lastD); });
  document.querySelectorAll("#last-switcher button").forEach((b) => b.addEventListener("click", () => {
    loadMetric = b.dataset.m;
    try { localStorage.setItem("loadMetric", loadMetric); } catch { /* ignore */ }
    if (lastD) renderLoad(lastD);
  }));
  document.querySelectorAll("#season-switcher button").forEach((b) => b.addEventListener("click", () => {
    seasonRange = b.dataset.z;
    try { localStorage.setItem("seasonRange", seasonRange); } catch { /* ignore */ }
    if (lastD) renderSeason(lastD);
  }));
  const tabs = [...document.querySelectorAll("#trends-tabs [role=tab]")];
  const tabChoice = (b) => {
    trendsTab = b.dataset.tab;
    try { localStorage.setItem("trendsTab", trendsTab); } catch { /* ignore */ }
    if (lastD) renderTrendTabs(lastD);
  };
  tabs.forEach((b, i) => {
    b.addEventListener("click", () => tabChoice(b));
    b.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      const n = tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
      n.focus(); tabChoice(n);
    });
  });
  $("week-days").addEventListener("click", (e) => {
    const b = e.target.closest("button.dc");
    if (!b || !lastD) return;
    weekSelected = weekSelected === b.dataset.day ? null : b.dataset.day;
    renderWeek(lastD);
  });
  $("week-detail").addEventListener("click", (e) => {
    if (e.target.closest("[data-close]") && lastD) { weekSelected = null; renderWeek(lastD); }
  });
  fetchJson("/api/sync").then((st) => { if (st.ok && st.running) { syncUi(true); trackSync(); } });
  setInterval(load, RELOAD_MS);
  setInterval(() => { if (lastD) renderSyncChip(lastD); }, 60 * 1000);
  let rafId = 0;
  const onScroll = () => { if (!rafId) rafId = requestAnimationFrame(() => { rafId = 0; markActive(); }); };
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onScroll);
  if (window.ResizeObserver) new ResizeObserver(headHeight).observe($("head"));
  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  const change = () => { hideTip(); hideChartTip(); updateThemeBtn(); if (typeof Chart !== "undefined") chartBasis(); renderAll(); };
  if (mq.addEventListener) mq.addEventListener("change", change); else if (mq.addListener) mq.addListener(change);
  // light / dark switch: saved per browser; the Claude app may also set data-theme on the page
  const isDark = () => { const t = document.documentElement.getAttribute("data-theme"); return t ? t === "dark" : mq.matches; };
  function updateThemeBtn() {
    const b = $("theme-btn"), dark = isDark(), label = dark ? "Switch to light mode" : "Switch to dark mode";
    b.classList.toggle("is-dark", dark);
    b.setAttribute("aria-label", label);
    b.removeAttribute("title"); b.dataset.tip = label;
  }
  $("theme-btn").addEventListener("click", () => {
    const next = isDark() ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    try { localStorage.setItem("theme", next); } catch { /* ignore */ }
  });
  new MutationObserver(change).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  updateThemeBtn();
  load().then(markActive);
});

/* ------------------------------------------------------------ Chart basics */
function chartBasis() {
  Chart.defaults.font.family = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  Chart.defaults.font.size = 12;
  Chart.defaults.color = css("--muted");
  Chart.defaults.borderColor = css("--grid");
  Chart.defaults.locale = "en-GB";
  Chart.defaults.animation = false;
  Chart.defaults.maintainAspectRatio = false;
  Chart.defaults.plugins.legend.display = false;
  Chart.defaults.plugins.tooltip.enabled = false; // HTML card instead of the canvas box (see chartTip)
  Chart.defaults.plugins.tooltip.external = chartTip;
}
function draw(id, config) {
  if (charts[id]) { charts[id].destroy(); delete charts[id]; }
  const c = $(id);
  if (!c) return;
  charts[id] = new Chart(c, config);
}
function emptyChart(id, text) {
  if (charts[id]) { charts[id].destroy(); delete charts[id]; }
  const c = $(id);
  if (!c) return;
  const ctx = c.getContext("2d");
  const r = c.parentElement.getBoundingClientRect();
  c.width = r.width; c.height = r.height;
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.fillStyle = css("--muted"); ctx.font = "italic 14px system-ui, sans-serif"; ctx.textAlign = "center";
  ctx.fillText(text || "no data", c.width / 2, c.height / 2);
}
// background bands (y ranges), reference lines and highlighted days (x columns)
const bandsPlugin = {
  id: "bands",
  beforeDatasetsDraw(chart, _a, opts) {
    const { ctx, chartArea: ca, scales: { x, y } } = chart;
    if (!y || !opts) return;
    ctx.save();
    if (opts.columns && opts.columns.length && x) {
      const width = (ca.right - ca.left) / Math.max(1, chart.data.labels.length);
      ctx.fillStyle = opts.columnColor;
      for (const i of opts.columns) { const px = x.getPixelForValue(i); ctx.fillRect(px - width / 2, ca.top, width, ca.bottom - ca.top); }
    }
    for (const b of opts.bands || []) {
      const y1 = y.getPixelForValue(Math.min(b.to, y.max)), y2 = y.getPixelForValue(Math.max(b.from, y.min));
      if (y2 <= y1) continue;
      ctx.fillStyle = b.color; ctx.fillRect(ca.left, y1, ca.right - ca.left, y2 - y1);
      if (b.text) { ctx.fillStyle = css("--muted"); ctx.font = "11px system-ui, sans-serif"; ctx.textAlign = "right"; ctx.fillText(b.text, ca.right - 4, y1 + 12); }
    }
    for (const l of opts.lines || []) {
      if (l.y < y.min || l.y > y.max) continue;
      const py = y.getPixelForValue(l.y);
      ctx.strokeStyle = l.color; ctx.lineWidth = 1.5; ctx.setLineDash(l.dash || [5, 4]);
      ctx.beginPath(); ctx.moveTo(ca.left, py); ctx.lineTo(ca.right, py); ctx.stroke(); ctx.setLineDash([]);
      if (l.text) { ctx.fillStyle = css("--ink-2"); ctx.font = "11px system-ui, sans-serif"; ctx.textAlign = l.right ? "right" : "left"; ctx.fillText(l.text, l.right ? ca.right - 4 : ca.left + 4, py - 4); }
    }
    ctx.restore();
  },
  afterDatasetsDraw(chart, _a, opts) { // dashed plan bar (current week)
    const pb = opts && opts.planBar;
    if (!pb || !isNum(pb.value) || pb.value <= 0) return;
    const el = chart.getDatasetMeta(0).data[pb.index];
    if (!el) return;
    const { ctx, scales: { y } } = chart;
    const width = el.width, x0 = el.x - width / 2, yTop = y.getPixelForValue(pb.value), yZero = y.getPixelForValue(0);
    ctx.save();
    ctx.strokeStyle = pb.color; ctx.lineWidth = 1.5; ctx.setLineDash([4, 3]);
    ctx.strokeRect(x0 + 0.75, yTop, width - 1.5, yZero - yTop);
    ctx.setLineDash([]);
    ctx.fillStyle = pb.color; ctx.font = "600 11px system-ui, sans-serif"; ctx.textAlign = "center";
    ctx.fillText("Plan", el.x, yTop - 4);
    ctx.restore();
  },
};

/* ------------------------------------------------------------ Load */
const METRICS = {
  km: { get label() { return SPORT.kmLabel; }, value: (w) => +w.km.toFixed(1), fmt: (v) => `${nf(v, 1)} km`, axis: (v) => nf(v) },
  elev: { get label() { return SPORT.elevLabel; }, value: (w) => Math.round(w.elev), fmt: (v) => `${nf(v)} m`, axis: (v) => nf(v) },
  load: { label: "Training Load", value: (w) => Math.round(w.load), fmt: (v) => `Load ${nf(v)}`, axis: (v) => nf(v) },
};
function weekTotals(D) {
  const firstWeek = addDays(mondayOf(D.today), -7 * 11);
  const weeks = Array.from({ length: 12 }, (_, i) => ({ start: addDays(firstWeek, 7 * i), min: 0, km: 0, elev: 0, load: 0 }));
  for (const a of D.activities) {
    if (!counts(a)) continue;
    const idx = Math.floor(daysBetween(firstWeek, a._d) / 7);
    if (idx < 0 || idx > 11) continue;
    const w = weeks[idx];
    if (isNum(a.duration_min)) w.min += a.duration_min;
    if (SPORT.isMain(a.type) && isNum(a.distance_km)) w.km += a.distance_km;
    if (SPORT.elevOf(a.type) && isNum(a.elevation_gain)) w.elev += a.elevation_gain;
    if (isNum(a.training_load)) w.load += a.training_load;
  }
  return { firstWeek, weeks };
}
function renderLoad(D) {
  document.querySelectorAll("#last-switcher button").forEach((b) => {
    b.setAttribute("aria-pressed", String(b.dataset.m === loadMetric));
    if (b.dataset.m === "km") b.textContent = SPORT.kmLabel;
  });
  if (!D.activities.length) { emptyChart("c-last", "no data"); $("last-info").textContent = ""; return; }
  const { weeks } = weekTotals(D);
  const M = METRICS[loadMetric] || METRICS.km;
  const values = weeks.map(M.value);
  const prior = values.slice(0, 11);
  const avg = prior.reduce((a, b) => a + b, 0) / prior.length;
  const labels = weeks.map((w) => `Wk ${isoWeek(w.start)}`);
  const pw = planWeek(D);
  const planValue = loadMetric === "elev" ? (pw.planElev || null) : null;
  $("last-info").innerHTML = `<b>${esc(M.label)}</b> · this week <b>${esc(M.fmt(values[11]))}</b>${isNum(planValue) ? ` of ${esc(M.fmt(planValue))} planned` : ""} · avg of the previous 11 weeks ${esc(M.fmt(avg))}`;
  const bar = css("--bar"), act = css("--bar-current");
  draw("c-last", {
    type: "bar",
    data: { labels, datasets: [{ label: M.label, data: values, backgroundColor: values.map((_, i) => (i === 11 ? act : bar)), hoverBackgroundColor: values.map((_, i) => (i === 11 ? act : css("--axis"))), borderRadius: 4, borderSkipped: "start", maxBarThickness: 36, categoryPercentage: 0.8 }] },
    options: {
      interaction: { mode: "index", intersect: false },
      scales: {
        x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, autoSkipPadding: 8 } },
        y: { beginAtZero: true, suggestedMax: isNum(planValue) ? planValue * 1.12 : undefined, border: { display: false }, ticks: { callback: M.axis, maxTicksLimit: 5 } },
      },
      plugins: {
        tooltip: { callbacks: {
          title: (items) => { const i = items[0].dataIndex, w = weeks[i]; return `${labels[i]} · ${fTM(w.start)}–${fTM(addDays(w.start, 6))}${i === 11 ? " (in progress)" : ""}`; },
          label: (c) => M.fmt(c.raw),
          afterLabel: (c) => (c.dataIndex === 11 ? (isNum(planValue) ? `planned ${M.fmt(planValue)}` : "") : `${c.raw >= avg ? "+" : "–"}${M.fmt(Math.abs(c.raw - avg)).replace(/^Load /, "")} vs. avg`),
        } },
        bands: { lines: [{ y: avg, color: css("--muted"), text: `Ø ${M.fmt(avg)}`, dash: [3, 3], right: true }], planBar: { index: 11, value: planValue, color: css("--ink-2") } },
      },
    },
    plugins: [bandsPlugin],
  });
}

/* ------------------------------------------------------------ Season (actual + plan per week, stacked by sport) */
let seasonRange = (() => { try { return localStorage.getItem("seasonRange") || "6"; } catch { return "6"; } })();
const SEASON_WINDOW = { 3: [6, 6], 6: [13, 13], 12: [26, 27] }; // weeks back / ahead
const SPORTS = [
  { k: "run", name: "Running", color: "--c-run" },
  { k: "ski_tour", name: "Ski touring", color: "--c-ski_tour" },
  { k: "bike", name: "Bike", color: "--c-bike" },
  { k: "strength", name: "Strength / bouldering", color: "--c-strength" },
  { k: "other", name: "Other", color: "--c-other" },
];
function sportOfAct(t) {
  if (isSkiTour(t)) return "ski_tour";
  if (isRun(t)) return "run";
  if (isBike(t)) return "bike";
  if (/strength|fitness|cardio|hiit|boulder|climb|yoga|pilates|mobility|stretch/i.test(t || "")) return "strength";
  return "other";
}
function sportOfPlan(type) {
  if (type === "race") return SPORT.season;
  if (/run/.test(type || "")) return "run";
  if (type === "ski_tour") return "ski_tour";
  if (type === "bike" || /ride/.test(type || "")) return "bike";
  if (type === "strength" || type === "bouldering") return "strength";
  return null; // rest
}
function hexAlpha(hex, a) {
  const m = String(hex).trim().match(/^#?([0-9a-f]{6})$/i);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}
function volumeRange(u) { // "8–9" -> [8, 9] ; 7 -> [7, 7] ; [10, 11] -> [10, 11]
  if (Array.isArray(u) && u.length === 2 && isNum(+u[0]) && isNum(+u[1])) return [+u[0], +u[1]];
  if (isNum(u)) return [u, u];
  const z = String(u ?? "").replace(",", ".").match(/\d+(\.\d+)?/g);
  if (!z) return null;
  return [+z[0], +(z[1] ?? z[0])];
}
function planDaysBySport(days) { // plan days of a week -> hours per sport
  const s = {};
  for (const t of days) {
    const sp = sportOfPlan(t.type);
    if (!sp || !isNum(t.duration_min)) continue;
    let min = t.duration_min;
    const strength = String(t.details || "").match(/strength\s*(\d+)\s*min/i); // "then strength 30 min"
    if (strength && sp !== "strength" && +strength[1] < min) { min -= +strength[1]; s.strength = (s.strength || 0) + +strength[1] / 60; }
    s[sp] = (s[sp] || 0) + min / 60;
  }
  return s;
}
function seasonData(D) {
  const [back, ahead] = SEASON_WINDOW[seasonRange] || SEASON_WINDOW[6];
  const mo = mondayOf(D.today);
  const first = addDays(mo, -7 * back);
  const n = back + 1 + ahead;
  const sz = (D.plan && D.plan.season) || {};
  const planWeeks = new Map((Array.isArray(sz.weeks) ? sz.weeks : []).filter((w) => w && parseDate(w.start)).map((w) => [key(mondayOf(parseDate(w.start))), w]));
  const weeks = Array.from({ length: n }, (_, i) => {
    const start = addDays(first, 7 * i);
    return { start, idx: i, time: i < back ? "past" : i === back ? "now" : "upcoming", actual: {}, plan: null, actualSum: 0, elev: 0, pw: planWeeks.get(key(start)) || null };
  });
  for (const a of D.activities) {
    if (!counts(a) || !isNum(a.duration_min)) continue;
    const i = Math.floor(daysBetween(first, a._d) / 7);
    if (i < 0 || i > back) continue;
    const sp = sportOfAct(a.type);
    weeks[i].actual[sp] = (weeks[i].actual[sp] || 0) + a.duration_min / 60;
    weeks[i].actualSum += a.duration_min / 60;
    if (SPORT.elevOf(a.type) && isNum(a.elevation_gain)) weeks[i].elev += a.elevation_gain;
  }
  for (const w of weeks) {
    // plan per sport: current plan week from the days (always current), otherwise from season.weeks
    const daysOfWeek = D.planDays.filter((t) => { const d = parseDate(t.date); return d >= w.start && d <= addDays(w.start, 6); });
    let sportH = null, range = null;
    if (daysOfWeek.length) {
      sportH = planDaysBySport(daysOfWeek);
      const wp = D.plan && D.plan.week;
      if (wp && parseDate(wp.start) && key(mondayOf(parseDate(wp.start))) === key(w.start)) range = volumeRange(wp.volume_h);
    }
    if (w.pw) {
      if (!sportH && w.pw.sport_h && typeof w.pw.sport_h === "object") sportH = Object.fromEntries(Object.entries(w.pw.sport_h).filter(([, v]) => isNum(v)));
      if (!range) range = volumeRange(w.pw.volume_h);
    }
    if (sportH) {
      const sum = Object.values(sportH).reduce((a, b) => a + b, 0);
      w.plan = { sport: sportH, sum, range: range || [sum, sum], note: w.pw && w.pw.note, deload: !!(w.pw && w.pw.deload) };
    } else if (range) {
      w.plan = { sport: {}, sum: (range[0] + range[1]) / 2, range, note: w.pw && w.pw.note, deload: !!(w.pw && w.pw.deload) };
    }
  }
  const blocks = (Array.isArray(sz.blocks) ? sz.blocks : []).map((b) => ({ ...b, _from: parseDate(b.from), _to: parseDate(b.to) })).filter((b) => b._from && b._to);
  const blockOf = (d) => blocks.find((b) => d >= b._from && d <= b._to) || null;
  for (const w of weeks) w.block = blockOf(addDays(w.start, 3));
  const races = (D.plan && Array.isArray(D.plan.races) ? D.plan.races : []).map((r) => ({ ...r, _d: parseDate(r.date) })).filter((r) => r._d)
    .map((r) => ({ ...r, i: Math.floor(daysBetween(first, r._d) / 7) })).filter((r) => r.i >= 0 && r.i < n);
  return { weeks, back, ahead, blocks, races, updated: sz.updated || null };
}
let seasonDrawing = null; // referenced directly (not via Chart.js options, which wrap objects in proxies)
const seasonPlugin = {
  id: "season",
  beforeDatasetsDraw(chart) {
    const o = seasonDrawing;
    if (!o || !o.weeks || chart.canvas.id !== "c-season") return;
    const { ctx, chartArea: ca, scales: { x } } = chart;
    const width = (ca.right - ca.left) / Math.max(1, chart.data.labels.length);
    ctx.save();
    // blocks as labelled background bands
    let i = 0;
    const W = o.weeks;
    while (i < W.length) {
      const b = W[i].block;
      if (!b) { i++; continue; }
      let j = i; while (j + 1 < W.length && W[j + 1].block === b) j++;
      const x0 = x.getPixelForValue(i) - width / 2, x1 = x.getPixelForValue(j) + width / 2;
      ctx.fillStyle = o.bandColors[Math.max(0, o.blocks.indexOf(b)) % o.bandColors.length];
      ctx.fillRect(x0, ca.top, x1 - x0, ca.bottom - ca.top);
      ctx.fillStyle = o.muted; ctx.font = "600 11px system-ui, sans-serif"; ctx.textAlign = "left";
      const room = x1 - x0 - 6;
      const name = String(b.name || ""), firstWord = name.split(/[\s&]+/)[0];
      let text = [name, firstWord].find((t) => t && ctx.measureText(t).width < room);
      for (let n = firstWord.length - 1; !text && n >= 3; n--) if (ctx.measureText(firstWord.slice(0, n) + "…").width < room) text = firstWord.slice(0, n) + "…";
      if (text) ctx.fillText(text, x0 + 4, ca.top + 12);
      i = j + 1;
    }
    // divider today (between current and next week)
    const xh = x.getPixelForValue(o.now) + width / 2;
    ctx.strokeStyle = o.ink2; ctx.lineWidth = 1; ctx.setLineDash([2, 3]);
    ctx.beginPath(); ctx.moveTo(xh, ca.top + 16); ctx.lineTo(xh, ca.bottom); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = o.ink2; ctx.font = "11px system-ui, sans-serif"; ctx.textAlign = "left";
    ctx.fillText("Plan →", xh + 4, ca.top + 26);
    ctx.restore();
  },
  afterDatasetsDraw(chart) {
    const o = seasonDrawing;
    if (!o || !o.weeks || chart.canvas.id !== "c-season") return;
    const { ctx, chartArea: ca, scales: { x, y } } = chart;
    const width = Math.min(36, ((ca.right - ca.left) / Math.max(1, chart.data.labels.length)) * 0.72);
    ctx.save();
    o.weeks.forEach((w, i) => {
      const cx = x.getPixelForValue(i);
      if (!w.plan) return;
      if (w.time === "upcoming") { // target volume range as error bar
        const [lo, hi] = w.plan.range;
        if (hi > lo) {
          const y0 = y.getPixelForValue(lo), y1 = y.getPixelForValue(hi);
          ctx.strokeStyle = o.ink2; ctx.lineWidth = 1.2;
          ctx.beginPath(); ctx.moveTo(cx, y0); ctx.lineTo(cx, y1); ctx.moveTo(cx - 4, y0); ctx.lineTo(cx + 4, y0); ctx.moveTo(cx - 4, y1); ctx.lineTo(cx + 4, y1); ctx.stroke();
        }
      } else if (w.time === "now") { // dashed plan frame
        const yt = y.getPixelForValue(w.plan.sum), y0 = y.getPixelForValue(0);
        ctx.strokeStyle = o.ink2; ctx.lineWidth = 1.5; ctx.setLineDash([4, 3]);
        ctx.strokeRect(cx - width / 2 + 0.75, yt, width - 1.5, y0 - yt); ctx.setLineDash([]);
        ctx.fillStyle = o.ink2; ctx.font = "600 11px system-ui, sans-serif"; ctx.textAlign = "center";
        ctx.fillText("Plan", cx, yt - 4);
      } else { // past week with plan: target marker
        const ys = y.getPixelForValue(w.plan.sum);
        ctx.strokeStyle = o.ink; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(cx - width / 2 - 3, ys); ctx.lineTo(cx + width / 2 + 3, ys); ctx.stroke();
      }
      if (w.plan.deload) {
        const top = Math.max(w.plan.range[1], w.plan.sum, w.actualSum);
        ctx.fillStyle = o.muted; ctx.font = "10px system-ui, sans-serif"; ctx.textAlign = "center";
        ctx.fillText("Recov.", cx, y.getPixelForValue(top) - (w.time === "now" ? 16 : 6));
      }
    });
    for (const r of o.races) { // races as flags
      const cx = x.getPixelForValue(r.i);
      ctx.strokeStyle = o.raceColor; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(cx, ca.bottom); ctx.lineTo(cx, ca.top + 30); ctx.stroke();
      ctx.fillStyle = o.raceColor; ctx.font = "600 11px system-ui, sans-serif"; ctx.textAlign = "right";
      const name = String(r.name || "Race").replace(/\s*\(.*\)\s*/, "");
      ctx.fillText(`${r.prio ? r.prio + " · " : ""}${name.length > 22 ? name.slice(0, 21) + "…" : name}`, cx - 3, ca.top + 40);
    }
    ctx.restore();
  },
};
function renderSeason(D) {
  SPORTS.sort((a, b) => (b.k === SPORT.season) - (a.k === SPORT.season)); // main sport at the bottom of the stack
  document.querySelectorAll("#season-switcher button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.z === seasonRange)));
  const S = seasonData(D);
  const { weeks } = S;
  const labels = weeks.map((w) => `Wk ${isoWeek(w.start)}`);
  const colors = Object.fromEntries(SPORTS.map((s) => [s.k, css(s.color)]));
  const datasets = [];
  for (const s of SPORTS) {
    datasets.push({ label: s.name, _sport: s.k, _art: "actual", stack: "w", data: weeks.map((w) => (w.time === "upcoming" ? null : +((w.actual[s.k] || 0).toFixed(2)) || null)), backgroundColor: colors[s.k], borderRadius: 2, maxBarThickness: 36, categoryPercentage: 0.8 });
  }
  for (const s of SPORTS) {
    datasets.push({ label: `${s.name} (planned)`, _sport: s.k, _art: "plan", stack: "w", data: weeks.map((w) => (w.time === "upcoming" && w.plan ? +((w.plan.sport[s.k] || 0).toFixed(2)) || null : null)), backgroundColor: hexAlpha(colors[s.k], 0.32), borderColor: hexAlpha(colors[s.k], 0.75), borderWidth: 1, borderRadius: 2, maxBarThickness: 36, categoryPercentage: 0.8 });
  }
  const past = weeks.filter((w) => w.time === "past");
  const last4 = past.slice(-4), next4 = weeks.filter((w) => w.time === "upcoming" && w.plan).slice(0, 4);
  const meanOf = (arr, f) => (arr.length ? arr.reduce((a, w) => a + f(w), 0) / arr.length : null);
  const actualAvg = meanOf(last4, (w) => w.actualSum), planAvg = meanOf(next4, (w) => w.plan.sum);
  const now = weeks[S.back];
  const withPlan = past.filter((w) => w.plan);
  const due = withPlan.length ? ` · target met in ${withPlan.filter((w) => w.actualSum >= w.plan.range[0] * 0.9).length} of ${withPlan.length} planned weeks` : "";
  $("season-info").innerHTML = `Avg last 4 weeks <b>${esc(nf(actualAvg, 1))} h</b>`
    + (isNum(planAvg) ? ` · avg next 4 weeks planned <b>${esc(nf(planAvg, 1))} h</b>` : " · no plan for the coming weeks yet")
    + ` · this week <b>${esc(nf(now.actualSum, 1))} h</b>${now.plan ? ` of ${esc(nf(now.plan.sum, 1))} h` : ""}${due}`;
  $("legend-season").innerHTML = SPORTS.map((s) => `<span><span class="dot-int" style="background:${esc(colors[s.k])}"></span>${esc(s.name)}</span>`).join("")
    + `<span><span class="dot-int pale"></span>pale = planned (error bar = target range)</span><span><span class="due-dash"></span>target of past weeks</span>`
    + (S.updated ? `<span class="muted">season plan updated ${esc(fTM(parseDate(S.updated)))}</span>` : "");
  const maxY = Math.max(4, ...weeks.map((w) => Math.max(w.actualSum, w.plan ? Math.max(w.plan.sum, w.plan.range[1]) : 0))) * 1.22;
  const bandBasis = [css("--c-easy"), css("--c-moderate"), css("--c-hard"), css("--c-ski_tour")];
  seasonDrawing = { weeks, blocks: S.blocks, races: S.races, now: S.back, ink: css("--ink"), ink2: css("--ink-2"), muted: css("--muted"), raceColor: css("--c-races-a"), bandColors: bandBasis.map((f) => hexAlpha(f, 0.08)) };
  draw("c-season", {
    type: "bar",
    data: { labels, datasets },
    options: {
      interaction: { mode: "index", intersect: false },
      scales: {
        x: { stacked: true, grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, autoSkipPadding: 10, font: (c) => (c.index === S.back ? { weight: "700" } : {}) } },
        y: { stacked: true, beginAtZero: true, suggestedMax: maxY, border: { display: false }, ticks: { callback: (v) => `${nf(v)} h`, maxTicksLimit: 6 } },
      },
      plugins: {
        tooltip: {
          filter: (item) => isNum(item.raw) && item.raw > 0,
          callbacks: {
            title: (items) => {
              if (!items.length) return "";
              const w = weeks[items[0].dataIndex];
              const sub = [w.time === "now" ? "in progress" : w.time === "upcoming" ? "planned" : "", w.block ? w.block.name : "", w.plan && w.plan.deload ? "deload week" : ""].filter(Boolean).join(" · ");
              return [`${labels[w.idx]} · ${fTM(w.start)}–${fTM(addDays(w.start, 6))}`, sub];
            },
            label: (c) => {
              const w = weeks[c.dataIndex], sp = c.dataset._sport, name = c.dataset.label.replace(" (planned)", "");
              const plan = w.time === "now" && w.plan ? w.plan.sport[sp] || 0 : 0;
              return `${name}\t${fHours(c.raw * 60)}${plan > 0 ? ` of ${fHours(plan * 60)}` : ""}`;
            },
            footer: (items) => {
              if (!items.length) return [];
              const w = weeks[items[0].dataIndex], z = [];
              const rangeText = w.plan ? (([lo, hi]) => `${lo === hi ? nf(lo, 1) : `${nf(lo, 1)}–${nf(hi, 1)}`} h`)(w.plan.range) : "";
              if (w.time === "upcoming") {
                if (w.plan) { z.push(`Total planned\t${fHours(w.plan.sum * 60)}`); z.push(`Target\t${rangeText}`); } else z.push("Not planned yet");
              } else {
                z.push(`Total\t${fHours(w.actualSum * 60)}${w.time === "now" && w.plan ? ` of ${fHours(w.plan.sum * 60)}` : ""}`);
                if (w.elev) z.push(`${SPORT.elevLabel}\t${nf(w.elev)} m`);
                if (w.plan) z.push(`Target\t${rangeText}`);
                if (w.time === "now" && w.plan) {
                  const open = SPORTS.filter((s) => w.plan.sport[s.k] > 0 && !(w.actual[s.k] > 0)).map((s) => `${s.name} ${fHours(w.plan.sport[s.k] * 60)}`);
                  if (open.length) z.push(`Not started yet\t${open.join(", ")}`);
                }
              }
              if (w.plan && w.plan.note) z.push(w.plan.note);
              return z;
            },
          },
        },
      },
    },
    plugins: [seasonPlugin],
  });
}

/* ------------------------------------------------------------ Recovery trends */
const TREND_IDS = ["c-hrv", "c-rhr", "c-sleep"];
const hoverSync = { // shared time axis: hovering one chart highlights the same day in all
  id: "hoverSync",
  afterEvent(chart, args) {
    if (!TREND_IDS.includes(chart.canvas.id)) return;
    const e = args.event;
    const others = TREND_IDS.filter((i) => i !== chart.canvas.id).map((i) => charts[i]).filter(Boolean);
    if (e.type === "mouseout") { others.forEach((c) => { c.setActiveElements([]); c.tooltip.setActiveElements([], { x: 0, y: 0 }); c.update("none"); }); return; }
    if (e.type !== "mousemove") return;
    const act = chart.getActiveElements();
    if (!act.length) return;
    const idx = act[0].index;
    others.forEach((c) => {
      const els = c.data.datasets.map((ds, di) => ({ datasetIndex: di, index: idx })).filter((x) => isNum(c.data.datasets[x.datasetIndex].data[idx]));
      c.setActiveElements(els);
      c.tooltip.setActiveElements(els, { x: c.scales.x.getPixelForValue(idx), y: c.chartArea.top + 10 });
      c.update("none");
    });
  },
};
function renderTrends(D) {
  const days = [];
  for (let i = 55; i >= 0; i--) days.push(addDays(D.today, -i));
  const series = (field) => days.map((d) => { const v = (D.dayMap.get(key(d)) || {})[field]; return isNum(v) ? v : null; });
  const labels = days.map(fShort);
  const limit = D.readiness.rhrLimit, rhrBase = D.readiness.rhrBase;
  const crit = css("--crit"), columnColor = css("--crit-bg");
  const yWidth = (s) => { s.width = 40; };
  const opt = (unit, d, bottom, plugins) => ({
    interaction: { mode: "index", intersect: false },
    layout: { padding: { right: 4 } },
    scales: {
      x: { grid: { display: false }, ticks: { display: bottom, maxRotation: 0, autoSkip: true, maxTicksLimit: 8, callback: (v, i) => fTM(days[i]) }, border: { display: bottom } },
      y: { border: { display: false }, grace: "6%", afterFit: yWidth, ticks: { maxTicksLimit: 4, callback: (v) => nf(v, d) } },
    },
    plugins: { tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${c.raw === null ? "–" : nf(c.raw, d)} ${unit}` } }, ...plugins },
  });
  const line = (data, color, extra = {}) => ({ data: data, borderColor: color, backgroundColor: color, borderWidth: 2, pointRadius: 2, pointHoverRadius: 5, tension: 0.25, spanGaps: false, ...extra });
  const dotColors = (data, bad, normal) => data.map((v, i) => (isNum(v) && bad(v, i) ? crit : normal));
  const dotSizes = (data, bad) => data.map((v, i) => (isNum(v) && bad(v, i) ? 4 : 2));
  const indices = (data, bad) => data.map((v, i) => (isNum(v) && bad(v, i) ? i : -1)).filter((i) => i >= 0);

  const hrv = series("hrv_night"), hrvWk = series("hrv_week");
  const bands = days.map((d) => hrvBandOn(D, d).band);
  const bandLo = bands.map((x) => x[0]), bandHi = bands.map((x) => x[1]);
  const hrvBad = (v, i) => v < bandLo[i];
  const blue = css("--c-easy");
  if (!hrv.some(isNum)) emptyChart("c-hrv");
  else draw("c-hrv", {
    type: "line",
    data: { labels, datasets: [
      line(hrv, blue, { label: "HRV night", pointBackgroundColor: dotColors(hrv, hrvBad, blue), pointBorderColor: dotColors(hrv, hrvBad, blue), pointRadius: dotSizes(hrv, hrvBad) }),
      line(hrvWk, css("--ink-2"), { label: "7-day avg", pointRadius: 0, borderWidth: 1.5, borderDash: [4, 3] }),
      { label: "Band low", data: bandLo, borderWidth: 0, pointRadius: 0, pointHoverRadius: 0, fill: false, stepped: true, order: 9 },
      { label: "Band high", data: bandHi, borderWidth: 0, pointRadius: 0, pointHoverRadius: 0, fill: "-1", backgroundColor: css("--band"), stepped: true, order: 9 },
    ] },
    options: (() => {
      const o = opt("ms", 0, false, { bands: { columns: indices(hrv, hrvBad), columnColor } });
      o.plugins.tooltip.filter = (item) => !/^Band/.test(item.dataset.label) || item.dataset.label === "Band low";
      o.plugins.tooltip.callbacks.label = (c) => c.dataset.label === "Band low" ? `Band: ${nf(bandLo[c.dataIndex])}–${nf(bandHi[c.dataIndex])} ms` : `${c.dataset.label}: ${c.raw === null ? "–" : nf(c.raw)} ms`;
      o.scales.y.suggestedMin = Math.min(...bandLo) - 10; o.scales.y.suggestedMax = Math.max(...bandHi) + 5;
      return o;
    })(),
    plugins: [bandsPlugin, hoverSync],
  });

  const rhr = series("resting_hr");
  const rhrBad = (v) => v > limit;
  const rhrColor = css("--ink-2");
  if (!rhr.some(isNum)) emptyChart("c-rhr");
  else draw("c-rhr", {
    type: "line",
    data: { labels, datasets: [line(rhr, rhrColor, { label: "Resting HR", pointBackgroundColor: dotColors(rhr, rhrBad, rhrColor), pointBorderColor: dotColors(rhr, rhrBad, rhrColor), pointRadius: dotSizes(rhr, rhrBad) })] },
    options: (() => {
      const o = opt("bpm", 0, false, { bands: { columns: indices(rhr, rhrBad), columnColor, lines: [
        ...(isNum(rhrBase) ? [{ y: rhrBase, color: css("--axis"), text: `Baseline ${rhrBase}`, dash: [2, 3] }] : []),
        { y: limit, color: crit, text: `limit ${limit}`, right: true },
      ] } });
      o.scales.y.suggestedMax = limit + 2;
      return o;
    })(),
    plugins: [bandsPlugin, hoverSync],
  });

  const sleep = series("sleep_h");
  if (!sleep.some(isNum)) emptyChart("c-sleep");
  else draw("c-sleep", {
    type: "bar",
    data: { labels, datasets: [{ label: "Sleep", data: sleep, backgroundColor: sleep.map((v) => (isNum(v) && v < 6.5 ? css("--c-moderate") : css("--bar"))), borderRadius: 2, borderSkipped: "start", categoryPercentage: 0.85, barPercentage: 0.9 }] },
    options: (() => {
      const o = opt("h", 1, true, { bands: { lines: [{ y: 7, color: css("--muted"), text: "7 h", dash: [2, 3] }] } });
      o.scales.y.beginAtZero = true; o.scales.y.suggestedMax = 10;
      o.scales.y.ticks = { maxTicksLimit: 4, stepSize: 2, callback: (v) => nf(v) };
      return o;
    })(),
    plugins: [bandsPlugin, hoverSync],
  });
}

/* ------------------------------------------------------------ Table */
function paceSec(p) { const m = String(p || "").match(/^(\d+):(\d{2})$/); return m ? +m[1] * 60 + +m[2] : null; }
const paceText = (a) => (a.pace_min_km && (isRun(a.type) || /walk|hik/.test(a.type)) ? `${esc(a.pace_min_km)} /km` : isNum(a.kmh) ? `${nf(a.kmh, 1)} km/h` : "–");
// pace / speed text for an activity
/* ------------------------------------------------------------ Footer */
function renderFooter(D) { // only a warning for missing files
  const st = D.status;
  const missingFiles = st && st.files ? Object.entries(st.files).filter(([, v]) => !v.exists).map(([n]) => n) : [];
  $("footer").innerHTML = missingFiles.length ? `<div class="hint st-red">File missing: ${missingFiles.map(esc).join(", ")}</div>` : "";
}


/* ------------------------------------------------------------ Fitness / fatigue / form (all sports, from Garmin load) */
const PMC_CTL = 42, PMC_ATL = 7, PMC_FORECAST = 7;
function formZone(tsb, ctl) {
  if (!isNum(tsb) || !isNum(ctl) || ctl <= 0) return { k: "neutral", t: "–" };
  const p = (tsb / ctl) * 100;
  if (p > 20) return { k: "transition", t: "very rested (losing fitness possible)", p };
  if (p > 5) return { k: "fresh", t: "fresh", p };
  if (p >= -10) return { k: "neutral", t: "neutral", p };
  if (p >= -30) return { k: "optimal", t: "productive (training stimulus)", p };
  return { k: "risk", t: "high fatigue", p };
}
function computePmc(D) {
  if (!D.activities.length) return null;
  const h = D.realToday, view = D.today;
  const load = new Map();
  for (const a of D.activities) if (counts(a) && isNum(a.training_load)) load.set(a.day, (load.get(a.day) || 0) + a.training_load);
  // load per minute by sport and intensity from the last 8 weeks (for the forecast of planned days)
  const since = addDays(h, -56), rates = {};
  for (const a of D.activities) {
    if (a._d < since || !counts(a) || !isNum(a.training_load) || !isNum(a.duration_min) || a.duration_min <= 0) continue;
    const sp = sportOfAct(a.type), kat = actCat(a, D.zones) === "easy" ? "easy" : "hard";
    for (const k of [`${sp}|${kat}`, sp, "all"]) { rates[k] = rates[k] || { l: 0, m: 0 }; rates[k].l += a.training_load; rates[k].m += a.duration_min; }
  }
  const rate = (sp, kat) => { for (const k of [`${sp}|${kat}`, sp, "all"]) if (rates[k] && rates[k].m > 30) return rates[k].l / rates[k].m; return 1.5; };
  const planned = (d) => {
    const t = D.planMap.get(key(d));
    if (!t || t.type === "rest" || !isNum(t.duration_min)) return 0;
    const sp = sportOfPlan(t.type) || "other";
    return t.duration_min * rate(sp, planKat(t) === "hard" ? "hard" : "easy");
  };
  const start = D.activities[0]._d, end = addDays(view > h ? view : h, PMC_FORECAST);
  const days = [], ctl = [], atl = [], tsb = [], tl = [];
  let c = 0, a = 0, iToday = -1, iNow = -1;
  for (let d = new Date(start); d <= end; d = addDays(d, 1)) {
    const k = key(d);
    const future = d > h || (k === key(h) && !load.has(k));
    const L = future ? planned(d) : load.get(k) || 0;
    tsb.push(c - a); // form in the morning = state of the previous day
    c += (L - c) / PMC_CTL; a += (L - a) / PMC_ATL;
    days.push(new Date(d)); ctl.push(c); atl.push(a); tl.push(L);
    if (k === key(view)) iToday = days.length - 1;
    if (k === key(h)) iNow = days.length - 1;
  }
  if (iToday < 0) return null; // shown day before the first activity
  const i = iToday;
  const ramp = i >= 7 ? ctl[i] - ctl[i - 7] : null;
  return { days, ctl, atl, tsb, load: tl, iToday: i, iNow, ramp, zone: formZone(tsb[i], ctl[i - 1] || ctl[i]), early_phase: daysBetween(start, view) < 42 };
}

function renderPmc(D) {
  const P = D.pmc, el = $("pmc-kpis");
  if (!P) { el.innerHTML = `<p class="empty">no data</p>`; emptyChart("c-pmc"); emptyChart("c-form"); return; }
  const i = P.iToday, iNow = P.iNow, n = Math.min(P.days.length, i + PMC_FORECAST + 1);
  const fmt = (v) => (isNum(v) ? nf(v) : "–");
  const tsbI = P.tsb[i], z = P.zone;
  const end = n - 1, showForecast = i >= iNow;
  el.innerHTML = `
    <div class="kv"><span class="kv-w">${fmt(P.ctl[i])}</span><span class="kv-l">Fitness ${info("Chronic load: rolling average of the daily Garmin load over 42 days (all sports). Rises slowly when you train regularly.")}</span></div>
    <div class="kv"><span class="kv-w">${fmt(P.atl[i])}</span><span class="kv-l">Fatigue ${info("Acute load: rolling average over 7 days. Reacts quickly to hard days.")}</span></div>
    <div class="kv"><span class="kv-w form-${z.k}">${isNum(tsbI) ? (tsbI > 0 ? "+" : tsbI < 0 ? "−" : "") + nf(Math.abs(tsbI)) : "–"}</span><span class="kv-l">Form · ${esc(z.t)} ${info("Form = fitness minus fatigue (as of this morning). Ranges in % of fitness after Friel: above +20 % very rested, +5 to +20 % fresh, −10 to +5 % neutral, −10 to −30 % productive, below −30 % high fatigue. Aim for fresh before races. The same information as acute : chronic load – −30 % form equals a ratio of 1.3.")}</span></div>
    <div class="kv"><span class="kv-w">${isNum(P.ramp) ? (P.ramp >= 0 ? "+" : "−") + nf(Math.abs(P.ramp), 1) : "–"}</span><span class="kv-l">Fitness / week ${info("Change in fitness over the last 7 days (ramp rate). Fast increases over a longer period raise the risk of overload – useful context instead of fixed thresholds.")}</span></div>
    ${showForecast ? `<div class="kv forecast"><span class="kv-w">${fmt(P.ctl[end])} <small>/</small> <span class="form-${formZone(P.tsb[end], P.ctl[end - 1]).k}">${(P.tsb[end] >= 0 ? "+" : "−") + nf(Math.abs(P.tsb[end]))}</span></span><span class="kv-l">in 7 days per plan ${info("Forecast from the week plan: planned duration × typical load per minute for the sport and intensity (last 8 weeks).")}</span></div>` : ""}`;
  const from = Math.max(0, i - 83);
  const idx = []; for (let k = from; k < n; k++) idx.push(k);
  const labels = idx.map((k) => fTM(P.days[k]));
  const fut = (ctx) => (idx[ctx.p1DataIndex] > iNow ? [4, 3] : undefined);
  const iRel = i - from;
  draw("c-pmc", {
    type: "line",
    data: { labels, datasets: [
      { label: "Fitness", data: idx.map((k) => +P.ctl[k].toFixed(1)), borderColor: css("--ink"), backgroundColor: css("--ink"), borderWidth: 2, pointRadius: 0, tension: 0.25, segment: { borderDash: fut } },
      { label: "Fatigue", data: idx.map((k) => +P.atl[k].toFixed(1)), borderColor: css("--c-moderate"), backgroundColor: css("--c-moderate"), borderWidth: 1.5, pointRadius: 0, tension: 0.25, segment: { borderDash: fut } },
      { type: "bar", label: "Load", data: idx.map((k) => Math.round(P.load[k])), backgroundColor: idx.map((k) => (k > iNow ? hexAlpha(css("--axis"), 0.45) : css("--bar"))), yAxisID: "y2", barPercentage: 0.9, categoryPercentage: 1, order: 9 },
    ] },
    options: {
      interaction: { mode: "index", intersect: false },
      scales: {
        x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 8 } },
        y: { beginAtZero: true, border: { display: false }, ticks: { maxTicksLimit: 5 } },
        y2: { position: "right", beginAtZero: true, display: false, suggestedMax: Math.max(...idx.map((k) => P.load[k])) * 2.5 },
      },
      plugins: {
        legend: { display: true, position: "top", align: "end", labels: { boxWidth: 10, boxHeight: 2, font: { size: 11 } } },
        tooltip: { callbacks: { title: (it) => `${fShort(P.days[idx[it[0].dataIndex]])}${idx[it[0].dataIndex] > iNow ? " · forecast" : ""}`, label: (c) => `${c.dataset.label}: ${nf(c.raw)}` } },
        bands: { lines: [] },
      },
    },
    plugins: [todayLine(iRel)],
  });
  const tsbP = idx.map((k) => { const c = P.ctl[k - 1] || P.ctl[k]; return c > 0 ? +((P.tsb[k] / c) * 100).toFixed(1) : null; });
  const color = (v, k) => {
    const zz = formZone(v, 100).k;
    const f = { transition: css("--c-easy"), fresh: css("--c-easy"), neutral: css("--axis"), optimal: css("--good"), risk: css("--crit") }[zz];
    return k > iNow ? hexAlpha(f, 0.4) : f;
  };
  draw("c-form", {
    type: "bar",
    data: { labels, datasets: [{ label: "Form", data: tsbP, backgroundColor: tsbP.map((v, j) => color(v, idx[j])), borderRadius: 1, barPercentage: 1, categoryPercentage: 0.9 }] },
    options: {
      scales: {
        x: { grid: { display: false }, ticks: { display: false }, border: { display: false } },
        y: { border: { display: false }, suggestedMin: -40, suggestedMax: 25, ticks: { maxTicksLimit: 4, callback: (v) => `${v > 0 ? "+" : ""}${v} %` } },
      },
      plugins: {
        tooltip: { callbacks: { title: (it) => fShort(P.days[idx[it[0].dataIndex]]), label: (c) => `Form ${c.raw > 0 ? "+" : ""}${nf(c.raw)} % of fitness · ${formZone(c.raw, 100).t}` } },
        bands: { bands: [{ from: -30, to: -10, color: hexAlpha(css("--good"), 0.08), text: "productive" }, { from: 5, to: 20, color: hexAlpha(css("--c-easy"), 0.07), text: "fresh" }] },
      },
    },
    plugins: [bandsPlugin, todayLine(iRel)],
  });
}
function todayLine(i) {
  return {
    id: "todayLine",
    afterDatasetsDraw(chart) {
      const { ctx, chartArea: ca, scales: { x } } = chart;
      if (i < 0) return;
      const px = x.getPixelForValue(i) + ((ca.right - ca.left) / chart.data.labels.length) / 2;
      ctx.save(); ctx.strokeStyle = css("--ink-2"); ctx.lineWidth = 1; ctx.setLineDash([2, 3]);
      ctx.beginPath(); ctx.moveTo(px, ca.top); ctx.lineTo(px, ca.bottom); ctx.stroke(); ctx.restore();
    },
  };
}

/* ------------------------------------------------------------ Progress (interval sessions over the season) */
let progressData = null, progressTimer = null;
function renderProgress(D) {
  const el = $("progress-content");
  if (!progressData) {
    el.innerHTML = `<p class="loading-text">Loading …</p>`;
    fetchJson("/api/progress").then((r) => { progressData = r; if (trendsTab === "progress") renderProgress(lastD || D); });
    return;
  }
  const r = progressData;
  if (!r.ok) { el.innerHTML = `<p class="empty">${esc(r.error || "not available")}</p>`; return; }
  if (SPORT.key === "cycling") { renderProgressRide(r, D); return; }
  clearTimeout(progressTimer);
  if (r.open > 0) progressTimer = setTimeout(() => { progressData = null; if (trendsTab === "progress" && lastD) renderProgress(lastD); }, 5000);
  const uphill = r.sessions.filter((e) => e.uphill), flat = r.sessions.filter((e) => !e.uphill);
  const delta = (arr, f, higherIsBetter) => {
    const w = arr.map(f).filter(isNum);
    if (w.length < 2) return "";
    const d = w[w.length - 1] - w[0], good = d === 0 ? null : (d > 0) === higherIsBetter;
    const a0 = arr[0], a1 = arr[arr.length - 1];
    const differs = isNum(a0.time_s) && isNum(a1.time_s) && Math.abs(a0.time_s - a1.time_s) > 20;
    return `<span class="${good === null ? "" : good ? "better" : "worse"}">${d >= 0 ? "+" : "−"}${higherIsBetter ? nf(Math.abs(d)) : fPace(Math.abs(d))}</span> since ${esc(fTM(parseDate(a0.date)))}`
      + (differs ? `<br><span class="muted" title="Shorter reps usually allow a little more output – not a like-for-like comparison">${fDurationS(a0.time_s)} vs ${fDurationS(a1.time_s)} reps</span>` : "");
  };
  const last = (arr) => arr[arr.length - 1];
  el.innerHTML = `
    ${r.open ? `<p class="hint">${r.open} of ${r.total} runs are still being analysed – the view updates itself.</p>` : ""}
    <div class="pmc-kpis">
      <div class="kv"><span class="kv-w">${uphill.length ? nf(last(uphill).vam) : "–"}</span><span class="kv-l">VAM avg, last uphill session <small>m/h</small><br>${delta(uphill, (e) => e.vam, true)}</span></div>
      <div class="kv"><span class="kv-w">${uphill.length ? fPace(last(uphill).gap_s) : "–"}</span><span class="kv-l">GAP avg uphill <small>/km</small><br>${delta(uphill, (e) => e.gap_s, false)}</span></div>
      <div class="kv"><span class="kv-w">${flat.length ? fPace(last(flat).gap_s) : "–"}</span><span class="kv-l">GAP avg flat intervals <small>/km</small><br>${flat.length ? delta(flat, (e) => e.gap_s, false) : "none yet"}</span></div>
      <div class="kv"><span class="kv-w">${nf(r.sessions.length)}</span><span class="kv-l">Interval sessions<br>last ${nf(Math.round(r.days / 30))} months</span></div>
    </div>
    ${r.sessions.length ? `<div class="prog-grid">
      <figure class="chart"><figcaption>Uphill: VAM avg of the reps <span class="muted">m/h · dot size = rep length · ★ = test</span></figcaption><div class="chart-h"><canvas id="c-prog-vam" role="img" aria-label="VAM trend uphill"></canvas></div></figure>
      <figure class="chart"><figcaption>GAP avg of the reps <span class="muted">min/km (Minetti) · higher = faster</span></figcaption><div class="chart-h"><canvas id="c-prog-gap" role="img" aria-label="GAP trend"></canvas></div></figure>
    </div>
    <details class="more"><summary>All interval sessions (${r.sessions.length})</summary>
      <div class="table-wrap"><table class="table mini"><thead><tr><th class="l">Date</th><th class="l">Name</th><th>Reps</th><th>Grade</th><th>VAM avg</th><th>GAP avg</th><th>Pace avg</th><th>Avg HR</th><th>HR end</th><th title="2nd half vs. 1st half">Trend</th></tr></thead>
      <tbody>${r.sessions.slice().reverse().map((e) => `<tr><td class="l">${esc(fShort(parseDate(e.date)))}</td><td class="l">${e.test ? "★ " : ""}${esc(e.name)}</td><td>${e.n} × ${fDurationS(e.time_s)}</td>
        <td>${nf(e.grade_pct, 1)} %</td><td>${e.uphill ? nf(e.vam) : "–"}</td><td><b>${fPace(e.gap_s)}</b></td><td>${fPace(e.pace_s)}</td><td>${nf(e.hr_avg)}</td><td>${nf(e.hr_end)}</td><td>${fPct(e.change_pct)}</td></tr>`).join("")}</tbody></table></div>
      <p class="footnote">Detected: workouts with repetitions and – without a workout – at least three uphill laps of ≥ 8 %. Different rep lengths are only partly comparable (shorter = usually a little faster).</p>
    </details>` : `<p class="empty">No interval sessions found in this period yet.</p>`}`;
  if (!r.sessions.length) return;
  const dot = (e) => Math.max(3, Math.min(9, (e.time_s || 180) / 40));
  // y axis with a minimum span, so small changes are not blown up into steep lines
  const minSpan = (values, range) => {
    const v = values.filter(isNum);
    if (!v.length) return {};
    const lo = Math.min(...v), hi = Math.max(...v), mid = (lo + hi) / 2, half = Math.max(range, (hi - lo) * 1.3) / 2;
    const step = range >= 100 ? 100 : 15; // nice ticks: 100 m/h or 0:15 min/km
    return { min: Math.floor((mid - half) / step) * step, max: Math.ceil((mid + half) / step) * step, ticks: { stepSize: step } };
  };
  const tip = (arr) => ({ callbacks: {
    title: (it) => { const e = arr[it[0].dataIndex]; return `${fShort(parseDate(e.date))} · ${e.name}`; },
    label: (c) => { const e = arr[c.dataIndex]; return [`${e.n} × ${fDurationS(e.time_s)} · ${nf(e.grade_pct, 1)} %`, `VAM ${nf(e.vam)} · GAP ${fPace(e.gap_s)} · pace ${fPace(e.pace_s)}`, `avg HR ${nf(e.hr_avg)} · end ${nf(e.hr_end)}`]; },
  } });
  if (uphill.length) {
    draw("c-prog-vam", {
      type: "line",
      data: { labels: uphill.map((e) => fTM(parseDate(e.date))), datasets: [{ data: uphill.map((e) => e.vam), borderColor: css("--c-run"), backgroundColor: css("--c-run"), borderWidth: 2, tension: 0.2,
        pointRadius: uphill.map(dot), pointHoverRadius: uphill.map((e) => dot(e) + 2), pointStyle: uphill.map((e) => (e.test ? "star" : "circle")) }] },
      options: { scales: { x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true } }, y: { border: { display: false }, ...minSpan(uphill.map((e) => e.vam), 300), ticks: { stepSize: 100, callback: (v) => nf(v) } } }, plugins: { tooltip: tip(uphill) } },
    });
  } else emptyChart("c-prog-vam", "no uphill intervals yet");
  const all = r.sessions;
  draw("c-prog-gap", {
    type: "line",
    data: { labels: all.map((e) => fTM(parseDate(e.date))), datasets: [
      { label: "uphill", data: all.map((e) => (e.uphill ? e.gap_s : null)), borderColor: css("--c-run"), backgroundColor: css("--c-run"), spanGaps: true, borderWidth: 2, tension: 0.2, pointRadius: all.map(dot), pointStyle: all.map((e) => (e.test ? "star" : "circle")) },
      { label: "flat", data: all.map((e) => (!e.uphill ? e.gap_s : null)), borderColor: css("--c-easy"), backgroundColor: css("--c-easy"), spanGaps: true, borderWidth: 2, tension: 0.2, pointRadius: all.map(dot), pointStyle: all.map((e) => (e.test ? "star" : "circle")) },
    ] },
    options: {
      scales: { x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true } }, y: { reverse: true, border: { display: false }, ...minSpan(all.map((e) => e.gap_s), 45), ticks: { stepSize: 15, callback: (v) => fPace(v) } } },
      plugins: { legend: { display: true, position: "top", align: "end", labels: { boxWidth: 10, boxHeight: 2, font: { size: 11 } } }, tooltip: tip(all) },
    },
  });
}

/* ------------------------------------------------------------ Conditions: weather and avalanches (today / tomorrow) */
const conditionsCache = new Map(); // "live" or YYYY-MM-DD -> {data, time}; past days never change
const WMO = (c) => {
  if (c === 0) return ["☀️", "clear"]; if (c === 1) return ["🌤️", "mostly clear"]; if (c === 2) return ["⛅", "partly cloudy"]; if (c === 3) return ["☁️", "overcast"];
  if (c === 45 || c === 48) return ["🌫️", "fog"]; if (c >= 51 && c <= 57) return ["🌦️", "drizzle"]; if (c >= 61 && c <= 67) return ["🌧️", "rain"];
  if (c >= 71 && c <= 77) return ["🌨️", "snow"]; if (c >= 80 && c <= 82) return ["🌦️", "showers"]; if (c === 85 || c === 86) return ["🌨️", "snow showers"];
  if (c >= 95) return ["⛈️", "thunderstorm"]; return ["·", "–"];
};
const LEVEL_NAME = ["–", "low", "moderate", "considerable", "high", "very high"];
function renderConditions(D) {
  const el = $("conditions");
  if (!el) return;
  const h = D.today, tomorrow = addDays(h, 1), past = h < D.realToday;
  const ck = past ? key(h) : "live";
  $("cond-title").textContent = D.isToday ? "Tomorrow & conditions" : "Next day & conditions";
  let entry = conditionsCache.get(ck);
  if (!entry || (!past && Date.now() - entry.time > 30 * 60 * 1000) || (entry.data && !entry.data.ok && Date.now() - entry.time > 60 * 1000)) {
    const placeholder = { data: entry ? entry.data : null, time: Date.now() };
    conditionsCache.set(ck, placeholder);
    fetchJson(past ? `/api/conditions?date=${ck}` : "/api/conditions").then((r) => {
      conditionsCache.set(ck, { data: r, time: Date.now() });
      if (lastD) renderConditions(lastD);
    });
    entry = placeholder;
  }
  if (!entry.data) { el.innerHTML = `<p class="loading-text">Loading weather and avalanche report${past ? ` for ${esc(fShort(h))}` : ""} …</p>`; return; }
  const r = entry.data;
  const dayTomorrow = D.planMap.get(key(tomorrow));
  const w = r.weather && r.weather.ok ? r.weather : null;
  const dayWeather = (place, d) => (place ? place.days.find((t) => t.date === key(d)) : null);
  const valley = w ? w.places[0] : null, mountain = w ? w.places[1] : null;
  const column = (d, label) => {
    const t = dayWeather(valley, d), b = dayWeather(mountain, d);
    if (!t) return `<div class="cond-day"><div class="cond-l">${label}</div><p class="muted small">no weather</p></div>`;
    const [ic, tx] = WMO(t.code);
    const wetCode = (t.code >= 51 && t.code <= 67) || (t.code >= 71 && t.code <= 86) || t.code >= 95;
    const precip = t.snow > 0.2 ? `${nf(t.snow, 1)} cm snow` : t.precipitation > 0.2 ? `${nf(t.precipitation, 1)} mm` : wetCode ? "hardly any precipitation" : "dry";
    return `<div class="cond-day"><div class="cond-l">${label}</div>
      <div class="cond-weather"><span class="cond-icon" aria-hidden="true">${ic}</span><span><b>${nf(t.tmin)}° / ${nf(t.tmax)}°</b> <span class="muted">${esc(valley.name)}</span><br>
        <span class="small">${esc(tx)} · ${esc(precip)} · wind ${nf(t.wind)} km/h${isNum(t.sun_h) ? ` · ${nf(t.sun_h, 1)} h sun` : ""}</span>
        ${b ? `<br><span class="small muted">${esc(mountain.name)}${isNum(mountain.elevation) ? ` ${nf(mountain.elevation)} m` : ""}: ${nf(b.tmin)}° / ${nf(b.tmax)}°${b.snow > 0.2 ? ` · ${nf(b.snow, 1)} cm` : ""}</span>` : ""}</span></div></div>`;
  };
  const l = r.avalanches && r.avalanches.ok ? r.avalanches : null;
  const avalanche = l ? `<div class="cond-avalanche"><div class="cond-l">Avalanches${l.valid_for ? ` · ${esc(fShort(parseDate(l.valid_for)))}` : ""} ${info(`${l.source}.${past ? " Archived report that was valid on that day." : ""} The decision on site is yours.`)}</div>
      ${l.regions.map((g) => `<div class="cond-region" title="${esc(g.short || "")}${g.parts.length > 1 ? " · " + g.parts.map((t) => `level ${t.level} ${t.elevation} ${t.time}`.trim()).join(", ") : ""}">
        <span class="level s${g.level}">${g.level || "–"}</span><span><b>${esc(g.name)}</b><br><span class="small muted">${esc(LEVEL_NAME[g.level] || "")}${g.problems.length ? " · " + esc(g.problems.join(", ")) : ""}</span></span></div>`).join("")}</div>`
    : `<div class="cond-avalanche"><div class="cond-l">Avalanches</div><p class="small muted">${esc((r.avalanches && r.avalanches.error) || "no report")}</p></div>`;
  const chips = dayTomorrow && dayTomorrow.type !== "rest" ? [isNum(dayTomorrow.duration_min) ? fHours(dayTomorrow.duration_min) : "", targetHr(dayTomorrow.target_hr) ? `HR ${targetHr(dayTomorrow.target_hr)}` : "", dayTomorrow.rpe ? `RPE ${dayTomorrow.rpe}` : ""].filter(Boolean) : [];
  const weatherLabel = (d) => { const rl = dayRel(d); return rl === "today" || rl === "tomorrow" ? `Weather ${rl}` : `Weather · ${fShort(d)}`; };
  const tomorrowPlan = `<div class="cond-tomorrow"><div class="cond-l">Planned ${dayRel(tomorrow) === "tomorrow" ? "tomorrow" : "next day"} · ${esc(fShort(tomorrow))}</div>
    ${dayTomorrow ? `<span class="sport-badge" style="--sport: var(${sportColorPlan(dayTomorrow.type)})">${esc(planTypeName(dayTomorrow.type))}</span>
      <div class="cond-title">${esc(dayTomorrow.title || "")}</div>
      ${chips.length ? `<div class="chips">${chips.map((c) => `<span>${esc(c)}</span>`).join("")}</div>` : ""}
      ${dayTomorrow.alternative ? `<p class="small muted">Alternative: ${esc(dayTomorrow.alternative)}</p>` : ""}`
    : `<p class="small muted">No plan entry.</p>`}</div>`;
  el.innerHTML = `<div class="cond-grid">${tomorrowPlan}${w ? column(h, weatherLabel(h)) + column(tomorrow, weatherLabel(tomorrow)) : `<div class="cond-day"><div class="cond-l">Weather</div><p class="small muted">${esc((r.weather && r.weather.error) || "not available")}</p></div>`}${avalanche}</div>`;
}
