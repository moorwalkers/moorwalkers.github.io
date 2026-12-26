// Orchestrates weather, astronomy, satellites and events into one consolidated JSON document.
// Isomorphic: providers enable server or browser satellite and comet calculations.
import { CONFIG, mergeConfig } from "./config.js";
import { formatDateLong, formatWindow, zonedParts } from "./dates.js";
import { fetchWeather, weatherAt } from "./weather.js";
import * as astro from "./astronomy.js";
import { assessObject } from "./visibility.js";
import { rankEvents } from "./events.js";
import { ISS_UNAVAILABLE, STARLINK_UNAVAILABLE } from "./satellite-messages.js";

const slug = (s) => s.toLowerCase().replace(/[^a-z]+/g, "-");

function safe(name, fn, fallback, errors) {
  try { return fn(); } catch (err) { console.error(`[${name}] failed`, err); errors.push(name); return fallback; }
}

export async function buildNightSky({ target, config: cfgIn, catalogue, fetchJson, fetchText, providers = {}, now = new Date() }) {
  const config = mergeConfig(CONFIG, cfgIn ?? {});
  const errors = [];
  const sources = [];

  const weather = await fetchWeather({ target, config, fetchJson, now });
  sources.push({ name: "Open-Meteo", purpose: "Weather forecast", url: "https://open-meteo.com/", ok: weather.status !== "unavailable" });

  const obs = astro.makeObserver(config);
  let ctx = null, moon = null, darkness = null, objects = [], meteors = [];
  try {
    ctx = { samples: astro.buildSkySamples(target, config, obs), config, obs, target };
  } catch (err) { console.error("[astronomy] failed", err); errors.push("astronomy"); }

  if (ctx) {
    moon = safe("moon", () => astro.moonInfo(ctx), null, errors);
    darkness = safe("darkness", () => astro.darknessInfo(ctx), null, errors);
    const planets = safe("planets", () => astro.findPlanets(ctx), [], errors);
    const cons = safe("constellations", () => astro.findConstellations(ctx, catalogue).slice(0, 4), [], errors);
    const shownCons = new Set(cons.map((c) => c.id));
    const stars = safe("stars", () => astro.findStars(ctx, catalogue).filter((s) => s.magnitude <= 0.5 || !shownCons.has(slug(s.constellation))).slice(0, 4), [], errors);
    const deep = safe("deep-sky", () => astro.findDeepSky(ctx, catalogue), [], errors);
    const mw = safe("milky-way", () => astro.findMilkyWay(ctx, catalogue), null, errors);
    meteors = safe("meteors", () => astro.findMeteorShowers(ctx, catalogue), [], errors);
    const conj = safe("conjunctions", () => astro.findConjunctions(ctx, planets), [], errors);
    let comets = { status: "unavailable", comets: [] };
    if (providers.findComets) comets = await providers.findComets({ samples: ctx.samples, config, fetchJson, now });
    objects = [...conj, ...meteors, ...comets.comets, ...(mw ? [mw] : []), ...planets, ...cons, ...stars, ...deep];
    sources.push({ name: "astronomy-engine", purpose: "Sun, Moon, planet and star positions (ephemeris)", url: "https://github.com/cosinekitty/astronomy", ok: errors.length === 0 });
    sources.push({ name: "Bundled sky catalogue", purpose: "Bright stars, constellations, meteor showers (IMO working list)", url: "https://www.imo.net/resources/calendar/", ok: true });
    if (providers.findComets) sources.push({ name: "COBS + NASA JPL Horizons", purpose: "Bright comets", url: "https://cobs.si/", ok: comets.status === "ok" });
    var cometStatus = comets.status;
  }

  for (const o of objects) {
    const w = o.best?.time ? weatherAt(weather, o.best.time) : null;
    o.assessment = assessObject(o, w, true);
  }

  let satellites;
  if (providers.computeSatellites) {
    try {
      satellites = await providers.computeSatellites({ target, config, obs, fetchText, fetchJson, now });
    } catch (err) {
      console.error("[satellites] failed", err);
      satellites = { iss: { status: "unavailable", message: ISS_UNAVAILABLE }, starlink: { status: "unavailable", message: STARLINK_UNAVAILABLE } };
    }
    sources.push({ name: "CelesTrak", purpose: "ISS and Starlink orbital data (SGP4 propagation)", url: "https://celestrak.org/", ok: satellites.iss.status === "ok" || satellites.starlink.status === "ok" });
  } else {
    satellites = {
      iss: { status: "unavailable", message: ISS_UNAVAILABLE, reason: "backend-required" },
      starlink: { status: "unavailable", message: STARLINK_UNAVAILABLE, reason: "backend-required" }
    };
  }

  const events = rankEvents({ objects, satellites, weather, moon, config });
  const today = zonedParts(now, config.timezone);
  const todayIso = `${today.year}-${String(today.month).padStart(2, "0")}-${String(today.day).padStart(2, "0")}`;

  return {
    generatedAt: now.toISOString(),
    location: config.location,
    target: {
      date: target.iso, label: formatDateLong(target), window: formatWindow(target), timezone: config.timezone,
      start: target.start.toISOString(), end: target.end.toISOString(),
      isToday: target.iso === todayIso
    },
    weather, moon, darkness, objects, satellites, featured: events.featured, cometStatus: typeof cometStatus === "undefined" ? "unavailable" : cometStatus,
    astronomyAvailable: !!ctx, errors, sources, equipment: config.equipment
  };
}
