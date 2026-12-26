// All tunable values live here. Heuristic thresholds are documented in README.md.
export const CONFIG = {
  location: {
    name: "Dartmoor, Devon",
    latitude: 50.57,
    longitude: -3.96,
    elevation: 350 // metres, approximate; configurable
  },
  timezone: "Europe/London",
  observingWindow: { dayOfWeek: 4, startHour: 18, endHour: 21 },
  equipment: "naked-eye",
  weather: { goodCloudCover: 25, moderateCloudCover: 60, poorPrecipProbability: 50, foggyVisibilityM: 5000, denseFogVisibilityM: 1000 },
  sampling: { stepMinutes: 10 },
  visibility: {
    minAltitudeDeg: 8, // recommended minimum altitude (unobstructed horizon assumed)
    maxLimitingMagnitude: 5.8, // faintest star on a dark, moonless Dartmoor night
    extinctionPerAirmass: 0.25,
    milkyWayMinAltitude: 25,
    deepSkyMinAltitude: 25
  },
  satellites: {
    observerMaxSunAltitude: -6, // observer must be at least in nautical-ish darkness (civil twilight end)
    minPassElevationDeg: 10,
    stepSeconds: 5,
    tleStaleHours: 72,
    starlink: {
      recentLaunchDays: 30,
      maxTrainAgeDays: 21, // trains disperse as satellites raise orbit
      minSatellites: 5,
      maxNeighbourSeparationDeg: 4,
      maxGapSeconds: 60,
      standardMagnitudeAt1000km: 6.0 // crude brightness model: mag = this + 5*log10(range/1000 km); a satellite counts only if brighter than the sky's limiting magnitude
    }
  },
  comets: { maxMagnitude: 6.0 },
  cacheTtlMinutes: { weather: 90, astronomy: 360, satellites: 180, tle: 180, launches: 360, comets: 720, client: 30 },
  sources: {
    openMeteo: "https://api.open-meteo.com/v1/forecast",
    celestrakTle: "https://celestrak.org/NORAD/elements/gp.php",
    celestrakSatcat: "https://celestrak.org/satcat/records.php",
    cobs: "https://cobs.si/api/comet_list.api",
    horizons: "https://ssd.jpl.nasa.gov/api/horizons.api"
  },
  requestTimeoutMs: 12000,
  backendUrl: "/api/night-sky"
};

export function mergeConfig(base, over = {}) {
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const [k, v] of Object.entries(over)) {
    out[k] = v && typeof v === "object" && !Array.isArray(v) && base[k] && typeof base[k] === "object" ? mergeConfig(base[k], v) : v;
  }
  return out;
}
