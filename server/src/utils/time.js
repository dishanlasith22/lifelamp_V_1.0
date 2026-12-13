/** Offset (ms) of an IANA timezone at a given instant. */
function tzOffsetMs(timeZone, date) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(date)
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
  return asUtc - date.getTime();
}

/**
 * Convert a local wall-clock time ("YYYY-MM-DDTHH:mm") in `timeZone` to a UTC Date.
 * Returns null for unparseable input.
 */
export function zonedLocalToUtc(local, timeZone) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(String(local ?? ''));
  if (!m) return null;
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  if (Number.isNaN(guess)) return null;
  let utc = guess - tzOffsetMs(timeZone, new Date(guess));
  utc = guess - tzOffsetMs(timeZone, new Date(utc)); // second pass handles DST edges
  return new Date(utc);
}

/** "2026-12-14 09:30 (Monday)" in the user's timezone, for the prompt. */
export function nowLocalString(timeZone, now = new Date()) {
  const f = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'long',
  }).formatToParts(now);
  const p = Object.fromEntries(f.map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute} (${p.weekday})`;
}

/** Local calendar date "YYYY-MM-DD" in an IANA timezone (falls back to UTC for unknown zones). */
export function localDateString(timeZone, at = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(at);
  } catch {
    return at.toISOString().slice(0, 10);
  }
}

/** Monday (YYYY-MM-DD) of the current week in the user's timezone — same rule as SQL user_week_start(). */
export function weekStartLocal(timeZone, at = new Date()) {
  const day = localDateString(timeZone, at);
  const d = new Date(`${day}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // Monday = 0
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}
