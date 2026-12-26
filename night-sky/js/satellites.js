// ISS passes and Starlink train detection from CelesTrak orbital data using SGP4 (satellite.js).
// Runs in the browser or backend. CelesTrak is public and keyless, but browser fetches depend on its CORS policy.
import * as sat from "./vendor/satellite-js.js";
import { horizonOf, limitingMagnitude, compass, angularSeparation } from "./astronomy.js";
import { Body } from "./vendor/astronomy.js";

const DEG = Math.PI / 180;
import { ISS_UNAVAILABLE, STARLINK_UNAVAILABLE, NO_ISS, NO_STARLINK } from "./satellite-messages.js";
export { ISS_UNAVAILABLE, STARLINK_UNAVAILABLE, NO_ISS, NO_STARLINK };

export function parseTle(text) {
  const lines = String(text).split(/\r?\n/).map((l) => l.trimEnd()).filter(Boolean);
  const out = [];
  for (let i = 0; i + 2 < lines.length; i++) {
    if (lines[i + 1].startsWith("1 ") && lines[i + 2].startsWith("2 ")) {
      const l1 = lines[i + 1];
      const yy = +l1.slice(18, 20), day = parseFloat(l1.slice(20, 32));
      if (!Number.isFinite(yy) || !Number.isFinite(day)) continue;
      const year = yy < 57 ? 2000 + yy : 1900 + yy;
      out.push({
        name: lines[i].trim(), line1: l1, line2: lines[i + 2], noradId: +l1.slice(2, 7),
        objectId: l1.slice(9, 17).trim(), epoch: new Date(Date.UTC(year, 0, 1) + (day - 1) * 864e5)
      });
      i += 2;
    }
  }
  if (!out.length) throw new Error("No TLE records found");
  return out;
}

export function buildTimeline(target, config, obs) {
  const step = config.satellites.stepSeconds * 1000;
  const steps = [];
  let sunCache = { minute: -1, alt: 0 };
  for (let t = target.start.getTime(); t <= target.end.getTime(); t += step) {
    const date = new Date(t);
    const minute = Math.floor(t / 60000);
    if (minute !== sunCache.minute) sunCache = { minute, alt: horizonOf(Body.Sun, date, obs).alt };
    steps.push({
      date, gmst: sat.gstime(date), sunEci: sat.sunPos(sat.jday(date)).rsun, sunAlt: sunCache.alt,
      skyLimit: limitingMagnitude(sunCache.alt, config)
    });
  }
  return steps;
}

export function observerGd(config) {
  return { longitude: config.location.longitude * DEG, latitude: config.location.latitude * DEG, height: config.location.elevation / 1000 };
}

// Per-step alt/az/range and whether the satellite is sunlit.
export function propagateTrack(tle, timeline, gd) {
  const rec = tle.omm ? sat.json2satrec(tle.omm) : sat.twoline2satrec(tle.line1, tle.line2);
  return timeline.map((s) => {
    const p = sat.propagate(rec, s.date);
    if (!p || !p.position) return null;
    const look = sat.ecfToLookAngles(gd, sat.eciToEcf(p.position, s.gmst));
    return { alt: look.elevation / DEG, az: ((look.azimuth / DEG) % 360 + 360) % 360, range: look.rangeSat, lit: sat.shadowFraction(s.sunEci, p.position) < 0.5 };
  });
}

// Contiguous runs of visible samples (visible = above min elevation AND sunlit AND observer in darkness).
export function segmentVisible(track, timeline, config, maxGapSteps = 2) {
  const min = config.satellites.minPassElevationDeg;
  const maxSun = config.satellites.observerMaxSunAltitude;
  const segs = [];
  let cur = null;
  track.forEach((p, i) => {
    const vis = !!p && p.alt >= min && p.lit && timeline[i].sunAlt <= maxSun;
    if (vis) {
      if (cur && i - cur.lastIdx <= maxGapSteps) { cur.lastIdx = i; if (p.alt > cur.maxAlt) { cur.maxAlt = p.alt; cur.maxIdx = i; } }
      else { cur = { firstIdx: i, lastIdx: i, maxAlt: p.alt, maxIdx: i }; segs.push(cur); }
    }
  });
  return segs.map((s) => ({
    start: timeline[s.firstIdx].date, end: timeline[s.lastIdx].date, durationSeconds: Math.round((timeline[s.lastIdx].date - timeline[s.firstIdx].date) / 1000),
    startAz: track[s.firstIdx].az, endAz: track[s.lastIdx].az, startDirection: compass(track[s.firstIdx].az), endDirection: compass(track[s.lastIdx].az),
    startAlt: Math.round(track[s.firstIdx].alt), endAlt: Math.round(track[s.lastIdx].alt), maxAz: track[s.maxIdx].az,
    maxElevation: Math.round(s.maxAlt), maxTime: timeline[s.maxIdx].date
  }));
}

export function issPasses({ tles, timeline, config, now = new Date() }) {
  const iss = tles.find((t) => t.noradId === 25544) ?? tles[0];
  const gd = observerGd(config);
  const track = propagateTrack(iss, timeline, gd);
  const passes = segmentVisible(track, timeline, config).map((p) => ({
    ...p,
    visibility: p.maxElevation >= 40 ? "Excellent" : p.maxElevation >= 25 ? "Good" : "Low in the sky",
    note: "The ISS is usually brighter than any star and moves steadily without flashing."
  }));
  const ageHours = (now - iss.epoch) / 3600e3;
  return { status: "ok", checked: true, passes, dataAgeHours: Math.round(ageHours), staleWarning: ageHours > config.satellites.tleStaleHours, message: passes.length ? null : NO_ISS };
}

function launchKey(objectId) { return objectId.replace(/[A-Z]+$/, ""); }

// Largest connected cluster of sats whose neighbours are within maxSep degrees.
export function largestCluster(points, maxSep) {
  const n = points.length;
  const seen = new Array(n).fill(false);
  let best = [];
  for (let i = 0; i < n; i++) {
    if (seen[i]) continue;
    const comp = [], stack = [i];
    seen[i] = true;
    while (stack.length) {
      const a = stack.pop();
      comp.push(a);
      for (let b = 0; b < n; b++) if (!seen[b] && angularSeparation(points[a], points[b]) <= maxSep) { seen[b] = true; stack.push(b); }
    }
    if (comp.length > best.length) best = comp;
  }
  return best;
}

// Step-wise train detection for one launch group: returns merged train events.
export function detectTrainEvents({ tracks, timeline, config }) {
  const c = config.satellites.starlink;
  const min = config.satellites.minPassElevationDeg, maxSun = config.satellites.observerMaxSunAltitude;
  const stepSec = config.satellites.stepSeconds;
  const hits = [];
  for (let i = 0; i < timeline.length; i++) {
    if (timeline[i].sunAlt > maxSun) continue;
    const vis = [];
    for (const tr of tracks) {
      const p = tr[i];
      if (!p || p.alt < min || !p.lit) continue;
      const mag = c.standardMagnitudeAt1000km + 5 * Math.log10(p.range / 1000);
      if (mag <= timeline[i].skyLimit) vis.push({ ...p, mag });
    }
    if (vis.length < c.minSatellites) continue;
    const cl = largestCluster(vis, c.maxNeighbourSeparationDeg);
    if (cl.length >= c.minSatellites) hits.push({ i, members: cl.map((k) => vis[k]) });
  }
  const events = [];
  let cur = null;
  for (const h of hits) {
    if (cur && (h.i - cur.last.i) * stepSec <= c.maxGapSeconds) { cur.last = h; cur.all.push(h); }
    else { cur = { first: h, last: h, all: [h] }; events.push(cur); }
  }
  return events.map((e) => {
    const maxAlt = Math.max(...e.all.flatMap((h) => h.members.map((m) => m.alt)));
    const firstM = e.first.members.reduce((a, b) => (b.alt < a.alt ? b : a));
    const lastM = e.last.members.reduce((a, b) => (b.alt < a.alt ? b : a));
    const topM = e.all.flatMap((h) => h.members).reduce((a, b) => (b.alt > a.alt ? b : a));
    return {
      start: timeline[e.first.i].date, end: timeline[e.last.i].date,
      durationSeconds: Math.round((timeline[e.last.i].date - timeline[e.first.i].date) / 1000) + stepSec,
      startDirection: compass(firstM.az), endDirection: compass(lastM.az), maxElevation: Math.round(maxAlt),
      startAz: firstM.az, startAlt: Math.round(firstM.alt), endAz: lastM.az, endAlt: Math.round(lastM.alt), maxAz: topM.az,
      satelliteCount: Math.max(...e.all.map((h) => h.members.length)),
      brightestMagnitude: Math.round(Math.min(...e.all.flatMap((h) => h.members.map((m) => m.mag))) * 10) / 10
    };
  });
}

export function trainConfidence({ dataAgeHours, horizonDays, launchAgeDays, satelliteCount, maxElevation }) {
  const pts = (dataAgeHours <= 48 ? 1 : 0) + (horizonDays <= 3 ? 1 : 0) + (launchAgeDays != null && launchAgeDays <= 10 ? 1 : 0) + (satelliteCount >= 10 ? 1 : 0) + (maxElevation >= 30 ? 1 : 0);
  return pts >= 4 ? "high" : pts >= 3 ? "medium" : "low";
}

export function ommRecords(json) {
  if (!Array.isArray(json) || !json.length) throw new Error("No GP records found");
  return json.map((o) => ({ name: o.OBJECT_NAME, noradId: o.NORAD_CAT_ID, objectId: o.OBJECT_ID, epoch: new Date(o.EPOCH.endsWith("Z") ? o.EPOCH : o.EPOCH + "Z"), omm: o }));
}

// Launch groups (international designator minus piece letter) from the recent-launch catalogue that can still form a train.
export function recentStarlinkGroups(launches, target, config) {
  const c = config.satellites.starlink;
  const groups = new Map();
  for (const r of launches) {
    if (!/^STARLINK/i.test(r.OBJECT_NAME) || r.DECAY_DATE || !r.LAUNCH_DATE) continue;
    const key = launchKey(r.OBJECT_ID);
    if (!groups.has(key)) groups.set(key, { key, launchDate: new Date(r.LAUNCH_DATE + "T00:00:00Z"), count: 0 });
    groups.get(key).count++;
  }
  return [...groups.values()].filter((g) => {
    const age = (target.start - g.launchDate) / 864e5;
    return g.count >= c.minSatellites && age >= 0 && age <= c.maxTrainAgeDays;
  });
}

// groups: [{ key, launchDate, sats: records with epoch + (omm | line1/line2) }]
export function starlinkTrains({ groups, timeline, config, target, now = new Date() }) {
  const c = config.satellites.starlink;
  const gd = observerGd(config);
  const trains = [];
  let considered = 0, newestEpoch = 0;
  for (const g of groups) {
    const launchAgeDays = (target.start - g.launchDate) / 864e5;
    if (g.sats.length < c.minSatellites || launchAgeDays < 0 || launchAgeDays > c.maxTrainAgeDays) continue;
    considered++;
    const epoch = Math.max(...g.sats.map((s) => s.epoch.getTime()));
    newestEpoch = Math.max(newestEpoch, epoch);
    const tracks = g.sats.map((s) => propagateTrack(s, timeline, gd));
    const dataAgeHours = (now - epoch) / 3600e3;
    for (const ev of detectTrainEvents({ tracks, timeline, config })) {
      const horizonDays = Math.max(0, (target.start - now) / 864e5);
      trains.push({
        ...ev, groupId: g.key, launchDate: g.launchDate, launchAgeDays: Math.round(launchAgeDays), dataAgeHours: Math.round(dataAgeHours),
        staleWarning: dataAgeHours > config.satellites.tleStaleHours,
        confidence: trainConfidence({ dataAgeHours, horizonDays, launchAgeDays, satelliteCount: ev.satelliteCount, maxElevation: ev.maxElevation }),
        note: "Train predictions can change as orbital information is updated; satellites spread out as they raise their orbits."
      });
    }
  }
  const dataAgeHours = newestEpoch ? Math.round((now - newestEpoch) / 3600e3) : null;
  return {
    status: "ok", checked: true, trains: trains.sort((a, b) => a.start - b.start), groupsConsidered: considered, dataAgeHours,
    staleWarning: dataAgeHours != null && dataAgeHours > config.satellites.tleStaleHours,
    message: trains.length ? null : NO_STARLINK
  };
}

// Fetch + compute both products; any failure yields "unavailable", never an empty "no events" result.
export async function computeSatellites({ target, config, obs, fetchText, fetchJson, now = new Date() }) {
  const src = config.sources;
  let timeline;
  try { timeline = buildTimeline(target, config, obs); }
  catch (err) {
    console.error("[satellites] timeline failed", err);
    return { iss: { status: "unavailable", message: ISS_UNAVAILABLE }, starlink: { status: "unavailable", message: STARLINK_UNAVAILABLE } };
  }
  const issP = (async () => {
    try {
      const tles = parseTle(await fetchText(`${src.celestrakTle}?CATNR=25544&FORMAT=tle`, "iss-tle"));
      return issPasses({ tles, timeline, config, now });
    } catch (err) { console.error("[iss] failed", err); return { status: "unavailable", message: ISS_UNAVAILABLE }; }
  })();
  const slP = (async () => {
    try {
      const launches = await fetchJson(`${src.celestrakSatcat}?GROUP=last-30-days&FORMAT=json`, "satcat-30d");
      if (!Array.isArray(launches)) throw new Error("Malformed SATCAT response");
      const wanted = recentStarlinkGroups(launches, target, config);
      const groups = await Promise.all(wanted.map(async (g) => ({
        ...g, sats: ommRecords(await fetchJson(`${src.celestrakTle}?INTDES=${g.key}&FORMAT=json`, `starlink-${g.key}`))
      })));
      return starlinkTrains({ groups, timeline, config, target, now });    } catch (err) { console.error("[starlink] failed", err); return { status: "unavailable", message: STARLINK_UNAVAILABLE }; }
  })();
  const [iss, starlink] = await Promise.all([issP, slP]);
  return { iss, starlink };
}
