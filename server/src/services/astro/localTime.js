// Local wall-clock time in an IANA time zone → UTC, with the zone's history (e.g. Asia/Colombo was +6:30 and
// +6:00 between 1996 and 2006). Uses the ICU time zone data built into Node, so no extra dependency.
import { AppError } from '../../utils/errors.js';

const formatters = new Map();
function formatter(tz) {
  let f = formatters.get(tz);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        hourCycle: 'h23',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
        second: 'numeric',
      });
    } catch {
      throw new AppError(400, 'BAD_TIMEZONE', 'Unknown time zone for this place.');
    }
    formatters.set(tz, f);
  }
  return f;
}

/** Offset of `tz` from UTC at the instant `ms`, in milliseconds (local - UTC). */
export function zoneOffsetMs(tz, ms) {
  const parts = Object.fromEntries(
    formatter(tz)
      .formatToParts(new Date(ms))
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(
    +parts.year,
    +parts.month - 1,
    +parts.day,
    +parts.hour,
    +parts.minute,
    +parts.second,
  );
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/**
 * UTC instant of a local date and time. In a daylight-saving gap the later offset is used; in an overlap the
 * earlier instant (the first time the clock showed it).
 * @returns {Date}
 */
export function zonedToUtc({ year, month, day, hour = 0, minute = 0 }, tz) {
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const H = 36 * 3600_000;
  const before = zoneOffsetMs(tz, wall - H);
  const offsets = [...new Set([before, zoneOffsetMs(tz, wall), zoneOffsetMs(tz, wall + H)])];
  const valid = offsets.map((o) => wall - o).filter((utc) => zoneOffsetMs(tz, utc) === wall - utc);
  if (valid.length) return new Date(Math.min(...valid));
  return new Date(wall - before); // in a gap: read the clock with the offset from before the change
}
