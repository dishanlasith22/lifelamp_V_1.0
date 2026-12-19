import { describe, it, expect } from 'vitest';
import { computeChart } from '../../src/services/astro/chart.js';
import { birthDateMatchesChart } from '../../src/services/astro/dateCheck.js';

const PLACES = [
  { lat: 6.93, lon: 79.85, timezone: 'Asia/Colombo' },
  { lat: 34.05, lon: -118.24, timezone: 'America/Los_Angeles' },
  { lat: -36.85, lon: 174.76, timezone: 'Pacific/Auckland' },
  { lat: 43.8, lon: 87.6, timezone: 'Asia/Urumqi' },
  { lat: 42.88, lon: -8.54, timezone: 'Europe/Madrid' },
  { lat: 64.15, lon: -21.94, timezone: 'Atlantic/Reykjavik' },
];
const shift = (d, n) => {
  const x = new Date(Date.UTC(d.year, d.month - 1, d.day + n));
  return { year: x.getUTCFullYear(), month: x.getUTCMonth() + 1, day: x.getUTCDate() };
};

// Fixed pseudo-random births (no Math.random: the test must be repeatable).
const births = Array.from({ length: 36 }, (_, i) => ({
  date: { year: 1935 + ((i * 17) % 70), month: 1 + ((i * 5) % 12), day: 1 + ((i * 11) % 28) },
  time: i % 3 === 2 ? null : { hour: (i * 7) % 24, minute: (i * 13) % 60 },
  timeAccuracy: ['exact', 'about', 'unknown'][i % 3],
  place: PLACES[i % PLACES.length],
}));

describe('birthDateMatchesChart (trait QR birth date)', () => {
  it('accepts the date each chart was made for, in every time zone and accuracy', () => {
    for (const b of births)
      expect(birthDateMatchesChart(computeChart(b), b.date), JSON.stringify(b)).toBe(true);
  });

  it('refuses dates 2+ days, a week, a month or years away', () => {
    for (const b of births) {
      const chart = computeChart(b);
      for (const n of [2, -2, 7, -30, 365, -365, 3652])
        expect(birthDateMatchesChart(chart, shift(b.date, n)), `${JSON.stringify(b)} ${n}`).toBe(false);
    }
  });

  it('with no birth time, the weekday must match: the day before or after is refused too', () => {
    for (const b of births.filter((x) => x.timeAccuracy === 'unknown')) {
      const chart = computeChart(b);
      expect(birthDateMatchesChart(chart, shift(b.date, 1))).toBe(false);
      expect(birthDateMatchesChart(chart, shift(b.date, -1))).toBe(false);
    }
  });

  it('a birth in the middle of the day cannot claim the next or previous day', () => {
    const b = {
      date: { year: 1990, month: 5, day: 15 },
      time: { hour: 12, minute: 0 },
      timeAccuracy: 'exact',
      place: PLACES[0],
    };
    const chart = computeChart(b);
    expect(birthDateMatchesChart(chart, shift(b.date, 1))).toBe(false);
    expect(birthDateMatchesChart(chart, shift(b.date, -1))).toBe(false);
  });

  it('refuses a chart with no Moon (nothing to check against)', () => {
    expect(birthDateMatchesChart({}, { year: 1990, month: 1, day: 1 })).toBe(false);
  });
});
