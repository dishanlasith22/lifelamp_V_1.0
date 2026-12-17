// The My Stars chart: lagna, 9 grahas, whole-sign houses, D1 / D9 / D10, panchanga and Vimshottari dasha.
// Input is the birth moment and place; the output holds NO birth date, time or place (only what the chart needs).
import * as A from 'astronomy-engine';
import { GRAHAS, norm360, siderealPositions } from './ephemeris.js';
import { ganaKey, karanaKey, nadiKey } from './constants.js';
import { vimshottari } from './dasha.js';
import { zonedToUtc } from './localTime.js';

// 2: dasha periods carry the age at their start.
export const ENGINE_VERSION = 2;
const NAK = 360 / 27;
const r4 = (x) => Math.round(x * 1e4) / 1e4;

export const rashiOf = (lon) => Math.floor(norm360(lon) / 30);
export const nakshatraOf = (lon) => Math.floor(norm360(lon) / NAK);
export const padaOf = (lon) => Math.floor((norm360(lon) % NAK) / (NAK / 4)) + 1;
/** D9: each sign is cut into 9 parts of 3°20'; counting continues from Mesha through the zodiac. */
export const navamsaOf = (lon) => Math.floor(norm360(lon) / (10 / 3)) % 12;
/** D10: 3° parts; odd signs count from the sign itself, even signs from the 9th sign from it. */
export function dasamsaOf(lon) {
  const s = rashiOf(lon);
  const part = Math.floor((norm360(lon) % 30) / 3);
  return s % 2 === 0 ? (s + part) % 12 : (s + 8 + part) % 12;
}

function point(lon, lagnaRashi) {
  const rashi = rashiOf(lon);
  return {
    lon: r4(lon),
    rashi,
    deg: r4(norm360(lon) % 30),
    nakshatra: nakshatraOf(lon),
    pada: padaOf(lon),
    navamsa: navamsaOf(lon),
    dasamsa: dasamsaOf(lon),
    house: lagnaRashi == null ? null : ((rashi - lagnaRashi + 12) % 12) + 1,
  };
}

function panchanga(sun, moon) {
  const diff = norm360(moon - sun);
  const tithi = Math.floor(diff / 12) + 1;
  const nak = nakshatraOf(moon);
  return {
    tithi,
    paksha: tithi <= 15 ? 'shukla' : 'krishna',
    nakshatra: nak,
    pada: padaOf(moon),
    yoga: Math.floor(norm360(sun + moon) / NAK) + 1,
    karana: karanaKey(Math.floor(diff / 6)),
    gana: ganaKey(nak),
    nadi: nadiKey(nak),
  };
}

/**
 * Weekday (vara) of the Sinhala / Hindu day, which starts at sunrise: born before sunrise = the day before.
 * Where the Sun does not rise that day (polar regions) the civil weekday is used.
 */
function vara(birthUtc, date, tz, place) {
  const civil = new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay();
  const midnight = zonedToUtc({ ...date, hour: 0, minute: 0 }, tz);
  const rise = A.SearchRiseSet(A.Body.Sun, new A.Observer(place.lat, place.lon, 0), +1, midnight, 1);
  if (!rise || rise.date.getTime() - midnight.getTime() > 86400_000)
    return { vara: civil, sunriseKnown: false };
  return { vara: birthUtc < rise.date ? (civil + 6) % 7 : civil, sunriseKnown: true };
}

/**
 * Compute the chart.
 * @param {object} input
 * @param {{year:number, month:number, day:number}} input.date local birth date
 * @param {{hour:number, minute:number}|null} input.time local birth time (null = unknown)
 * @param {'exact'|'about'|'unknown'} input.timeAccuracy
 * @param {{lat:number, lon:number, timezone:string}} input.place
 */
export function computeChart({ date, time, timeAccuracy, place }) {
  const unknown = timeAccuracy === 'unknown' || !time;
  // DECISION: an unknown birth time uses local noon; the lagna and houses are not given (they change every ~2 h).
  const clock = unknown ? { hour: 12, minute: 0 } : time;
  const birth = zonedToUtc({ ...date, ...clock }, place.timezone);
  const pos = siderealPositions(birth, place);
  const lagnaLon = unknown ? null : pos.lagna;
  const lagnaRashi = lagnaLon == null ? null : rashiOf(lagnaLon);

  const grahas = {};
  for (const g of GRAHAS) {
    grahas[g] = {
      ...point(pos.grahas[g].lon, lagnaRashi),
      retro: pos.grahas[g].retro,
      speed: r4(pos.grahas[g].speed),
    };
  }
  const moon = pos.grahas.moon.lon;
  const sun = pos.grahas.sun.lon;

  // What could be different within the birth-time window (unknown = the whole day, about = ±30 min).
  const windowMs = unknown ? null : timeAccuracy === 'about' ? 30 * 60_000 : 0;
  const uncertain = { lagna: false, moonRashi: false, nakshatra: false, tithi: false };
  const ends = unknown
    ? [
        zonedToUtc({ ...date, hour: 0, minute: 0 }, place.timezone),
        zonedToUtc({ ...date, hour: 23, minute: 59 }, place.timezone),
      ]
    : windowMs
      ? [new Date(birth.getTime() - windowMs), new Date(birth.getTime() + windowMs)]
      : [];
  for (const t of ends) {
    const p = siderealPositions(t, unknown ? null : place);
    if (!unknown && rashiOf(p.lagna) !== lagnaRashi) uncertain.lagna = true;
    if (rashiOf(p.grahas.moon.lon) !== rashiOf(moon)) uncertain.moonRashi = true;
    if (nakshatraOf(p.grahas.moon.lon) !== nakshatraOf(moon)) uncertain.nakshatra = true;
    if (
      Math.floor(norm360(p.grahas.moon.lon - p.grahas.sun.lon) / 12) !== Math.floor(norm360(moon - sun) / 12)
    )
      uncertain.tithi = true;
  }

  const day = vara(birth, date, place.timezone, place);
  return {
    v: ENGINE_VERSION,
    ayanamsa: { name: 'lahiri', value: r4(pos.ayanamsa) },
    houseSystem: 'whole_sign',
    timeAccuracy: unknown ? 'unknown' : timeAccuracy,
    uncertain,
    lagna: lagnaLon == null ? null : { ...point(lagnaLon, lagnaRashi), house: 1 },
    grahas,
    vargas: {
      d9Lagna: lagnaLon == null ? null : navamsaOf(lagnaLon),
      d10Lagna: lagnaLon == null ? null : dasamsaOf(lagnaLon),
    },
    panchanga: { vara: day.vara, sunriseKnown: day.sunriseKnown, ...panchanga(sun, moon) },
    dasha: vimshottari(moon, birth.getTime()),
  };
}
