import { describe, it, expect } from 'vitest';
import { computeChart } from '../../src/services/astro/chart.js';
import { chartCareer, METHOD_KEYS } from '../../src/services/astro/career.js';
import { GRAHA_FIELDS } from '../../src/services/astro/careerConfig.js';

const COLOMBO = { lat: 6.93, lon: 79.85, timezone: 'Asia/Colombo' };
const chartOf = (date, time) =>
  computeChart({ date, time, timeAccuracy: time ? 'exact' : 'unknown', place: COLOMBO });
const NOW = Date.parse('2026-12-18T00:00:00Z');

describe('chartCareer', () => {
  // Kanya lagna, Mercury exalted in Kanya (house 1). Checked by hand: 10th = Mithuna, lord Mercury; Mercury's
  // navamsa = Makara → navamsa lord Saturn.
  const known = chartCareer(chartOf({ year: 1990, month: 10, day: 3 }, { hour: 6, minute: 0 }), NOW);
  const m = (k) => known.methods.find((x) => x.key === k);

  it('gives all 10 methods in order; KP always has no data (no house cusps are stored)', () => {
    expect(known.methods.map((x) => x.key)).toEqual(METHOD_KEYS);
    expect(m('kp_sub_lord')).toEqual(expect.objectContaining({ available: false, missing: 'kp_cusps' }));
    expect(m('kp_sub_lord').agreement).toBeUndefined();
  });

  it('reads the classical rules from the saved chart', () => {
    expect(m('lagna_10th').facts).toMatchObject({ sign: 2, lord: 'mercury', lordHouse: 1 });
    expect(m('navamsa_lord')).toMatchObject({
      graha: 'saturn',
      facts: { tenthLord: 'mercury', navamsaSign: 9 },
    });
    expect(m('star_lord').facts.tenthLord).toBe('mercury');
    expect(m('lagna_10th').fields).toEqual(GRAHA_FIELDS.mercury);
    for (const x of known.methods.filter((y) => y.available)) {
      expect(x.agreement).toBeGreaterThanOrEqual(5);
      expect(x.agreement).toBeLessThanOrEqual(95);
    }
  });

  it('agreement rises when other methods name the same graha', () => {
    // Mercury (exalted, named by several methods) agrees more than a graha named once.
    expect(m('lagna_10th').agreement).toBeGreaterThan(m('star_lord').agreement);
  });

  it('summary: top 3 groups of work, job or business, the next good period', () => {
    const s = known.summary;
    expect(s.topFields).toHaveLength(3);
    expect(s.topFields[0].grahas).toEqual(['mercury']);
    expect(s.topFields.reduce((t, x) => t + x.share, 0)).toBeGreaterThanOrEqual(99);
    expect(['job', 'business', 'both']).toContain(s.mode);
    expect(Date.parse(s.nextPeriod.end)).toBeGreaterThan(NOW);
  });

  it('with no birth time: lagna methods have no data, never a made-up value', () => {
    const r = chartCareer(chartOf({ year: 1985, month: 1, day: 3 }, null), NOW);
    const missing = r.methods.filter((x) => !x.available).map((x) => x.key);
    expect(missing).toEqual([
      'lagna_10th',
      'navamsa_lord',
      'dasamsa',
      'artha_trikona',
      'star_lord',
      'kp_sub_lord',
    ]);
    for (const x of r.methods.filter((y) => !y.available)) {
      expect(x.graha).toBeUndefined();
      expect(x.fields).toEqual([]);
    }
    expect(r.summary.mode).toBeNull();
    expect(r.basis).toBe('moon');
  });

  it('is the same for the same chart and day', () => {
    const c = chartOf({ year: 1977, month: 7, day: 21 }, { hour: 22, minute: 10 });
    expect(chartCareer(c, NOW)).toEqual(chartCareer(c, NOW));
  });
});
