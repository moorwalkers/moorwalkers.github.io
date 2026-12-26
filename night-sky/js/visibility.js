// Reusable visibility assessment.
// The score is a heuristic suitability rating (0-100), NOT a calibrated probability of seeing an object.
const clamp = (x, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, x));
const CONFIDENCE = { high: 1, medium: 0.85, low: 0.65 };

export function ratingFor(score) {
  if (score == null) return "Unknown";
  if (score >= 70) return "Good";
  if (score >= 45) return "Fair";
  if (score >= 20) return "Poor";
  return "Very poor";
}

export function weatherFactor(w) {
  if (!w || w.cloud == null) return null;
  let f = 1 - 0.9 * (w.cloud / 100);
  if ((w.precipProb ?? 0) >= 50 || (w.precip ?? 0) > 0.2) f *= 0.5;
  if (w.visibility != null) f *= w.visibility < 1000 ? 0.3 : w.visibility < 5000 ? 0.7 : 1;
  return f;
}

/**
 * @param {object} i
 * @param {boolean} i.visible astronomical visibility (above horizon, dark enough, bright enough)
 * @param {number|null} i.altitude degrees
 * @param {number|null} i.margin magnitudes brighter than the faintest visible star at that moment
 * @param {boolean} [i.inWindow]
 * @param {string} [i.equipment]
 * @param {object|null} [i.weather] hour row from the weather module
 * @param {"high"|"medium"|"low"|null} [i.confidence]
 */
export function scoreVisibility(i) {
  const equipment = i.equipment ?? "naked-eye";
  if (equipment !== "naked-eye") return { rating: "Not recommended", score: 0, equipment, reason: "Requires optical equipment" };
  if (i.inWindow === false || i.visible === false) return { rating: "Not visible", score: 0, equipment, reason: "Not visible during the observing window" };
  if (i.altitude == null || i.margin == null) return { rating: "Unknown", score: null, equipment, reason: "Missing inputs" };
  const astro = 0.55 * clamp((i.margin / 3) * 100) + 0.45 * clamp(((i.altitude - 5) / 40) * 100);
  const wf = weatherFactor(i.weather);
  const cf = CONFIDENCE[i.confidence] ?? 1;
  const score = Math.round(astro * (wf ?? 1) * cf);
  return {
    rating: ratingFor(score), score, equipment, weatherKnown: wf != null,
    components: { astronomical: Math.round(astro), weatherFactor: wf == null ? null : Math.round(wf * 100) / 100, confidenceFactor: cf }
  };
}

export function weatherSummary(w) {
  if (!w) return { available: false };
  return { available: true, cloudCover: w.cloud, precipitationProbability: w.precipProb, visibilityM: w.visibility, rating: w.rating };
}

export function assessObject(obj, weatherHour, inWindow = true) {
  const visibility = scoreVisibility({
    visible: true, inWindow, altitude: obj.best?.alt ?? null, margin: obj.margin ?? null, equipment: obj.equipment,
    weather: weatherHour, confidence: obj.confidence ?? null
  });
  return {
    object: obj.name, visible: visibility.rating !== "Not visible" && visibility.rating !== "Not recommended", equipment: obj.equipment,
    bestViewingTime: obj.best?.label ?? null, direction: obj.best?.direction ?? null, altitude: obj.best?.alt ?? null,
    visibility: { rating: visibility.rating, score: visibility.score }, weather: weatherSummary(weatherHour), scoring: visibility
  };
}
