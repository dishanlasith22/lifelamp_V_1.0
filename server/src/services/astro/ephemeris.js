// Sidereal (Lahiri) positions for the My Stars chart, from astronomy-engine (MIT, VSOP87 / ELP based).
// Checked against Swiss Ephemeris 2.10 in server/test/astro/ephemeris.test.js (fixture made once with swisseph).
//
// Method (the usual Sri Lankan / Indian practice):
// - planets: apparent geocentric longitude on the true ecliptic of date (light time + aberration + nutation),
// - ayanamsa: Lahiri (Chitrapaksha), true = mean + nutation in longitude, so sidereal = tropical - true ayanamsa,
// - Rahu: mean lunar node, Ketu = Rahu + 180°,
// - lagna: ascendant from apparent sidereal time, true obliquity and the birth place latitude / longitude.
import * as A from 'astronomy-engine';

export const GRAHAS = ['sun', 'moon', 'mars', 'mercury', 'jupiter', 'venus', 'saturn', 'rahu', 'ketu'];
const BODY = {
  sun: A.Body.Sun,
  moon: A.Body.Moon,
  mars: A.Body.Mars,
  mercury: A.Body.Mercury,
  jupiter: A.Body.Jupiter,
  venus: A.Body.Venus,
  saturn: A.Body.Saturn,
};

const DEG = Math.PI / 180;
export const norm360 = (x) => ((x % 360) + 360) % 360;

/** Julian centuries (TT) since J2000.0. */
const centuriesTT = (time) => time.tt / 36525;

/**
 * Mean Lahiri ayanamsa in degrees: its value at J2000.0 plus the general precession in longitude
 * since then (IAU 2006, Capitaine et al. 2003).
 * Matches Swiss Ephemeris SE_SIDM_LAHIRI (2.10) to 0.01" over 1920-2030 (see the test).
 */
export function meanAyanamsa(time) {
  const T = centuriesTT(time);
  const pA = 5028.796195 * T + 1.1054348 * T ** 2 + 0.00007964 * T ** 3 - 0.000023857 * T ** 4;
  return LAHIRI_J2000 + pA / 3600;
}
const LAHIRI_J2000 = 23.857092;

/** Nutation in longitude (degrees) and true obliquity (degrees). */
function tilt(time) {
  const e = A.e_tilt(time);
  return { dpsi: e.dpsi / 3600, tobl: e.tobl };
}

/** True Lahiri ayanamsa (mean + nutation in longitude). */
export function trueAyanamsa(time) {
  return meanAyanamsa(time) + tilt(time).dpsi;
}

/** Mean longitude of the Moon's ascending node, mean ecliptic & equinox of date (Meeus 47.7). */
export function meanNodeTropical(time) {
  const T = centuriesTT(time);
  return norm360(125.0445479 - 1934.1362891 * T + 0.0020754 * T ** 2 + T ** 3 / 467441 - T ** 4 / 60616000);
}

/** Apparent tropical longitude (true ecliptic and equinox of date) of a body. */
export function tropicalLongitude(name, time) {
  if (name === 'moon') return norm360(A.Ecliptic(A.GeoMoon(time)).elon);
  if (name === 'sun') return norm360(A.SunPosition(time).elon);
  return norm360(A.Ecliptic(A.GeoVector(BODY[name], time, true)).elon);
}

/** Tropical ascendant (true ecliptic of date) for a latitude / east longitude in degrees. */
export function tropicalAscendant(time, lat, lon) {
  const ramc = norm360(A.SiderealTime(time) * 15 + lon) * DEG;
  const eps = tilt(time).tobl * DEG;
  const asc = Math.atan2(
    Math.cos(ramc),
    -(Math.sin(ramc) * Math.cos(eps) + Math.tan(lat * DEG) * Math.sin(eps)),
  );
  return norm360(asc / DEG);
}

/**
 * Sidereal positions at one moment.
 * @param {Date} utc the birth moment in UTC
 * @param {{lat:number, lon:number}|null} place null when only planet positions are needed
 * @returns {{ayanamsa:number, lagna:number|null, grahas: Record<string,{lon:number, speed:number, retro:boolean}>}}
 */
export function siderealPositions(utc, place) {
  const time = A.MakeTime(utc);
  const ayan = trueAyanamsa(time);
  const meanAyan = meanAyanamsa(time);
  const day = 1 / 24; // speed from positions 1 hour apart on each side (degrees per day)
  const before = A.MakeTime(new Date(utc.getTime() - 3600_000));
  const after = A.MakeTime(new Date(utc.getTime() + 3600_000));
  const grahas = {};
  for (const g of GRAHAS) {
    if (g === 'rahu' || g === 'ketu') continue;
    const lon = norm360(tropicalLongitude(g, time) - ayan);
    let diff = tropicalLongitude(g, after) - tropicalLongitude(g, before);
    if (diff > 180) diff -= 360;
    if (diff < -180) diff += 360;
    const speed = diff / (2 * day);
    grahas[g] = { lon, speed, retro: speed < 0 };
  }
  // Mean node is on the mean ecliptic, so the mean ayanamsa is subtracted (no nutation on either side).
  const rahu = norm360(meanNodeTropical(time) - meanAyan);
  const nodeSpeed = -0.0529539; // mean node, degrees per day (always retrograde)
  grahas.rahu = { lon: rahu, speed: nodeSpeed, retro: true };
  grahas.ketu = { lon: norm360(rahu + 180), speed: nodeSpeed, retro: true };
  const lagna = place ? norm360(tropicalAscendant(time, place.lat, place.lon) - ayan) : null;
  return { ayanamsa: ayan, lagna, grahas };
}
