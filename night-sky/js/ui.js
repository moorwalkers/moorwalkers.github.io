// Presentation: pure functions that turn the consolidated night-sky JSON into HTML strings.
import { formatClock } from "./dates.js";

export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const tm = (d, tz = "Europe/London") => (d ? formatClock(new Date(d), tz) : "–");
const mins = (sec) => (sec < 90 ? `${sec} seconds` : `${Math.round(sec / 60)} minutes`);
const tonightOrThursday = (data) => data.target?.isToday ? "Tonight" : "Thursday";

const RATING_ICON = { Good: "●●●", Fair: "●●○", Variable: "●●○", Poor: "●○○", "Very poor": "○○○", Unknown: "?", "Not visible": "–" };
export function badge(rating) {
  const cls = String(rating).toLowerCase().replace(/\s+/g, "-");
  return `<span class="dns-badge dns-badge--${esc(cls)}"><span class="dns-badge__dots" aria-hidden="true">${RATING_ICON[rating] ?? ""}</span><span class="dns-badge__label">${esc(String(rating).toUpperCase())}</span></span>`;
}

export function renderLoading() {
  return `<div class="dns-loading" role="status" aria-live="polite"><span class="dns-spinner" aria-hidden="true"></span> Loading the sky for Dartmoor…</div>`;
}

export function renderError(message) {
  return `<div class="dns-card dns-card--warn" role="alert"><h2>Sky guide unavailable</h2><p>${esc(message)}</p><button type="button" class="dns-btn" data-action="retry">Try again</button></div>`;
}

function weatherLine(w) {
  if (!w || !w.available) return `<p class="dns-weather">Weather: not available</p>`;
  return `<p class="dns-weather">Cloud cover: ${esc(w.cloudCover)}% · Rain chance: ${esc(w.precipitationProbability ?? "–")}%</p>`;
}

// Sky dome diagram: centre = overhead, edge = horizon, N at top. Radius = (90 - alt) / 90.
export function skyDiagram(best, name = "") {
  if (!best || best.az == null || best.alt == null) return "";
  if (Number(best.alt) < 0) return `<p class="dns-small">${esc(name || "Object")} is below the horizon during the walk.</p>`;
  const alt = Math.min(90, Number(best.alt));
  const az = (Number(best.az) * Math.PI) / 180;
  const r = ((90 - alt) / 90) * 40;
  const x = (50 + r * Math.sin(az)).toFixed(1), y = (50 - r * Math.cos(az)).toFixed(1);
  const lx = Number(x) > 62 ? -3 : 3, anchor = Number(x) > 62 ? "end" : "start";
  const label = `${name ? name + ": " : ""}${alt >= 80 ? "overhead" : (best.direction ?? "") + " at " + Math.round(alt) + "° above the horizon"}`;
  return `<svg class="dns-sky" viewBox="0 0 100 100" role="img" aria-label="${esc(label)}">
    <circle cx="50" cy="50" r="40" class="dns-sky__dome"/>
    <circle cx="50" cy="50" r="26.7" class="dns-sky__ring"/>
    <circle cx="50" cy="50" r="13.3" class="dns-sky__ring"/>
    <path d="M50 10V90M10 50H90" class="dns-sky__ring"/>
    <text x="50" y="7" class="dns-sky__card">N</text><text x="94" y="52.5" class="dns-sky__card">E</text>
    <text x="50" y="98" class="dns-sky__card">S</text><text x="6" y="52.5" class="dns-sky__card">W</text>
    <line x1="50" y1="50" x2="${x}" y2="${y}" class="dns-sky__line"/>
    <circle cx="${x}" cy="${y}" r="3.2" class="dns-sky__mark"/>
    <text x="${Number(x) + lx}" y="${Number(y) - 4}" text-anchor="${anchor}" class="dns-sky__alt">${Math.round(alt)}°</text>
  </svg>`;
}

function skyBase(inner, label) {
  return `<svg class="dns-sky" viewBox="0 0 100 100" role="img" aria-label="${esc(label)}">
    <circle cx="50" cy="50" r="40" class="dns-sky__dome"/><circle cx="50" cy="50" r="26.7" class="dns-sky__ring"/><circle cx="50" cy="50" r="13.3" class="dns-sky__ring"/>
    <path d="M50 10V90M10 50H90" class="dns-sky__ring"/>
    <text x="50" y="7" class="dns-sky__card">N</text><text x="94" y="52.5" class="dns-sky__card">E</text>
    <text x="50" y="98" class="dns-sky__card">S</text><text x="6" y="52.5" class="dns-sky__card">W</text>${inner}</svg>`;
}

// Path across the sky for a pass: start -> highest point -> end, with an arrow showing travel direction.
export function skyPath(p, name = "") {
  if (p?.startAz == null || p.endAz == null || p.maxAz == null) return "";
  const pt = (az, alt) => {
    const r = ((90 - Math.max(0, Math.min(90, alt))) / 90) * 40, a = (az * Math.PI) / 180;
    return [50 + r * Math.sin(a), 50 - r * Math.cos(a)];
  };
  const [x0, y0] = pt(p.startAz, p.startAlt ?? 10), [x1, y1] = pt(p.maxAz, p.maxElevation), [x2, y2] = pt(p.endAz, p.endAlt ?? 10);
  const cx = 2 * x1 - (x0 + x2) / 2, cy = 2 * y1 - (y0 + y2) / 2;
  const f = (n) => n.toFixed(1);
  const ang = Math.atan2(y2 - cy, x2 - cx), ah = 4;
  const arrow = `M${f(x2)} ${f(y2)}L${f(x2 - ah * Math.cos(ang - 0.45))} ${f(y2 - ah * Math.sin(ang - 0.45))}M${f(x2)} ${f(y2)}L${f(x2 - ah * Math.cos(ang + 0.45))} ${f(y2 - ah * Math.sin(ang + 0.45))}`;
  const label = `${name ? name + ": " : ""}moves from the ${p.startDirection} to the ${p.endDirection}, reaching ${p.maxElevation}° above the horizon`;
  return skyBase(`<path d="M${f(x0)} ${f(y0)}Q${f(cx)} ${f(cy)} ${f(x2)} ${f(y2)}" class="dns-sky__track"/><path d="${arrow}" class="dns-sky__track"/>
    <circle cx="${f(x0)}" cy="${f(y0)}" r="2.4" class="dns-sky__mark"/><text x="${f(x1)}" y="${f(y1 - 2)}" class="dns-sky__alt" text-anchor="middle">${esc(p.maxElevation)}°</text>`, label);
}

export function moonPhaseSvg(moon) {
  if (moon?.phaseAngle == null) return "";
  const angle = (Number(moon.phaseAngle) + 360) % 360;
  const rad = angle * Math.PI / 180;
  const waxing = angle < 180;
  const points = [];
  const steps = 32;
  const limb = (i) => {
    const y = -0.96 + (1.92 * i / steps);
    const x = Math.sqrt(Math.max(0, 0.96 * 0.96 - y * y));
    return [waxing ? x : -x, y];
  };
  const terminator = (i) => {
    const y = -0.96 + (1.92 * i / steps);
    const radius = Math.sqrt(Math.max(0, 0.96 * 0.96 - y * y));
    const x = waxing ? Math.cos(rad) * radius : -Math.cos((360 - angle) * Math.PI / 180) * radius;
    return [x, y];
  };
  for (let i = 0; i <= steps; i++) {
    const [x, y] = limb(i);
    points.push(`${50 + x * 45},${50 + y * 45}`);
  }
  for (let i = steps; i >= 0; i--) {
    const [x, y] = terminator(i);
    points.push(`${50 + x * 45},${50 + y * 45}`);
  }
  const label = `${moon.phase}, ${moon.illumination}% illuminated`;
  return `<svg class="dns-moon-phase" viewBox="0 0 100 100" role="img" aria-label="${esc(label)}">
    <circle cx="50" cy="50" r="44" class="dns-moon-phase__dark"/>
    <polygon points="${points.join(" ")}" class="dns-moon-phase__lit"/>
    <circle cx="50" cy="50" r="44" class="dns-moon-phase__edge"/>
  </svg>`;
}

export function renderObjectCard(o) {
  const a = o.assessment ?? {};
  const rating = a.visibility?.rating ?? "Unknown";
  const tech = [
    o.magnitude != null ? `Apparent magnitude: ${esc(o.magnitude)}` : null,
    a.visibility?.score != null ? `Visibility score: ${esc(a.visibility.score)}/100 (heuristic suitability, not a probability)` : null,
    o.best?.az != null ? `Azimuth: ${esc(o.best.az)}°` : null,
    o.visibleFrom ? `Visible from ${tm(o.visibleFrom)} to ${tm(o.visibleTo)}` : null,
    o.details?.rise ? `Rises: ${tm(o.details.rise)}` : null, o.details?.set ? `Sets: ${tm(o.details.set)}` : null,
    o.details?.limitingMagnitude != null ? `Faintest naked-eye star at that time: magnitude ${esc(o.details.limitingMagnitude)}` : null,
    o.details?.peakZhr ? `Peak rate (ideal conditions, not what you will see): ${esc(o.details.peakZhr)} per hour` : null,
    o.details?.parent ? `Parent body: ${esc(o.details.parent)}` : null,
    o.moonImpact ? `Moonlight impact: ${esc(o.moonImpact)}` : null
  ].filter(Boolean);
  return `<article class="dns-card dns-object" data-kind="${esc(o.kind)}">
    <h3><span aria-hidden="true">${esc(o.icon)}</span> ${esc(o.name)}</h3>
    <p>${esc(o.description)}</p>
    ${skyDiagram(o.best, o.name)}
    ${o.how ? `<p class="dns-how">${esc(o.how)}</p>` : ""}
    <dl class="dns-facts">
      <div><dt>Best time</dt><dd>${esc(o.best?.label ?? "–")}</dd></div>
      <div><dt>Look</dt><dd>${esc(o.best ? (o.best.alt >= 80 ? "Overhead" : o.best.direction) : "–")}</dd></div>
      <div><dt>Altitude</dt><dd>${o.best ? esc(o.best.alt) + "°" : "–"}</dd></div>
      <div><dt>Visibility</dt><dd>${badge(rating)}</dd></div>
    </dl>
    ${weatherLine(a.weather)}
    ${tech.length ? `<details><summary>Technical details</summary><ul>${tech.map((t) => `<li>${t}</li>`).join("")}</ul></details>` : ""}
  </article>`;
}

export function renderConditions(data) {
  const w = data.weather;
  const heading = `${tonightOrThursday(data)}'s Conditions`;
  if (!w || w.status === "unavailable") {
    const extra = w?.reason === "outOfRange" ? w.message.replace("Weather forecast currently unavailable. ", "") : "Astronomical information is shown below, but weather suitability cannot be assessed.";
    return `<section class="dns-section" aria-labelledby="dns-h-cond"><h2 id="dns-h-cond">${heading}</h2>
      <div class="dns-card dns-card--warn" role="status"><p><strong>Weather forecast currently unavailable.</strong></p><p>${esc(extra)}</p></div></section>`;
  }
  const hours = w.hours.map((h) => `<li class="dns-hour"><strong>${esc(h.label)}</strong>
      <span class="dns-big">${h.cloud != null ? esc(h.cloud) + "%" : "–"}</span><span>cloud</span>
      <span>${badge(h.classification)}</span>
      <span class="dns-small">Rain ${esc(h.precipProb ?? "–")}% · Visibility ${h.visibility != null ? esc(Math.round(h.visibility / 1000)) + " km" : "–"}</span>
      <span class="dns-small">${h.low != null ? `Low ${esc(h.low)}% · Mid ${esc(h.mid)}% · High ${esc(h.high)}%` : ""}</span>
      <span class="dns-small">${h.temp != null ? esc(Math.round(h.temp)) + "°C" : ""} ${h.wind != null ? "· " + esc(Math.round(h.wind)) + " km/h wind" : ""}</span></li>`).join("");
  return `<section class="dns-section" aria-labelledby="dns-h-cond"><h2 id="dns-h-cond">${heading}</h2>
    <div class="dns-card"><p class="dns-summary">Overall conditions: ${badge(w.overall)}</p>
      <p><strong>Best viewing window:</strong> ${esc(w.best.label)} (cloud ${esc(w.best.cloud)}%, rain chance ${esc(w.best.precipProb ?? "–")}%)</p>
      <p><strong>Worst hour:</strong> ${esc(w.worst.label)} (cloud ${esc(w.worst.cloud)}%)</p>
      ${w.visibilityObstructed ? `<p class="dns-warn">Fog or low visibility may significantly obstruct your view.</p>` : ""}
      ${w.message ? `<p class="dns-warn">${esc(w.message)}</p>` : ""}
      <ul class="dns-hours" aria-label="Hourly forecast">${hours}</ul>
      <p class="dns-small">Cloud cover is how much of the sky is covered, not the chance of seeing a particular object.</p></div></section>`;
}

export function renderFeatured(data) {
  const f = data.featured;
  const heading = data.target?.isToday ? "Don't Miss Tonight" : "Don't Miss Thursday";
  const featuredObject = f?.id ? data.objects?.find((item) => item.id === f.id) : null;
  const guidance = f?.how ?? featuredObject?.how ?? "";
  let image = "";
  if (f?.kind === "moon") image = moonPhaseSvg(data.moon);
  else if (f?.kind === "iss") {
    const pass = data.satellites?.iss?.passes?.find((item) => `iss-${new Date(item.start).getTime()}` === f.id);
    if (pass) image = skyPath(pass, "ISS");
  } else if (f?.kind === "starlink") {
    const train = data.satellites?.starlink?.trains?.find((item) => `starlink-${item.groupId}-${new Date(item.start).getTime()}` === f.id);
    if (train) image = skyPath(train, "Starlink train");
  } else if (f?.id) {
    if (featuredObject?.best) image = skyDiagram(featuredObject.best, featuredObject.name);
  }
  let body;
  if (!f) body = `<p>No notable naked-eye sights are predicted for this window.</p>`;
  else body = `<h3><span aria-hidden="true">${esc(f.icon)}</span> ${esc(f.name)}</h3>
    ${image ? `<div class="dns-featured-image">${image}</div>` : ""}
    ${f.special ? "" : `<p class="dns-small">No unusual event is predicted. Here is the best ordinary sight:</p>`}
    <dl class="dns-facts">
      <div><dt>Best time</dt><dd>${esc(f.time)}</dd></div><div><dt>Where to look</dt><dd>${esc(f.where)}</dd></div>
      <div><dt>Confidence</dt><dd>${esc(f.confidence)}</dd></div>
      <div><dt>Visibility</dt><dd>${badge(f.visibility?.rating ?? "Unknown")}</dd></div></dl>
    <p>${esc(f.why)}</p>${guidance ? `<p class="dns-how">${esc(guidance)}</p>` : ""}${weatherLine(f.weather)}`;
  return `<section class="dns-section" aria-labelledby="dns-h-feat"><h2 id="dns-h-feat">⭐ ${heading}</h2><div class="dns-card dns-card--featured">${body}</div></section>`;
}

export function renderThings(data) {
  if (!data.astronomyAvailable) {
    return `<section class="dns-section" aria-labelledby="dns-h-things"><h2 id="dns-h-things">Things to Look For</h2><div class="dns-card dns-card--warn" role="status"><p>Astronomical calculations are currently unavailable, so no sights are shown.</p></div></section>`;
  }
  const list = data.objects.filter((object) => object.id !== data.featured?.id).map(renderObjectCard).join("");
  return `<section class="dns-section" aria-labelledby="dns-h-things"><h2 id="dns-h-things">Things to Look For</h2>
    ${list ? `<div class="dns-grid">${list}</div>` : `<div class="dns-card"><p>No naked-eye sights meet the visibility requirements during this window.</p></div>`}
    ${data.cometStatus === "unavailable" ? `<p class="dns-small">Comet information is currently unavailable.</p>` : ""}</section>`;
}

function weatherWord(data, iso) {
  const hours = data.weather?.hours?.filter((h) => h.cloud != null) ?? [];
  if (!hours.length) return "Forecast unavailable";
  const t = new Date(iso).getTime();
  const h = hours.reduce((a, b) => (Math.abs(new Date(b.time) - t) < Math.abs(new Date(a.time) - t) ? b : a));
  return `${h.classification} (${h.cloud}% cloud)`;
}

export function renderSatellites(data) {
  const { iss, starlink } = data.satellites;
  const stale = (s) => (s.staleWarning ? `<p class="dns-warn">Orbital data is ${esc(s.dataAgeHours)} hours old, so timings may be less accurate.</p>` : "");
  let issHtml;
  if (iss.status !== "ok") issHtml = `<p>${esc(iss.message)}</p>`;
  else if (!iss.passes.length) issHtml = `<p>${esc(iss.message)}</p>${stale(iss)}`;
  else issHtml = iss.passes.map((p) => `${skyPath(p, "ISS")}<dl class="dns-facts"><div><dt>Potential visible pass</dt><dd>${tm(p.start)}</dd></div>
      <div><dt>Duration</dt><dd>${esc(mins(p.durationSeconds))}</dd></div>
      <div><dt>Look</dt><dd>${esc(p.startDirection)} to ${esc(p.endDirection)}</dd></div>
      <div><dt>Max elevation</dt><dd>${esc(p.maxElevation)}°</dd></div>
      <div><dt>Visibility</dt><dd>${esc(p.visibility)}</dd></div>
      <div><dt>Weather</dt><dd>${esc(weatherWord(data, p.start))}</dd></div></dl>`).join("") + stale(iss);
  let slHtml;
  if (starlink.status !== "ok") slHtml = `<p>${esc(starlink.message)}</p>${starlink.reason === "backend-required" ? `<p class="dns-small">ISS and Starlink predictions need the backend service.</p>` : ""}`;
  else if (!starlink.trains.length) slHtml = `<p>${esc(starlink.message)}</p>${stale(starlink)}`;
  else slHtml = starlink.trains.map((t) => `<div class="dns-alert" role="status"><strong>🚀 Potential Starlink Train!</strong>${skyPath(t, "Starlink train")}
      <dl class="dns-facts"><div><dt>Predicted time</dt><dd>${tm(t.start)}</dd></div><div><dt>Duration</dt><dd>${esc(mins(t.durationSeconds))}</dd></div>
      <div><dt>Look</dt><dd>${esc(t.startDirection)} to ${esc(t.endDirection)}</dd></div><div><dt>Max elevation</dt><dd>${esc(t.maxElevation)}°</dd></div>
      <div><dt>Satellites</dt><dd>about ${esc(t.satelliteCount)}</dd></div><div><dt>Weather</dt><dd>${esc(weatherWord(data, t.start))}</dd></div>
      <div><dt>Confidence</dt><dd>${esc(t.confidence)}</dd></div></dl>
      <p class="dns-small">${esc(t.note)}</p>${stale(t)}</div>`).join("");
  return `<section class="dns-section" aria-labelledby="dns-h-sat"><h2 id="dns-h-sat">Satellite Watch</h2><div class="dns-grid">
    <article class="dns-card"><h3><span aria-hidden="true">🛰️</span> International Space Station</h3>${issHtml}</article>
    <article class="dns-card"><h3><span aria-hidden="true">🚀</span> Starlink trains</h3>${slHtml}</article></div></section>`;
}

export function renderMoon(data) {
  const m = data.moon, d = data.darkness;
  const moonHtml = m
    ? `<h3><span aria-hidden="true">${esc(m.icon)}</span> ${esc(m.phase)}</h3><div class="dns-moon-phase-layout">${moonPhaseSvg(m)}${skyDiagram(m.best, "Moon")}</div><p><strong>Illumination: ${esc(m.illumination)}%</strong></p><p>${esc(m.description)}</p><p>${esc(m.effect)}</p>
       <p class="dns-small">Moonrise ${tm(m.rise)} · Moonset ${tm(m.set)}</p>`
    : `<p>Moon information is currently unavailable.</p>`;
  const darkHtml = d
    ? `<h3><span aria-hidden="true">🌑</span> Darkness</h3><p>At 6 pm: ${esc(d.startStage)}. At 9 pm: ${esc(d.endStage)}.</p>
       <p>${d.astronomicallyDarkInWindow ? "Full astronomical darkness is reached during your walk, so faint stars and the Milky Way are possible." : "The sky never becomes fully dark during this window, so only brighter objects are visible."}</p>
       <p class="dns-small">Sunset ${tm(d.sunset)} · Astronomical darkness from ${d.astronomicalDusk ? tm(d.astronomicalDusk) : "not reached during this window"}</p>`
    : `<p>Darkness information is currently unavailable.</p>`;
  return `<section class="dns-section" aria-labelledby="dns-h-moon"><h2 id="dns-h-moon">Moon and Darkness</h2><div class="dns-grid"><article class="dns-card">${moonHtml}</article><article class="dns-card">${darkHtml}</article></div></section>`;
}

export function renderSources(data, meta = {}) {
  const items = data.sources.map((s) => `<li>${s.ok ? "✓" : "✗"} <a href="${esc(s.url)}" rel="noopener">${esc(s.name)}</a> – ${esc(s.purpose)}${s.ok ? "" : " (unavailable)"}</li>`).join("");
  const when = new Date(meta.fetchedAt ?? data.generatedAt).toLocaleString("en-GB", { timeZone: data.target.timezone });
  return `<section class="dns-section" aria-labelledby="dns-h-src"><h2 id="dns-h-src">Data Sources</h2><div class="dns-card"><ul>${items}</ul>
    <p class="dns-small">Last successful update: ${esc(when)}${meta.cached ? " (cached)" : ""}${meta.mode === "browser" ? " · Calculated in your browser (no backend)" : ""}</p>
    <p class="dns-small">Predictions are heuristic, assume an unobstructed horizon and can change. Visibility scores are suitability ratings, not probabilities.</p></div></section>`;
}

export function renderHeader(data, nightMode) {
  return `<header class="dns-header"><div><p class="dns-kicker">Dartmoor Thursday Night Sky</p><h1>${esc(data.target.label)}</h1>
    <p class="dns-window">${esc(data.target.window)} · Location: ${esc(data.location.name)}</p></div>
    <div class="dns-night"><button type="button" class="dns-btn dns-toggle" data-action="night" aria-pressed="${nightMode ? "true" : "false"}"><span aria-hidden="true">🔴</span> Night Vision Mode</button>
    <p class="dns-small">Red light preserves night vision. You may still need to reduce your device's screen brightness.</p></div></header>`;
}

export function renderWidget(data, { nightMode = false, meta = {} } = {}) {
  const notes = [];
  if (meta.mode === "browser" && [data.satellites?.iss, data.satellites?.starlink].some((item) => item?.status === "unavailable" && item?.reason === "backend-required")) {
    notes.push("Some satellite predictions need backend support, so only available results are shown.");
  }
  if (meta.cached && meta.backendError) notes.push("Showing saved data because the latest update failed.");
  return `${renderHeader(data, nightMode)}${notes.map((n) => `<p class="dns-banner" role="status">${esc(n)}</p>`).join("")}
    ${renderConditions(data)}${renderFeatured(data)}${renderThings(data)}${renderSatellites(data)}${renderMoon(data)}${renderSources(data, meta)}`;
}

export function renderSummary(data, { fullUrl = "dartmoor-night-sky.html" } = {}) {
  const weather = data.weather?.status === "unavailable"
    ? { rating: "Unknown", detail: "Forecast unavailable" }
    : { rating: data.weather.overall, detail: `Cloud ${data.weather.best.cloud}% · Rain ${data.weather.best.precipProb ?? "–"}%` };
  const featured = data.featured;
  const moon = data.moon;
  const targetDate = new Date(`${data.target.date}T12:00:00Z`);
  const summaryDate = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(targetDate);
  const shortDate = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(targetDate);
  return `<section class="dns-summary-widget" aria-label="Dartmoor Thursday night sky summary">
    <div class="dns-summary-widget__title">
      <span class="dns-kicker">Dartmoor sky</span>
      <strong><span class="dns-summary-widget__date-full">${esc(summaryDate)}</span><span class="dns-summary-widget__date-short" aria-hidden="true">${esc(shortDate)}</span></strong>
      <span class="dns-small dns-summary-widget__desktop">${esc(data.target.window)}</span>
    </div>
    <div class="dns-summary-widget__conditions">
      ${badge(weather.rating)}
      <span class="dns-summary-widget__desktop">${esc(weather.detail)}</span>
    </div>
    <div class="dns-summary-widget__featured">
      <span class="dns-small">Don’t miss</span>
      <strong>${featured ? `<span aria-hidden="true">${esc(featured.icon)}</span> ${esc(featured.name)}` : "Sky guide"}</strong>
      <span class="dns-small dns-summary-widget__desktop">${featured ? esc(featured.time) : "See the full guide"}</span>
    </div>
    <div class="dns-summary-widget__moon dns-summary-widget__desktop">
      <span class="dns-small dns-summary-widget__moon-label">Moon</span>
      ${moon ? moonPhaseSvg(moon) : ""}
      <strong class="dns-summary-widget__moon-full">${moon ? esc(moon.phase) : "Unavailable"}</strong>
      <span class="dns-small dns-summary-widget__moon-full">${moon ? `${esc(moon.illumination)}% illuminated` : ""}</span>
      <strong class="dns-summary-widget__moon-short">${moon ? `${esc(moon.illumination)}% illuminated` : "Unavailable"}</strong>
    </div>
    <a class="dns-btn dns-summary-widget__link" href="${esc(fullUrl)}">Full sky guide <span aria-hidden="true">→</span></a>
  </section>`;
}
