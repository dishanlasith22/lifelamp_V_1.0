// Vimshottari dasha from the Moon's sidereal longitude.
import { DASHA_LORDS, DASHA_YEARS } from './constants.js';

// DECISION: a dasha year is 365.25 days, the usual choice of Sri Lankan and Indian Jyotisha software.
export const YEAR_MS = 365.25 * 86400_000;
const NAK = 360 / 27;

/** Sub-periods of a period of `lord` lasting `ms`, starting with the period's own lord (Parashara). */
export function subPeriods(lord, startMs, ms) {
  const out = [];
  let i = DASHA_LORDS.indexOf(lord);
  let t = startMs;
  for (let n = 0; n < 9; n++, i++) {
    const l = DASHA_LORDS[i % 9];
    const len = (ms * DASHA_YEARS[l]) / 120;
    out.push({ lord: l, start: t, end: t + len });
    t += len;
  }
  return out;
}

const iso = (ms) => new Date(Math.round(ms / 60_000) * 60_000).toISOString();

/**
 * Years as years / months / days the way Sri Lankan horoscopes write dasha ages and balances:
 * 1 year = 12 months, 1 month = 30 days (360 parts a year), rounded to the nearest day.
 */
export function toYmd(years) {
  const total = Math.round(years * 360);
  return { years: Math.floor(total / 360), months: Math.floor((total % 360) / 30), days: total % 30 };
}
/** Age at a period's start (null when the period started before birth). */
const ageAt = (startMs, birthMs) =>
  startMs < birthMs - 60_000 ? null : toYmd((startMs - birthMs) / YEAR_MS);

/**
 * Maha dashas with their bhuktis for 120 years.
 * The first maha dasha is listed from its full (virtual) start before birth, so no birth date is stored;
 * `balance` is the part of it left at birth.
 */
export function vimshottari(moonLon, birthMs) {
  const nak = Math.floor(moonLon / NAK);
  const frac = (moonLon - nak * NAK) / NAK;
  const first = DASHA_LORDS[nak % 9];
  const firstMs = DASHA_YEARS[first] * YEAR_MS;
  let t = birthMs - frac * firstMs;
  const periods = [];
  let i = nak % 9;
  for (let n = 0; n < 9; n++, i++) {
    const lord = DASHA_LORDS[i % 9];
    const ms = DASHA_YEARS[lord] * YEAR_MS;
    periods.push({
      lord,
      start: iso(t),
      end: iso(t + ms),
      // Age when the period starts (the first one started before birth: its age is null, it runs from birth).
      age: ageAt(t, birthMs),
      bhuktis: subPeriods(lord, t, ms).map((b) => ({
        lord: b.lord,
        start: iso(b.start),
        end: iso(b.end),
        age: ageAt(b.start, birthMs),
      })),
    });
    t += ms;
  }
  return {
    system: 'vimshottari',
    yearDays: 365.25,
    // Same y / m / d rounding as the ages, so the 2nd maha dasha starts exactly at the balance age.
    balance: { lord: first, ...toYmd(DASHA_YEARS[first] * (1 - frac)) },
    periods,
  };
}

/** Maha › bhukti › antara running at `nowMs` (null outside the 120 years). Antaras are worked out here. */
export function currentDasha(dasha, nowMs) {
  const within = (p) => Date.parse(p.start) <= nowMs && nowMs < Date.parse(p.end);
  const maha = dasha.periods.find(within);
  if (!maha) return null;
  const bhukti = maha.bhuktis.find(within);
  if (!bhukti) return null;
  const bStart = Date.parse(bhukti.start);
  const antaras = subPeriods(bhukti.lord, bStart, Date.parse(bhukti.end) - bStart);
  const antara = antaras.find((a) => a.start <= nowMs && nowMs < a.end);
  return {
    maha: { lord: maha.lord, start: maha.start, end: maha.end },
    bhukti: { lord: bhukti.lord, start: bhukti.start, end: bhukti.end },
    antara: antara ? { lord: antara.lord, start: iso(antara.start), end: iso(antara.end) } : null,
    antaras: antaras.map((a) => ({ lord: a.lord, start: iso(a.start), end: iso(a.end) })),
  };
}
