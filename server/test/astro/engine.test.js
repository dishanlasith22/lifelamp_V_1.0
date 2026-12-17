import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import * as A from 'astronomy-engine';
import { meanAyanamsa, siderealPositions } from '../../src/services/astro/ephemeris.js';
import { computeChart, dasamsaOf, navamsaOf } from '../../src/services/astro/chart.js';
import { currentDasha, vimshottari, YEAR_MS } from '../../src/services/astro/dasha.js';
import { karanaKey } from '../../src/services/astro/constants.js';
import { zonedToUtc } from '../../src/services/astro/localTime.js';

const fixture = JSON.parse(readFileSync(new URL('./swisseph-fixture.json', import.meta.url), 'utf8'));
const arcsec = (a, b) => {
  let d = a - b;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return Math.abs(d) * 3600;
};

describe('ephemeris vs Swiss Ephemeris (120 births, 1920-2030, worldwide)', () => {
  const limits = { sun: 3, moon: 8, mars: 25, mercury: 25, jupiter: 25, venus: 30, saturn: 25, rahu: 1 };
  it('ayanamsa, lagna and grahas agree', () => {
    const worst = {};
    for (const c of fixture.cases) {
      const utc = new Date(c.utc);
      const p = siderealPositions(utc, { lat: c.lat, lon: c.lon });
      expect(Math.abs(meanAyanamsa(A.MakeTime(utc)) - c.ayanamsaMean) * 3600).toBeLessThan(0.5);
      worst.lagna = Math.max(worst.lagna ?? 0, arcsec(p.lagna, c.lagna));
      for (const g of Object.keys(limits))
        worst[g] = Math.max(worst[g] ?? 0, arcsec(p.grahas[g].lon, c.grahas[g]));
    }
    expect(worst.lagna).toBeLessThan(2);
    for (const [g, lim] of Object.entries(limits)) expect(worst[g], g).toBeLessThan(lim);
  });
});

describe('local time', () => {
  it('follows Sri Lanka time zone history', () => {
    // +5:30 before 25 May 1996, +6:30 then, +6:00 from Oct 1996, back to +5:30 on 15 Apr 2006.
    expect(
      zonedToUtc({ year: 1995, month: 1, day: 1, hour: 12, minute: 0 }, 'Asia/Colombo').toISOString(),
    ).toBe('1995-01-01T06:30:00.000Z');
    expect(
      zonedToUtc({ year: 2000, month: 1, day: 1, hour: 12, minute: 0 }, 'Asia/Colombo').toISOString(),
    ).toBe('2000-01-01T06:00:00.000Z');
    expect(
      zonedToUtc({ year: 2010, month: 1, day: 1, hour: 12, minute: 0 }, 'Asia/Colombo').toISOString(),
    ).toBe('2010-01-01T06:30:00.000Z');
  });
  it('handles daylight saving (gap and overlap)', () => {
    // New York: 2021-03-14 02:30 does not exist; 2021-11-07 01:30 happens twice (earlier one wins).
    expect(
      zonedToUtc({ year: 2021, month: 3, day: 14, hour: 2, minute: 30 }, 'America/New_York').toISOString(),
    ).toBe('2021-03-14T07:30:00.000Z');
    expect(
      zonedToUtc({ year: 2021, month: 11, day: 7, hour: 1, minute: 30 }, 'America/New_York').toISOString(),
    ).toBe('2021-11-07T05:30:00.000Z');
  });
  it('refuses an unknown zone', () => {
    expect(() => zonedToUtc({ year: 2000, month: 1, day: 1 }, 'Mars/Base')).toThrow();
  });
});

describe('vargas and panchanga tables', () => {
  it('navamsa and dasamsa', () => {
    expect(navamsaOf(0)).toBe(0); // Mesha 0° → Mesha
    expect(navamsaOf(30)).toBe(9); // Vrishabha 0° → Makara (fixed sign counts from the 9th)
    expect(navamsaOf(60)).toBe(6); // Mithuna 0° → Tula (dual sign counts from the 5th)
    expect(navamsaOf(359.9)).toBe(11);
    expect(dasamsaOf(0)).toBe(0); // odd sign: from itself
    expect(dasamsaOf(30)).toBe(9); // even sign Vrishabha: from the 9th (Makara)
    expect(dasamsaOf(59.9)).toBe(6); // last part of Vrishabha → Tula
  });
  it('karanas', () => {
    expect(karanaKey(0)).toBe('kimstughna');
    expect(karanaKey(1)).toBe('bava');
    expect(karanaKey(7)).toBe('vishti');
    expect(karanaKey(56)).toBe('vishti');
    expect(karanaKey(57)).toBe('shakuni');
    expect(karanaKey(59)).toBe('naga');
  });
});

describe('vimshottari dasha', () => {
  it('starts from the Moon nakshatra lord with the right balance, 120 years in all', () => {
    const birth = Date.UTC(2000, 0, 1);
    // Moon at the middle of Ashwini → Ketu, half of 7 years left.
    const d = vimshottari(360 / 27 / 2, birth);
    expect(d.balance).toMatchObject({ lord: 'ketu', years: 3, months: 6 });
    expect(d.periods.map((p) => p.lord)).toEqual([
      'ketu',
      'venus',
      'sun',
      'moon',
      'mars',
      'rahu',
      'jupiter',
      'saturn',
      'mercury',
    ]);
    const total = Date.parse(d.periods[8].end) - Date.parse(d.periods[0].start);
    expect(Math.abs(total - 120 * YEAR_MS)).toBeLessThan(5 * 60_000);
    expect(d.periods[1].bhuktis[0].lord).toBe('venus');
    expect(Date.parse(d.periods[0].start)).toBeLessThan(birth); // the first period's full start, not the birth
  });
  it('gives the age at each period start in years / months / days (30-day months)', () => {
    const d = vimshottari(195.841, Date.UTC(1995, 5, 10, 9));
    expect(d.periods[0].age).toBeNull(); // started before birth
    expect(d.periods[1].age).toEqual({
      years: d.balance.years,
      months: d.balance.months,
      days: d.balance.days,
    });
    // Jupiter bhukti in Jupiter dasha = 16 × 16 / 120 = 2 y 1 m 18 d after the dasha starts.
    expect(d.periods[1].bhuktis[1].age).toEqual({ years: 7, months: 8, days: 29 });
    expect(d.periods[2].age.years).toBe(d.periods[1].age.years + 16);
  });
  it('finds maha › bhukti › antara now', () => {
    const d = vimshottari(100, Date.UTC(1990, 5, 1));
    const now = Date.UTC(2026, 11, 18);
    const cur = currentDasha(d, now);
    expect(cur.antaras).toHaveLength(9);
    expect(Date.parse(cur.antara.start)).toBeLessThanOrEqual(now);
    expect(Date.parse(cur.antara.end)).toBeGreaterThan(now);
    expect(cur.antara.lord).toBe(cur.antaras.find((a) => a.start === cur.antara.start).lord);
  });
});

describe('computeChart', () => {
  const colombo = { lat: 6.9271, lon: 79.8612, timezone: 'Asia/Colombo' };
  it('stores no birth date, time or place', () => {
    const c = computeChart({
      date: { year: 1995, month: 6, day: 10 },
      time: { hour: 14, minute: 30 },
      timeAccuracy: 'exact',
      place: colombo,
    });
    const text = JSON.stringify(c);
    expect(text).not.toMatch(/1995-06-10/);
    expect(text).not.toMatch(/Colombo|6\.9271|79\.8612/);
    expect(c.panchanga.vara).toBe(6); // Saturday, after sunrise
    expect(c.lagna.house).toBe(1);
    expect(c.grahas.moon.house).toBe(((c.grahas.moon.rashi - c.lagna.rashi + 12) % 12) + 1);
  });
  it('born before sunrise counts as the previous day', () => {
    const c = computeChart({
      date: { year: 1995, month: 6, day: 10 },
      time: { hour: 4, minute: 0 },
      timeAccuracy: 'exact',
      place: colombo,
    });
    expect(c.panchanga.vara).toBe(5); // Friday
  });
  it('unknown time gives no lagna or houses', () => {
    const c = computeChart({
      date: { year: 1995, month: 6, day: 10 },
      time: null,
      timeAccuracy: 'unknown',
      place: colombo,
    });
    expect(c.lagna).toBeNull();
    expect(c.grahas.sun.house).toBeNull();
    expect(c.timeAccuracy).toBe('unknown');
  });
  it('flags a lagna that may change within ±30 min', () => {
    // 179.95° at 14:30 (end of Kanya): ±30 min crosses into Tula.
    const c = computeChart({
      date: { year: 1995, month: 6, day: 10 },
      time: { hour: 14, minute: 30 },
      timeAccuracy: 'about',
      place: colombo,
    });
    expect(c.uncertain.lagna).toBe(true);
  });
});
