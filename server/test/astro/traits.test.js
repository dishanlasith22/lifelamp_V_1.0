import { describe, it, expect } from 'vitest';
import { computeChart } from '../../src/services/astro/chart.js';
import {
  chartTraits,
  DEFAULT_TRAIT_TOPICS,
  RATING_CUTS,
  ratingOf,
  TRAIT_KEYS,
  weakTopics,
} from '../../src/services/astro/traits.js';

const COLOMBO = { lat: 6.93, lon: 79.85, timezone: 'Asia/Colombo' };
const chartOf = (date, time) =>
  computeChart({ date, time, timeAccuracy: time ? 'exact' : 'unknown', place: COLOMBO });

describe('chartTraits', () => {
  it('rates every trait 1-5 with reasons and no dates', () => {
    const r = chartTraits(chartOf({ year: 1990, month: 5, day: 14 }, { hour: 8, minute: 30 }));
    expect(r.basis).toBe('lagna');
    expect(r.traits.map((t) => t.key)).toEqual(TRAIT_KEYS);
    for (const t of r.traits) {
      expect(t.rating).toBeGreaterThanOrEqual(1);
      expect(t.rating).toBeLessThanOrEqual(5);
      expect(t.rating).toBe(ratingOf(t.key, t.score));
      // Sum of the reasons is the score; strongest reason first.
      expect(t.reasons.reduce((s, x) => s + x.effect, 0)).toBeCloseTo(t.score, 1);
      for (let i = 1; i < t.reasons.length; i++)
        expect(Math.abs(t.reasons[i - 1].effect)).toBeGreaterThanOrEqual(Math.abs(t.reasons[i].effect));
    }
    expect(JSON.stringify(r)).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  it('groups every trait, marks tendencies and names the lagna nature', () => {
    const many = [];
    for (let m = 1; m <= 12; m++)
      many.push(
        chartTraits(chartOf({ year: 1980 + m, month: m, day: 10 + m }, { hour: m * 2 - 1, minute: 15 })),
      );
    const r = many[0];
    expect(new Set(r.traits.map((t) => t.group))).toEqual(
      new Set(['character', 'abilities', 'feelings', 'lifestyle', 'work', 'social']),
    );
    expect(r.traits.filter((t) => t.tendency).map((t) => t.key)).toEqual([
      'travel',
      'spirituality',
      'independence',
    ]);
    expect(r.nature).toEqual({ sign: expect.any(Number), from: 'lagna' });
    // The newer rules show up somewhere in a dozen births.
    const types = new Set(many.flatMap((x) => x.traits.flatMap((t) => t.reasons.map((y) => y.type))));
    for (const type of ['placement', 'lagna_sign', 'lord_sign']) expect(types).toContain(type);
  });

  it('is stable for the same chart and uses the Moon when the time is unknown', () => {
    const a = chartTraits(chartOf({ year: 1985, month: 1, day: 3 }, null));
    const b = chartTraits(chartOf({ year: 1985, month: 1, day: 3 }, null));
    expect(a).toEqual(b);
    expect(a.basis).toBe('moon');
  });

  it('explains with named principles (an exalted Mercury in Kanya helps speech)', () => {
    // 1990-10-03 06:00 Colombo: Mercury sits in Kanya (exalted).
    const c = chartOf({ year: 1990, month: 10, day: 3 }, { hour: 6, minute: 0 });
    expect(c.grahas.mercury.rashi).toBe(5);
    const speech = chartTraits(c).traits.find((t) => t.key === 'speech');
    const merc = speech.reasons.find((r) => r.type === 'karaka' && r.graha === 'mercury');
    expect(merc.effect).toBeGreaterThan(0);
    expect(merc.parts).toContainEqual(expect.objectContaining({ code: 'dignity', dignity: 'exalted' }));
  });

  it('spreads ratings over all five levels across many births', () => {
    const counts = [0, 0, 0, 0, 0];
    for (let i = 0; i < 300; i++) {
      const c = chartOf(
        { year: 1950 + (i % 55), month: 1 + ((i * 7) % 12), day: 1 + ((i * 11) % 28) },
        { hour: (i * 5) % 24, minute: (i * 13) % 60 },
      );
      for (const t of chartTraits(c).traits) counts[t.rating - 1] += 1;
    }
    const total = counts.reduce((a, b) => a + b, 0);
    for (const n of counts) expect(n / total).toBeGreaterThan(0.05);
    expect(counts[2] / total).toBeLessThan(0.5);
  });

  it('has cut-offs for every trait, in order', () => {
    for (const k of TRAIT_KEYS) {
      const c = RATING_CUTS[k];
      expect(c).toHaveLength(4);
      expect([...c].sort((a, b) => a - b)).toEqual(c);
    }
  });
});

describe('weakTopics', () => {
  const traits = [
    { key: 'speech', rating: 1, score: -3 },
    { key: 'patience', rating: 2, score: -1 },
    { key: 'focus', rating: 2, score: -0.5 },
    { key: 'money', rating: 2, score: -0.8 },
    { key: 'courage', rating: 5, score: 4 },
  ];
  const active = new Set(Object.values(DEFAULT_TRAIT_TOPICS).flat());

  it('very weak → 2 topics, weak → 1, weakest first, at most 4', () => {
    expect(weakTopics(traits, DEFAULT_TRAIT_TOPICS, active)).toEqual([
      'public_speaking',
      'workplace_communication',
      'anger_management',
      'saving_budgeting',
    ]);
  });

  it('never feeds a tendency (travel, spirituality, independence), whatever its level', () => {
    const t = [
      { key: 'travel', rating: 1, score: -3 },
      { key: 'spirituality', rating: 1, score: -3 },
      { key: 'independence', rating: 1, score: -3 },
    ];
    const map = { travel: ['road_safety'], spirituality: ['reading'], independence: ['goal_setting'] };
    expect(weakTopics(t, map, new Set(['road_safety', 'reading', 'goal_setting']))).toEqual([]);
  });

  it('skips topics that are not active and never repeats one', () => {
    const only = new Set(['workplace_communication', 'emotional_regulation', 'focus_attention']);
    const map = { ...DEFAULT_TRAIT_TOPICS, patience: ['workplace_communication', 'emotional_regulation'] };
    expect(weakTopics(traits, map, only)).toEqual([
      'workplace_communication',
      'emotional_regulation',
      'focus_attention',
    ]);
  });
});
