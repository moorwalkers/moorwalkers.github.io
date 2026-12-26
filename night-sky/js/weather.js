// Open-Meteo weather retrieval and observing-condition assessment.
import { formatTime, zonedTimeToUtc } from "./dates.js";

const HOURLY = ["cloud_cover", "cloud_cover_low", "cloud_cover_mid", "cloud_cover_high", "precipitation_probability", "precipitation", "visibility", "temperature_2m", "wind_speed_10m"];
export const WEATHER_UNAVAILABLE = "Weather forecast currently unavailable.";
const MAX_FORECAST_DAYS = 16;

export function classifyCloud(cloud, cfg) {
  if (cloud == null || Number.isNaN(cloud)) return "Unknown";
  if (cloud < cfg.goodCloudCover) return "Good";
  if (cloud <= cfg.moderateCloudCover) return "Variable";
  return "Poor";
}

// Combines cloud with rain and fog/visibility. Cloud cover is a sky-coverage figure, not a probability of seeing an object.
export function rateConditions({ cloud, precipProb, precip, visibility }, cfg) {
  let rating = classifyCloud(cloud, cfg);
  if (rating === "Unknown") return rating;
  if ((precipProb ?? 0) >= cfg.poorPrecipProbability || (precip ?? 0) > 0.2 || (visibility != null && visibility < cfg.denseFogVisibilityM)) return "Poor";
  if (rating === "Good" && ((precipProb ?? 0) >= 30 || (visibility != null && visibility < cfg.foggyVisibilityM))) rating = "Variable";
  return rating;
}

function hourScore(h, cfg) {
  if (h.cloud == null) return null;
  let s = 100 - h.cloud * 0.8 - (h.precipProb ?? 0) * 0.25 - ((h.precip ?? 0) > 0.1 ? 25 : 0);
  if (h.visibility != null) s -= h.visibility < cfg.denseFogVisibilityM ? 40 : h.visibility < cfg.foggyVisibilityM ? 20 : 0;
  return Math.max(0, Math.min(100, Math.round(s)));
}

export function buildWeatherUrl(target, config) {
  const { latitude, longitude, elevation } = config.location;
  const iso = target.iso;
  return `${config.sources.openMeteo}?latitude=${latitude}&longitude=${longitude}&elevation=${elevation}` +
    `&hourly=${HOURLY.join(",")}&timezone=${encodeURIComponent(config.timezone)}&start_date=${iso}&end_date=${iso}`;
}

export function extractHours(json, target, config) {
  const h = json?.hourly;
  if (!h || !Array.isArray(h.time)) throw new Error("Malformed weather response");
  const out = [];
  for (let hour = target.startHour; hour <= target.endHour; hour++) {
    const key = `${target.iso}T${String(hour).padStart(2, "0")}:00`;
    const i = h.time.indexOf(key);
    if (i < 0) continue;
    const g = (name) => (Array.isArray(h[name]) && typeof h[name][i] === "number" ? h[name][i] : null);
    const row = {
      hour, time: zonedTimeToUtc(target.year, target.month, target.day, hour, 0, config.timezone),
      cloud: g("cloud_cover"), low: g("cloud_cover_low"), mid: g("cloud_cover_mid"), high: g("cloud_cover_high"),
      precipProb: g("precipitation_probability"), precip: g("precipitation"), visibility: g("visibility"),
      temp: g("temperature_2m"), wind: g("wind_speed_10m")
    };
    row.label = formatTime(row.time, config.timezone);
    row.classification = classifyCloud(row.cloud, config.weather);
    row.rating = rateConditions(row, config.weather);
    row.score = hourScore(row, config.weather);
    row.obstructed = row.visibility != null && row.visibility < config.weather.foggyVisibilityM;
    out.push(row);
  }
  return out;
}

export function assessWeather(hours, config) {
  const usable = hours.filter((h) => h.cloud != null);
  if (!usable.length) return { status: "unavailable", message: WEATHER_UNAVAILABLE, hours };
  const avg = (k) => { const v = usable.map((h) => h[k]).filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const scored = usable.filter((h) => h.hour < config.observingWindow.endHour);
  const pool = scored.length ? scored : usable;
  const best = pool.reduce((a, b) => (b.score > a.score ? b : a));
  const worst = pool.reduce((a, b) => (b.score < a.score ? b : a));
  const vis = usable.map((h) => h.visibility).filter((x) => x != null);
  const agg = {
    cloud: Math.round(avg("cloud")), precipProb: Math.max(...usable.map((h) => h.precipProb ?? 0)),
    precip: Math.max(...usable.map((h) => h.precip ?? 0)), visibility: vis.length ? Math.min(...vis) : null
  };
  const bestEnd = new Date(best.time.getTime() + 3600e3);
  const partial = usable.length < hours.length;
  return {
    status: partial ? "partial" : "ok",
    message: partial ? "Some hourly forecast data is missing." : null,
    hours, avgCloud: agg.cloud, maxPrecipProb: agg.precipProb, minVisibility: agg.visibility,
    overall: rateConditions(agg, config.weather),
    best: { hour: best.hour, label: `${best.label} – ${formatTime(bestEnd, config.timezone)}`, cloud: best.cloud, precipProb: best.precipProb, rating: best.rating },
    worst: { hour: worst.hour, label: worst.label, cloud: worst.cloud, rating: worst.rating },
    visibilityObstructed: usable.some((h) => h.obstructed)
  };
}

export async function fetchWeather({ target, config, fetchJson, now = new Date() }) {
  const days = (target.start.getTime() - now.getTime()) / 864e5;
  if (days > MAX_FORECAST_DAYS) {
    return { status: "unavailable", reason: "outOfRange", message: `${WEATHER_UNAVAILABLE} The forecast only covers the next ${MAX_FORECAST_DAYS} days.`, hours: [] };
  }
  try {
    const json = await fetchJson(buildWeatherUrl(target, config));
    if (json?.error) throw new Error(json.reason || "Open-Meteo error");
    return assessWeather(extractHours(json, target, config), config);
  } catch (err) {
    console.error("[weather] failed", err);
    return { status: "unavailable", reason: "error", message: WEATHER_UNAVAILABLE, hours: [] };
  }
}

// Weather at (or nearest to) a moment, used to attach weather to individual sights.
export function weatherAt(weather, date) {
  if (!weather || weather.status === "unavailable" || !weather.hours?.length) return null;
  const usable = weather.hours.filter((h) => h.cloud != null);
  if (!usable.length) return null;
  const t = date.getTime();
  return usable.reduce((a, b) => (Math.abs(b.time - t) < Math.abs(a.time - t) ? b : a));
}
