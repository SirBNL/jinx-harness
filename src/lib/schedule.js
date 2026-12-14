// Scheduling uses whole epoch seconds. A wall time is a local calendar reading
// encoded as UTC so date arithmetic stays independent of the host timezone.
const DAY = 86400;
const DEFAULT_ZONE = "Asia/Tehran";
const formats = new Map();

export function asciiDigits(s) {
  return String(s).replace(/[۰-۹٠-٩]/g, d => String(d.charCodeAt(0) & 15));
}

export function parseHHMM(s) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(asciiDigits(s).trim());
  if (!match || +match[1] > 23 || +match[2] > 59) return null;
  return +match[1] * 60 + +match[2];
}

function wallTime(sec, zone) {
  let fmt = formats.get(zone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-GB", {
      timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
    });
    if (formats.size >= 32) formats.delete(formats.keys().next().value);
    formats.set(zone, fmt);
  }
  const parts = {};
  for (const { type, value } of fmt.formatToParts(sec * 1000)) {
    if (type !== "literal") parts[type] = Number(value);
  }
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) / 1000;
}

export function getLocalClock(atSec, tz) {
  let local;
  try { local = wallTime(atSec, tz || DEFAULT_ZONE); }
  catch { local = atSec; } // Legacy quiet hours and digest preferences fall back to UTC.
  const iso = new Date(local * 1000).toISOString();
  const hhmm = iso.slice(11, 16);
  return { minutes: parseHHMM(hhmm), dayKey: iso.slice(0, 10), hhmm };
}

function nextOccurrence(zone, from, clock, dow) {
  const minutes = parseHHMM(clock);
  if (minutes === null) return null;
  const midnight = Math.floor(wallTime(from, zone) / DAY) * DAY;
  const today = new Date(midnight * 1000).getUTCDay() || 7;
  const days = dow ? (dow - today + 7) % 7 : 0;
  let target = midnight + days * DAY + minutes * 60;
  // Sample the UTC offsets on either side of a possible DST change. Round
  // trips reject nonexistent minutes. In a repeated hour only the first
  // occurrence counts, even when rescheduling after the first delivery.
  for (let i = 0; i < 3; i++, target += (dow ? 7 : 1) * DAY) {
    let first = Infinity;
    for (const sample of [target - DAY, target + DAY]) {
      const candidate = target - (wallTime(sample, zone) - sample);
      if (candidate < first && wallTime(candidate, zone) === target) first = candidate;
    }
    if (Number.isFinite(first) && first > from) return first;
  }
  return null;
}

export function computeNext(when, fromSec, tz = DEFAULT_ZONE) {
  if (!when || typeof when !== "object" || !Number.isSafeInteger(fromSec)) return null;
  const fields = ["unix", "delay_sec", "interval_min", "daily", "weekly"].filter(k => when[k] != null);
  if (fields.length !== 1) return null;
  const key = fields[0];
  const value = when[key];
  if (key === "daily" || key === "weekly") {
    const weekly = key === "weekly";
    const dow = weekly ? Number(value.dow ?? value.day) : null;
    if (weekly && (!Number.isInteger(dow) || dow < 1 || dow > 7)) return null;
    const time = weekly ? value.time : value;
    if (typeof time !== "string") return null;
    try { return nextOccurrence(tz, fromSec, time, dow); }
    catch (e) {
      if (e instanceof RangeError) return null;
      throw e;
    }
  }
  if (!Number.isFinite(value) || value <= 0) return null;
  let at;
  if (key === "unix") at = Math.round(value);
  if (key === "delay_sec") at = fromSec + Math.max(5, Math.round(value));
  if (key === "interval_min") at = fromSec + Math.max(60, Math.round(value * 60));
  return at > fromSec && at <= 8640000000000 ? at : null;
}

export function isRecurring(when) {
  return !!(when && (when.daily || when.weekly || when.interval_min));
}

export function advanceRecurring(task, firedAt, tz) {
  const when = task.payload?.when ?? task.payload?.schedule;
  return isRecurring(when) ? computeNext(when, firedAt, tz) : null;
}
