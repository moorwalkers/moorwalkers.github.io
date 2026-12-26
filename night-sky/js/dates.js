// Europe/London date handling. Never uses the visitor's local timezone.
const fmtCache = new Map();
function fmt(tz) {
  if (!fmtCache.has(tz)) {
    fmtCache.set(tz, new Intl.DateTimeFormat("en-GB", {
      timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", weekday: "short"
    }));
  }
  return fmtCache.get(tz);
}
const DOW = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function zonedParts(date, tz = "Europe/London") {
  const p = {};
  for (const { type, value } of fmt(tz).formatToParts(date)) p[type] = value;
  return {
    year: +p.year, month: +p.month, day: +p.day, hour: +p.hour % 24, minute: +p.minute, second: +p.second,
    weekday: DOW[p.weekday]
  };
}

// Convert a wall-clock time in tz to a UTC Date (handles GMT/BST, including transition days).
export function zonedTimeToUtc(year, month, day, hour, minute = 0, tz = "Europe/London") {
  const wanted = Date.UTC(year, month - 1, day, hour, minute);
  let guess = wanted;
  for (let i = 0; i < 3; i++) {
    const p = zonedParts(new Date(guess), tz);
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    const diff = wanted - asUtc;
    if (diff === 0) break;
    guess += diff;
  }
  return new Date(guess);
}

function addDays(y, m, d, n) {
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return { year: t.getUTCFullYear(), month: t.getUTCMonth() + 1, day: t.getUTCDate() };
}

export function buildTarget(ymd, config) {
  const { timezone, observingWindow: w } = config;
  const start = zonedTimeToUtc(ymd.year, ymd.month, ymd.day, w.startHour, 0, timezone);
  const end = zonedTimeToUtc(ymd.year, ymd.month, ymd.day, w.endHour, 0, timezone);
  const iso = `${ymd.year}-${String(ymd.month).padStart(2, "0")}-${String(ymd.day).padStart(2, "0")}`;
  return { ...ymd, iso, start, end, startHour: w.startHour, endHour: w.endHour, timezone };
}

export function getTargetDate(now = new Date(), config) {
  const { timezone, observingWindow: w } = config;
  const p = zonedParts(now, timezone);
  let add = (w.dayOfWeek - p.weekday + 7) % 7;
  if (add === 0 && p.hour >= w.endHour) add = 7;
  return buildTarget(addDays(p.year, p.month, p.day, add), config);
}

export function targetFromIso(iso, config) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  if (!m) throw new Error("Invalid date, expected YYYY-MM-DD");
  const ymd = { year: +m[1], month: +m[2], day: +m[3] };
  const check = new Date(Date.UTC(ymd.year, ymd.month - 1, ymd.day));
  if (check.getUTCMonth() + 1 !== ymd.month || check.getUTCDate() !== ymd.day) throw new Error("Invalid calendar date");
  return buildTarget(ymd, config);
}

export function formatTime(date, tz = "Europe/London") {
  const p = zonedParts(date, tz);
  const h12 = p.hour % 12 === 0 ? 12 : p.hour % 12;
  const mm = p.minute === 0 ? "" : `:${String(p.minute).padStart(2, "0")}`;
  return `${h12}${mm} ${p.hour < 12 ? "am" : "pm"}`;
}

export function formatClock(date, tz = "Europe/London") {
  const p = zonedParts(date, tz);
  return `${p.hour % 12 === 0 ? 12 : p.hour % 12}:${String(p.minute).padStart(2, "0")} ${p.hour < 12 ? "am" : "pm"}`;
}

export function formatDateLong(target) {
  const d = new Date(Date.UTC(target.year, target.month - 1, target.day, 12));
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(d);
}

export function formatWindow(target) {
  return `${formatTime(target.start, target.timezone)} – ${formatTime(target.end, target.timezone)}`;
}
