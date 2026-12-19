import { describe, it, expect } from 'vitest';
import { gapTopics, LIFE_TRAIT_KEYS, matchJob, rankJobs } from '../../src/services/astro/jobMatch.js';
import { JOB_MATCH, WORK_STYLES } from '../../src/services/astro/jobMatchConfig.js';
import { TRAIT_KEYS } from '../../src/services/astro/traits.js';

const ratings = (o, dflt = 3) => new Map(TRAIT_KEYS.map((k) => [k, o[k] ?? dflt]));
const career = (methods) => ({ methods });
const M = (key, graha, agreement, secondary = []) => ({ key, available: true, graha, secondary, agreement });

const teacher = {
  key: 'teacher',
  traits: { patience: 3, speech: 2, kindness: 1 },
  fields: ['teaching'],
  work_styles: ['people', 'caring'],
};
const mechanic = {
  key: 'mechanic',
  traits: { skill: 3, hard_work: 2 },
  fields: ['engineering', 'labour'],
  work_styles: ['hands_on'],
};

describe('matchJob', () => {
  it('scores the chart traits by need: very good = 100, very weak = 0', () => {
    expect(matchJob(teacher, { ratings: ratings({}, 5), career: null, life: new Map() }).parts.traits.score).toBe(100);
    expect(matchJob(teacher, { ratings: ratings({}, 1), career: null, life: new Map() }).parts.traits.score).toBe(0);
    // patience 5 (w3), speech 1 (w2), kindness 3 (w1) → (3·1 + 2·0 + 1·0.5) / 6 = 58%
    const m = matchJob(teacher, { ratings: ratings({ patience: 5, speech: 1 }), career: null, life: new Map() });
    expect(m.parts.traits.score).toBe(58);
    expect(m.gaps).toEqual(['speech']);
  });

  it('counts the 10 methods by agreement: main graha = full, only a secondary graha = half', () => {
    const me = {
      ratings: ratings({}),
      life: new Map(),
      // Jupiter signifies teaching; Saturn does not; Mercury does not but Jupiter is a secondary in the 3rd.
      career: career([M('lagna_10th', 'jupiter', 60), M('dasamsa', 'saturn', 40), M('star_lord', 'mercury', 50, ['jupiter'])]),
    };
    const p = matchJob(teacher, me).parts.methods;
    expect(p.available).toBe(3);
    expect(p.matched).toBe(2);
    expect(p.score).toBe(Math.round((100 * (60 + 25)) / 150));
    expect(p.rows.find((r) => r.key === 'lagna_10th').fields).toEqual(['teaching']);
  });

  it('methods with no data are left out; no career at all = no data', () => {
    const me = { ratings: ratings({}), life: new Map(), career: career([{ key: 'kp_sub_lord', available: false }]) };
    expect(matchJob(teacher, me).parts.methods.score).toBe(null);
    expect(matchJob(teacher, { ...me, career: null }).parts.methods.score).toBe(null);
  });

  it('real life: liked styles the job has and traits the job needs; nothing relevant = no data', () => {
    const me = (life) => ({ ratings: ratings({}), career: null, life: new Map(Object.entries(life)) });
    expect(matchJob(teacher, me({ people: { value: 2 } })).parts.life.score).toBe(100);
    expect(matchJob(teacher, me({ people: { value: -2 } })).parts.life.score).toBe(0);
    expect(matchJob(teacher, me({ hands_on: { value: 2 } })).parts.life.score).toBe(null);
    // patience −1 (w3) and caring +2 (w2): 0.5 + 0.5·(3·−0.5 + 2·1) / 5 = 55%
    expect(matchJob(teacher, me({ patience: { value: -1 }, caring: { value: 2 } })).parts.life.score).toBe(55);
  });

  it('total = weighted parts, a part with no data shares its weight', () => {
    const me = {
      ratings: ratings({}, 5),
      career: career([M('lagna_10th', 'saturn', 50)]),
      life: new Map(),
    };
    const m = matchJob(teacher, me);
    const { traits, methods } = JOB_MATCH.weights;
    expect(m.total).toBe(Math.round((100 * traits + 0 * methods) / (traits + methods)));
  });

  it('a gap: weak in the chart, or lacking in real life; a strong real-life trait cancels a chart gap', () => {
    const me = (life) => ({
      ratings: ratings({ speech: 2, patience: 4 }),
      career: null,
      life: new Map(Object.entries(life)),
    });
    expect(matchJob(teacher, me({})).gaps).toEqual(['speech']);
    expect(matchJob(teacher, me({ speech: { value: 1 } })).gaps).toEqual([]);
    expect(matchJob(teacher, me({ patience: { value: -1 } })).gaps.sort()).toEqual(['patience', 'speech']);
  });
});

describe('rankJobs', () => {
  it('orders by total, best first', () => {
    const me = { ratings: ratings({ skill: 5, hard_work: 5, patience: 1, speech: 1 }), career: null, life: new Map() };
    expect(rankJobs([teacher, mechanic], me).map((m) => m.key)).toEqual(['mechanic', 'teacher']);
  });
});

describe('gapTopics', () => {
  const map = { speech: ['public_speaking', 'workplace_communication'], patience: ['anger_management', 'emotional_regulation'] };
  const usable = new Set(['public_speaking', 'workplace_communication', 'anger_management', 'emotional_regulation']);
  const me = { ratings: ratings({ speech: 1, patience: 2 }), career: null, life: new Map() };

  it('takes the most needed gap first, one topic each, then second topics, up to the limit', () => {
    const m = matchJob(teacher, me); // patience w3, speech w2
    expect(gapTopics([m], map, usable, 1)).toEqual(['anger_management']);
    expect(gapTopics([m], map, usable, 3)).toEqual(['anger_management', 'public_speaking', 'emotional_regulation']);
  });

  it('skips topics that are not usable and tendencies', () => {
    const m = matchJob(teacher, me);
    expect(gapTopics([m], map, new Set(['public_speaking']), 3)).toEqual(['public_speaking']);
    const ship = { key: 'ship', traits: { travel: 3 }, fields: [], work_styles: [] };
    const t = matchJob(ship, { ratings: ratings({ travel: 1 }), career: null, life: new Map() });
    expect(t.gaps).toEqual(['travel']);
    expect(gapTopics([t], { travel: ['public_speaking'] }, usable, 3)).toEqual([]);
  });
});

describe('LIFE_TRAIT_KEYS', () => {
  it('= work styles + chart traits, once each ("travel" is both)', () => {
    expect(LIFE_TRAIT_KEYS.length).toBe(new Set([...WORK_STYLES, ...TRAIT_KEYS]).size);
    expect(LIFE_TRAIT_KEYS.filter((k) => k === 'travel')).toEqual(['travel']);
    expect(new Set(LIFE_TRAIT_KEYS).size).toBe(LIFE_TRAIT_KEYS.length);
  });
});
