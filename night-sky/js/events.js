// Special-event detection and ranking.
import { scoreVisibility } from "./visibility.js";
import { weatherAt } from "./weather.js";
import { formatClock } from "./dates.js";
import { lookPhrase } from "./astronomy.js";

const CONF = { high: 1, medium: 0.85, low: 0.65 };

function interestFor(o) {
  switch (o.kind) {
    case "meteor-shower": return o.nearPeak ? 80 : 35;
    case "comet": return 75;
    case "conjunction": return 70;
    case "milky-way": return 55;
    case "planet": return { Venus: 60, Jupiter: 55, Mercury: 52, Mars: 45, Saturn: 45 }[o.name] ?? 40;
    case "deep-sky": return 35;
    case "constellation": return 30;
    case "star": return 25;
    default: return 20;
  }
}

const SPECIAL = new Set(["meteor-shower", "comet", "conjunction", "milky-way", "starlink", "iss"]);

function rankValue(interest, score, confidence) {
  return (0.5 * interest + 0.5 * (score ?? 30)) * (CONF[confidence] ?? 1);
}

function dirText(a, b) { return a === b ? `towards the ${a.toLowerCase()}` : `from the ${a.toLowerCase()} to the ${b.toLowerCase()}`; }

export function rankEvents({ objects, satellites, weather, moon, config }) {
  const cands = [];
  const tz = config.timezone;

  for (const o of objects) {
    if (!o.best) continue;
    cands.push({
      id: o.id, kind: o.kind, name: o.name, icon: o.icon, special: SPECIAL.has(o.kind) && (o.kind !== "meteor-shower" || o.nearPeak),
      time: o.best.label, where: lookPhrase(o.best),
      why: o.description, how: o.how, weather: o.assessment?.weather ?? { available: false }, confidence: o.confidence ?? "high",
      visibility: o.assessment?.visibility ?? { rating: "Unknown", score: null }, interest: interestFor(o)
    });
  }

  const trains = satellites?.starlink?.status === "ok" ? satellites.starlink.trains ?? [] : [];
  for (const t of trains) {
    const w = weatherAt(weather, t.start);
    const vis = scoreVisibility({ visible: true, altitude: t.maxElevation, margin: 2, weather: w, confidence: t.confidence });
    cands.push({
      id: `starlink-${t.groupId}-${t.start.getTime()}`, kind: "starlink", name: "Potential Starlink Train!", icon: "🚀", special: true,
      time: formatClock(t.start, tz), where: `Look ${dirText(t.startDirection, t.endDirection)}, up to ${t.maxElevation}° high.`,
      why: `About ${t.satelliteCount} satellites in a line, travelling together shortly after launch.`,
      weather: w ? { available: true, cloudCover: w.cloud, precipitationProbability: w.precipProb, rating: w.rating } : { available: false },
      confidence: t.confidence, visibility: { rating: vis.rating, score: vis.score }, interest: 100
    });
  }

  const passes = satellites?.iss?.status === "ok" ? satellites.iss.passes ?? [] : [];
  for (const p of passes) {
    const w = weatherAt(weather, p.start);
    const vis = scoreVisibility({ visible: true, altitude: p.maxElevation, margin: 3, weather: w, confidence: "high" });
    cands.push({
      id: `iss-${p.start.getTime()}`, kind: "iss", name: "International Space Station", icon: "🛰️", special: p.maxElevation >= 40,
      time: formatClock(p.start, tz), where: `Look ${dirText(p.startDirection, p.endDirection)}, up to ${p.maxElevation}° high.`,
      why: "The ISS is the brightest human-made object in the sky, crossing in a few minutes.",
      weather: w ? { available: true, cloudCover: w.cloud, precipitationProbability: w.precipProb, rating: w.rating } : { available: false },
      confidence: "high", visibility: { rating: vis.rating, score: vis.score }, interest: p.maxElevation >= 40 ? 85 : 60
    });
  }

  for (const c of cands) c.rank = Math.round(rankValue(c.interest, c.visibility.score, c.confidence) * 10) / 10;
  const specials = cands.filter((c) => c.special && c.visibility.rating !== "Not visible").sort((a, b) => b.rank - a.rank);
  if (specials.length) return { featured: { ...specials[0], special: true }, ranked: cands.sort((a, b) => b.rank - a.rank) };

  const ordinary = cands.filter((c) => ["planet", "constellation", "star", "deep-sky"].includes(c.kind)).sort((a, b) => b.rank - a.rank);
  if (ordinary.length) return { featured: { ...ordinary[0], special: false }, ranked: cands.sort((a, b) => b.rank - a.rank) };

  if (moon?.aboveHorizon && moon.illumination >= 5) {
    return {
      featured: {
        id: "moon", kind: "moon", name: `${moon.phase}`, icon: moon.icon, special: false, time: moon.best.label,
        where: `Look towards the ${moon.best.direction.toLowerCase()}, about ${moon.best.alt}° above the horizon.`, why: moon.description,
        weather: { available: false }, confidence: "high", visibility: { rating: "Unknown", score: null }
      }, ranked: cands
    };
  }
  return { featured: null, ranked: cands };
}
