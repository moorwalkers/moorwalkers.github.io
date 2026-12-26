// Astronomical calculations (astronomy-engine ephemeris). Pure functions: no network or DOM access.
import * as A from "./vendor/astronomy.js";
import { formatClock } from "./dates.js";

const RAD = Math.PI / 180;
const COMPASS = ["North", "North-east", "East", "South-east", "South", "South-west", "West", "North-west"];

export function compass(az) {
  return COMPASS[Math.round((((az % 360) + 360) % 360) / 45) % 8];
}

export function lookPhrase(best) {
  if (best.alt >= 75) return "Look almost directly overhead.";
  return `Look towards the ${best.direction.toLowerCase()}, about ${best.alt}° above the horizon.`;
}

export const makeObserver = (config) => new A.Observer(config.location.latitude, config.location.longitude, config.location.elevation);

export function sampleTimes(target, stepMinutes) {
  const out = [];
  for (let t = target.start.getTime(); t <= target.end.getTime(); t += stepMinutes * 60e3) out.push(new Date(t));
  return out;
}

export function horizonOf(body, date, obs) {
  const eq = A.Equator(body, date, obs, true, true);
  const h = A.Horizon(date, obs, eq.ra, eq.dec, "normal");
  return { alt: h.altitude, az: h.azimuth };
}

export function starHorizon(raHours, decDeg, date, obs) {
  A.DefineStar(A.Body.Star1, raHours, decDeg, 1000);
  return horizonOf(A.Body.Star1, date, obs);
}

export function angularSeparation(a, b) {
  const c = Math.sin(a.alt * RAD) * Math.sin(b.alt * RAD) + Math.cos(a.alt * RAD) * Math.cos(b.alt * RAD) * Math.cos((a.az - b.az) * RAD);
  return Math.acos(Math.max(-1, Math.min(1, c))) / RAD;
}

export function airmass(alt) {
  const h = Math.max(alt, 0.5);
  return 1 / (Math.sin(h * RAD) + 0.50572 * Math.pow(h + 6.07995, -1.6364));
}

// Faintest naked-eye magnitude for a given Sun altitude (interpolated, hand-tuned heuristic).
const TWILIGHT_LIMITS = [[0, -4], [-6, 0], [-12, 3], [-18, null]];
export function limitingMagnitude(sunAlt, cfg) {
  const dark = cfg.visibility.maxLimitingMagnitude;
  if (sunAlt >= 0) return -4;
  if (sunAlt <= -18) return dark;
  const pts = TWILIGHT_LIMITS.map(([a, m]) => [a, m ?? dark]);
  for (let i = 0; i < pts.length - 1; i++) {
    const [a1, m1] = pts[i], [a2, m2] = pts[i + 1];
    if (sunAlt <= a1 && sunAlt >= a2) return m1 + ((sunAlt - a1) / (a2 - a1)) * (m2 - m1);
  }
  return dark;
}

export function moonPenalty(moon, sep) {
  if (!moon || moon.alt <= 0) return 0;
  return 3.5 * moon.illum * Math.min(1, moon.alt / 15) * Math.max(0.3, 1 - (sep ?? 90) / 120);
}

export function twilightStage(sunAlt) {
  if (sunAlt > 0) return "Daylight";
  if (sunAlt > -6) return "Civil twilight";
  if (sunAlt > -12) return "Nautical twilight";
  if (sunAlt > -18) return "Astronomical twilight";
  return "Astronomical darkness";
}

export function buildSkySamples(target, config, obs) {
  const moonIllum = A.Illumination(A.Body.Moon, new Date((target.start.getTime() + target.end.getTime()) / 2)).phase_fraction;
  return sampleTimes(target, config.sampling.stepMinutes).map((time) => {
    const sun = horizonOf(A.Body.Sun, time, obs);
    const moonPos = horizonOf(A.Body.Moon, time, obs);
    const moon = { ...moonPos, illum: A.Illumination(A.Body.Moon, time).phase_fraction };
    return { time, sunAlt: sun.alt, sunAz: sun.az, moon, baseLimit: limitingMagnitude(sun.alt, config), moonIllumMid: moonIllum };
  });
}

// Evaluate when a point-like object can be seen. `posAt(sample)` -> {alt, az}; `magAt(sample)` -> magnitude.
export function evaluateObject({ posAt, magAt, samples, config, minAlt, minLimit = -Infinity, ignoreMoon = false }) {
  const minAltitude = minAlt ?? config.visibility.minAltitudeDeg;
  const k = config.visibility.extinctionPerAirmass;
  const rows = samples.map((s) => {
    const pos = posAt(s);
    const mag = magAt(s);
    const effMag = mag + k * (airmass(pos.alt) - 1);
    const sep = ignoreMoon ? 90 : angularSeparation(pos, s.moon);
    const limit = s.baseLimit - (ignoreMoon ? 0 : moonPenalty(s.moon, sep));
    const margin = limit - effMag;
    const visible = pos.alt >= minAltitude && margin >= 0 && limit >= minLimit && s.sunAlt < 0;
    return { time: s.time, alt: pos.alt, az: pos.az, mag, effMag, limit, margin, visible, sunAlt: s.sunAlt, moonSep: sep };
  });
  const vis = rows.filter((r) => r.visible);
  const best = vis.length ? vis.reduce((a, b) => (b.alt > a.alt ? b : a)) : null;
  return { visible: vis.length > 0, best, first: vis[0] ?? null, last: vis[vis.length - 1] ?? null, rows };
}

const PLANET_INFO = {
  Mercury: { icon: "☿️", text: "A small, hard-to-spot planet that never strays far from the Sun. Look low in the twilight glow." },
  Venus: { icon: "💫", text: "Dazzlingly bright and steady, the brightest planet. Often called the evening or morning star." },
  Mars: { icon: "🔴", text: "A steady, orange-red point of light. It does not twinkle like a star." },
  Jupiter: { icon: "🪐", text: "A very bright, generally steady point of light, brighter than any star. No telescope required." },
  Saturn: { icon: "🪐", text: "A steady, yellowish point of light. Its rings need a telescope, but the planet itself is easy to spot." }
};

const BODIES = { Mercury: A.Body.Mercury, Venus: A.Body.Venus, Mars: A.Body.Mars, Jupiter: A.Body.Jupiter, Saturn: A.Body.Saturn };

function riseSet(body, obs, from) {
  const f = (dir) => { const t = A.SearchRiseSet(body, obs, dir, from, 1); return t ? t.date : null; };
  return { rise: f(+1), set: f(-1) };
}

function fmtBest(best, tz) {
  return best ? { time: best.time, label: formatClock(best.time, tz), alt: Math.round(best.alt), az: Math.round(best.az), direction: compass(best.az) } : null;
}

export function findPlanets(ctx) {
  const { samples, config, obs, target } = ctx;
  const out = [];
  for (const [name, body] of Object.entries(BODIES)) {
    const ev = evaluateObject({
      samples, config,
      posAt: (s) => horizonOf(body, s.time, obs),
      magAt: (s) => A.Illumination(body, s.time).mag
    });
    if (!ev.visible) continue;
    const info = PLANET_INFO[name];
    const rs = riseSet(body, obs, target.start);
    out.push({
      id: name.toLowerCase(), kind: "planet", name, icon: info.icon, description: info.text, equipment: "naked-eye",
      magnitude: Math.round(ev.best.mag * 10) / 10, best: fmtBest(ev.best, config.timezone),
      visibleFrom: ev.first.time, visibleTo: ev.last.time, margin: ev.best.margin, sunAlt: ev.best.sunAlt,
      details: { rise: rs.rise, set: rs.set, limitingMagnitude: Math.round(ev.best.limit * 10) / 10, moonSeparation: Math.round(ev.best.moonSep) }
    });
  }
  return out;
}

export function findStars(ctx, catalogue) {
  const { samples, config, obs } = ctx;
  const res = [];
  for (const s of catalogue.stars) {
    const ev = evaluateObject({ samples, config, posAt: (x) => starHorizon(s.ra, s.dec, x.time, obs), magAt: () => s.mag });
    if (!ev.visible) continue;
    res.push({
      id: s.id, kind: "star", name: s.name, icon: "⭐", description: `${s.blurb}`, equipment: "naked-eye", magnitude: s.mag, constellation: s.constellation,
      best: fmtBest(ev.best, config.timezone), visibleFrom: ev.first.time, visibleTo: ev.last.time, margin: ev.best.margin, sunAlt: ev.best.sunAlt,
      priority: (2 - s.mag) * 15 + ev.best.alt * 0.3, details: { limitingMagnitude: Math.round(ev.best.limit * 10) / 10 }
    });
  }
  return res.sort((a, b) => b.priority - a.priority);
}

export function findConstellations(ctx, catalogue) {
  const { samples, config, obs } = ctx;
  const res = [];
  for (const c of catalogue.constellations) {
    const ev = evaluateObject({ samples, config, minAlt: 15, posAt: (x) => starHorizon(c.ra, c.dec, x.time, obs), magAt: () => c.keyMag });
    if (!ev.visible) continue;
    res.push({
      id: c.id, kind: "constellation", name: c.name, icon: c.icon, description: c.why, how: c.tip, equipment: "naked-eye",
      best: fmtBest(ev.best, config.timezone), visibleFrom: ev.first.time, visibleTo: ev.last.time, margin: ev.best.margin, sunAlt: ev.best.sunAlt,
      priority: c.beginner * 40 + Math.min(4, ev.best.margin) * 5 + ev.best.alt * 0.3, details: { faintestKeyStarMagnitude: c.keyMag }
    });
  }
  return res.sort((a, b) => b.priority - a.priority);
}

export function findDeepSky(ctx, catalogue) {
  const { samples, config, obs } = ctx;
  const res = [];
  for (const d of catalogue.deepSky) {
    const ev = evaluateObject({ samples, config, minAlt: config.visibility.deepSkyMinAltitude, minLimit: d.minLimit, posAt: (x) => starHorizon(d.ra, d.dec, x.time, obs), magAt: () => d.mag });
    if (!ev.visible) continue;
    res.push({
      id: d.id, kind: "deep-sky", name: d.name, icon: d.icon, description: d.why, how: d.tip, equipment: "naked-eye", magnitude: d.mag,
      best: fmtBest(ev.best, config.timezone), visibleFrom: ev.first.time, visibleTo: ev.last.time, margin: ev.best.margin, sunAlt: ev.best.sunAlt,
      priority: 20 + ev.best.alt * 0.2, details: { limitingMagnitude: Math.round(ev.best.limit * 10) / 10, needsDarkSky: d.minLimit >= 5 }
    });
  }
  return res;
}

// The Milky Way needs astronomical darkness, little moonlight and a high galactic-plane region.
export function findMilkyWay(ctx, catalogue) {
  const { samples, config, obs } = ctx;
  let best = null;
  for (const s of samples) {
    if (s.baseLimit < config.visibility.maxLimitingMagnitude - 0.01) continue;
    const moonUp = s.moon.alt > 0 ? s.moon.illum * Math.min(1, s.moon.alt / 15) : 0;
    if (moonUp > 0.15) continue;
    for (const p of catalogue.milkyWay) {
      const pos = starHorizon(p.ra, p.dec, s.time, obs);
      if (pos.alt >= config.visibility.milkyWayMinAltitude && (!best || pos.alt > best.alt)) best = { ...pos, time: s.time, region: p.name, sunAlt: s.sunAlt, moonIllum: s.moon.illum };
    }
  }
  if (!best) return null;
  return {
    id: "milky-way", kind: "milky-way", name: "The Milky Way", icon: "🌌", equipment: "naked-eye",
    description: `Dark enough during this Thursday window to see our galaxy as a faint, cloud-like band of light through ${best.region}. Let your eyes adapt for 20 minutes.`,
    how: "Look for a pale, cloudy band stretching across the sky, away from lights. It is far fainter than photos suggest.",
    best: fmtBest(best, config.timezone), visibleFrom: best.time, visibleTo: best.time, margin: 3, sunAlt: best.sunAlt, priority: 45,
    details: { region: best.region, moonIllumination: Math.round(best.moonIllum * 100) }
  };
}

function moonPhaseName(angle, illum) {
  if (illum < 0.03) return "New Moon";
  if (illum > 0.97) return "Full Moon";
  const waxing = angle < 180;
  if (Math.abs(angle - 90) < 10 || Math.abs(angle - 270) < 10) return waxing ? "First Quarter Moon" : "Last Quarter Moon";
  const crescent = illum < 0.5;
  return `${waxing ? "Waxing" : "Waning"} ${crescent ? "Crescent" : "Gibbous"} Moon`;
}

export function moonInfo(ctx) {
  const { samples, config, obs, target } = ctx;
  const mid = new Date((target.start.getTime() + target.end.getTime()) / 2);
  const angle = A.MoonPhase(mid);
  const illum = A.Illumination(A.Body.Moon, mid).phase_fraction;
  const up = samples.filter((s) => s.moon.alt > 0);
  const best = samples.reduce((a, b) => (b.moon.alt > a.moon.alt ? b : a));
  const rs = riseSet(A.Body.Moon, obs, new Date(target.start.getTime() - 12 * 3600e3));
  const pct = Math.round(illum * 100);
  let where;
  if (!up.length) where = "The Moon is below the horizon for the whole walk.";
  else if (up.length === samples.length) where = `Visible in the ${compass(best.moon.az).toLowerCase()} at about ${Math.round(best.moon.alt)}° altitude (highest around ${formatClock(best.time, config.timezone)}).`;
  else where = `Above the horizon from ${formatClock(up[0].time, config.timezone)} to ${formatClock(up[up.length - 1].time, config.timezone)}, up to ${Math.round(best.moon.alt)}° in the ${compass(best.moon.az).toLowerCase()}.`;
  const effect = !up.length || illum < 0.1
    ? "Moonlight will not noticeably interfere with faint stars, meteors or the Milky Way."
    : illum < 0.4 ? "Moonlight is modest: faint stars and meteors are slightly affected, and the Milky Way and Andromeda are harder to see near the Moon."
    : "Bright moonlight will wash out faint stars, most meteors, the Milky Way and Andromeda while the Moon is up.";
  return {
    phase: moonPhaseName(angle, illum), phaseAngle: Math.round(angle), illumination: pct, rise: rs.rise, set: rs.set,
    aboveHorizon: up.length > 0, aboveHorizonWholeWalk: up.length === samples.length,
    best: { time: best.time, label: formatClock(best.time, config.timezone), alt: Math.round(best.moon.alt), az: Math.round(best.moon.az), direction: compass(best.moon.az) },
    description: where, effect,
    interference: !up.length || illum < 0.1 ? "none" : illum < 0.4 ? "minor" : "significant",
    icon: "🌙"
  };
}

export function darknessInfo(ctx) {
  const { samples, config, obs, target } = ctx;
  const noon = new Date(Date.UTC(target.year, target.month - 1, target.day, 12));
  const at = (alt) => { const t = A.SearchAltitude(A.Body.Sun, obs, -1, noon, 1, alt); return t ? t.date : null; };
  const sunset = A.SearchRiseSet(A.Body.Sun, obs, -1, noon, 1);
  const first = samples[0], last = samples[samples.length - 1];
  return {
    sunset: sunset ? sunset.date : null, civilDusk: at(-6), nauticalDusk: at(-12), astronomicalDusk: at(-18),
    startStage: twilightStage(first.sunAlt), endStage: twilightStage(last.sunAlt),
    astronomicallyDarkInWindow: samples.some((s) => s.sunAlt <= -18),
    darkestSunAlt: Math.min(...samples.map((s) => s.sunAlt)),
    limitingMagnitudeAtEnd: Math.round(last.baseLimit * 10) / 10
  };
}

function dayOfYearDiff(a, b) { return (a - b) / 864e5; }

export function findMeteorShowers(ctx, catalogue) {
  const { samples, config, obs, target } = ctx;
  const day = Date.UTC(target.year, target.month - 1, target.day);
  const out = [];
  for (const sh of catalogue.meteorShowers) {
    const wrap = sh.start[0] > sh.end[0];
    const years = wrap ? [target.year - 1, target.year] : [target.year];
    let active = false;
    for (const y of years) {
      const s = Date.UTC(y, sh.start[0] - 1, sh.start[1]);
      const e = Date.UTC(wrap && y === target.year - 1 ? y + 1 : y, sh.end[0] - 1, sh.end[1]);
      if (day >= s && day <= e) active = true;
    }
    if (!active) continue;
    const peaks = [target.year - 1, target.year, target.year + 1].map((y) => Date.UTC(y, sh.peak[0] - 1, sh.peak[1]));
    const daysFromPeak = peaks.map((p) => dayOfYearDiff(day, p)).reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a));
    const rows = samples.map((s) => ({ s, pos: starHorizon(sh.ra, sh.dec, s.time, obs) }));
    const dark = rows.filter((r) => r.s.sunAlt <= -12 && r.pos.alt >= 10);
    if (!dark.length) continue;
    const best = dark.reduce((a, b) => (b.pos.alt > a.pos.alt ? b : a));
    const peakNear = Math.abs(daysFromPeak) <= 1;
    const moonImpact = best.s.moon.alt <= 0 || best.s.moon.illum < 0.1 ? "none" : best.s.moon.illum < 0.4 ? "minor" : "significant";
    const first = dark[0].s;
    out.push({
      id: sh.id, kind: "meteor-shower", name: `${sh.name} Meteor Shower`, icon: "🌠", equipment: "naked-eye",
      description: `${sh.name} are active during this Thursday window${peakNear ? " and close to their peak" : Math.abs(daysFromPeak) <= 3 ? ` (${Math.abs(Math.round(daysFromPeak))} day(s) ${daysFromPeak < 0 ? "before" : "after"} the peak)` : ", but well away from their peak, so expect few meteors"}.`,
      how: "Look towards a broad, dark area of sky. You do not need to look directly at the radiant. Meteors are unpredictable and appear in bursts and lulls.",
      best: fmtBest({ time: best.s.time, alt: best.pos.alt, az: best.pos.az }, config.timezone), visibleFrom: first.time, visibleTo: dark[dark.length - 1].s.time,
      margin: peakNear ? 3 : 1.5, sunAlt: best.s.sunAlt, moonImpact, daysFromPeak: Math.round(daysFromPeak * 10) / 10, nearPeak: peakNear,
      priority: peakNear ? 70 : 25 + Math.max(0, 3 - Math.abs(daysFromPeak)) * 5,
      details: { peakZhr: sh.zhr, zhrNote: "Zenithal hourly rate is an ideal-conditions maximum, not what you will see.", parent: sh.parent || null, radiantAltitude: Math.round(best.pos.alt), radiantDirection: compass(best.pos.az), note: sh.note }
    });
  }
  return out;
}

// Planet–planet and planet–Moon close approaches among objects that are visible together.
export function findConjunctions(ctx, planets) {
  const { samples, config, obs } = ctx;
  const tracks = planets.map((p) => ({ name: p.name, body: BODIES[p.name] }));
  tracks.push({ name: "the Moon", body: A.Body.Moon });
  const found = [];
  for (let i = 0; i < tracks.length; i++) {
    for (let j = i + 1; j < tracks.length; j++) {
      let best = null;
      for (const s of samples) {
        const a = horizonOf(tracks[i].body, s.time, obs), b = horizonOf(tracks[j].body, s.time, obs);
        if (a.alt < config.visibility.minAltitudeDeg || b.alt < config.visibility.minAltitudeDeg || s.sunAlt > -3) continue;
        const sep = angularSeparation(a, b);
        if (!best || sep < best.sep) best = { sep, time: s.time, alt: Math.min(a.alt, b.alt), az: a.az };
      }
      if (best && best.sep <= 5) found.push({ a: tracks[i].name, b: tracks[j].name, separation: Math.round(best.sep * 10) / 10, best });
    }
  }
  return found.map((c) => ({
    id: `conj-${c.a}-${c.b}`.replace(/\s/g, "-").toLowerCase(), kind: "conjunction", name: `${cap(c.a)} close to ${c.b}`, icon: "🤝", equipment: "naked-eye",
    description: `${cap(c.a)} and ${c.b} appear only ${c.separation}° apart (about ${Math.max(1, Math.round(c.separation / 0.5))} full-Moon widths).`,
    best: fmtBest(c.best, config.timezone), margin: 3, sunAlt: -6, priority: 60, details: { separationDegrees: c.separation }
  }));
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
