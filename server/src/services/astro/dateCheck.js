// Does a typed birth date belong to a saved chart? (Trait QR, admin decision Dec 2026: the owner must not be able
// to put a false birth date in the QR.) The chart stores no birth date (guardrail 2), but its planet positions
// pin the birth moment: the Moon moves ~13° a day and is stored to 0.0001° (well under a second of time), the Sun,
// Jupiter and Saturn fix the day and the year. The birth place's time zone is not stored, so the UTC offset is
// limited instead: with a known birth time the stored lagna (ascendant) gives the birth longitude for every
// latitude, and a time zone is never more than ~3.5 h from longitude / 15 (DST and wide zones included); without
// a known time every offset (-12 .. +14 h) is allowed but the weekday (vara) must match exactly. The sunrise-based
// weekday rules out more neighbouring days. What is left: for births within about 4 hours of midnight (known
// time), the date one day before or after can also pass; any other date is refused.
import * as A from 'astronomy-engine';
import { siderealPositions, trueAyanamsa, tropicalAscendant } from './ephemeris.js';

const H = 3_600_000;
const MARGIN = H; // local mean time before standard zones, rounding of stored positions
const TOL = 0.05; // degrees: the Sun moves ~1°/day, the Moon ~13°/day
const OTHERS = ['sun', 'mercury', 'venus', 'mars', 'jupiter', 'saturn', 'rahu'];
const wrap180 = (x) => ((((x + 180) % 360) + 360) % 360) - 180;
const ZONE_SLACK = 3.5; // hours a legal time zone may differ from longitude / 15
const ALL_OFFSETS = [[-12 * H - MARGIN, 14 * H + MARGIN]];

/**
 * UTC offsets (ms, as [from, to] intervals) that fit a known birth moment and the stored lagna: for each latitude
 * where people live, the longitude whose ascendant is the stored one, ± ZONE_SLACK.
 */
function offsetsFromLagna(ms, lagna) {
  const time = A.MakeTime(new Date(ms));
  const ayan = trueAyanamsa(time);
  const gap = (lat, lon) => wrap180(tropicalAscendant(time, lat, lon) - ayan - lagna);
  const out = [];
  for (let lat = -56; lat <= 70; lat += 2) {
    // The ascendant rises with local sidereal time, i.e. with longitude: one crossing of the stored value.
    for (let lon = -180; lon < 180; lon += 15) {
      let a = lon;
      let b = lon + 15;
      const fa = gap(lat, a);
      const fb = gap(lat, b);
      if (!(fa <= 0 && fb >= 0 && fb - fa < 90)) continue;
      for (let i = 0; i < 25; i++) {
        const mid = (a + b) / 2;
        if (gap(lat, mid) < 0) a = mid;
        else b = mid;
      }
      const centre = ((a + b) / 2 / 15) * H;
      for (const shift of [-24 * H, 0, 24 * H]) {
        const from = Math.max(centre + shift - ZONE_SLACK * H - MARGIN, ALL_OFFSETS[0][0]);
        const to = Math.min(centre + shift + ZONE_SLACK * H + MARGIN, ALL_OFFSETS[0][1]);
        if (from <= to) out.push([from, to]);
      }
    }
  }
  return out.length ? out : ALL_OFFSETS;
}

/** Moon longitude minus the stored one, in -180..180 (rises with time: the Moon never goes retrograde). */
function moonGap(ms, stored) {
  return wrap180(siderealPositions(new Date(ms), null).grahas.moon.lon - stored);
}

/** The UTC moment in [from, to] when the Moon was at the stored longitude, or null. */
function moonMoment(stored, from, to) {
  let lo = from;
  let hi = to;
  const flo = moonGap(lo, stored);
  const fhi = moonGap(hi, stored);
  if (Math.abs(flo) > 90 || Math.abs(fhi) > 90 || flo > TOL || fhi < -TOL) return null;
  if (flo >= 0) return lo;
  if (fhi <= 0) return hi;
  for (let i = 0; i < 40 && hi - lo > 1000; i++) {
    const mid = (lo + hi) / 2;
    if (moonGap(mid, stored) < 0) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * @param {object} chart saved chart JSON (chart.js)
 * @param {{year:number, month:number, day:number}} date the local birth date the owner typed
 * @returns {boolean} true when the chart could have been made for this date
 */
export function birthDateMatchesChart(chart, { year, month, day }) {
  const stored = chart?.grahas?.moon?.lon;
  if (typeof stored !== 'number') return false;
  const d0 = Date.UTC(year, month - 1, day); // local midnight if the offset were 0
  const unknown = chart.timeAccuracy === 'unknown';
  const weekday = new Date(d0).getUTCDay();
  const vara = chart.panchanga?.vara;

  // The vara counts from sunrise: born before sunrise = the weekday before the civil date.
  let beforeSunrise = false;
  if (Number.isInteger(vara) && vara !== weekday) {
    if (unknown || !chart.panchanga?.sunriseKnown || (vara + 1) % 7 !== weekday) return false;
    beforeSunrise = true;
  }

  // Local time window of the typed date (the time itself is not known here).
  const [first, last] = unknown
    ? [12 * H, 12 * H] // an unknown time is saved at local noon
    : beforeSunrise
      ? [0, 14 * H] // sunrise is before 14:00 wherever the Sun rises that day
      : [0, 24 * H];
  // Birth moment (UTC) from the Moon, searched over every possible offset.
  const t = moonMoment(stored, d0 + first - 14 * H - MARGIN, d0 + last + 12 * H + MARGIN);
  if (t == null) return false;

  const pos = siderealPositions(new Date(t), null).grahas;
  const planetsMatch = OTHERS.every((g) => {
    const lon = chart.grahas[g]?.lon;
    return typeof lon === 'number' && Math.abs(wrap180(pos[g].lon - lon)) <= TOL;
  });
  if (!planetsMatch) return false;

  // Local time = t + offset must fall on the typed date for an offset that fits the birth longitude.
  const lagna = chart.lagna?.lon;
  const offsets = !unknown && typeof lagna === 'number' ? offsetsFromLagna(t, lagna) : ALL_OFFSETS;
  const need = [d0 + first - t, d0 + last - t];
  return offsets.some(([from, to]) => from <= need[1] && to >= need[0]);
}
