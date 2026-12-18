// My Stars, stage 3: natural traits from the saved chart (admin decision, Dec 2026).
// Every trait (intelligence, speech, courage, patience ...) gets a rating from 1 (very weak) to 5 (very good) and
// the reasons behind it, worked out ONLY by classical Parashari rules (no AI, no cost, the same chart always gives
// the same result). Each reason names the principle it comes from, so the user sees why:
//   karaka      the graha that signifies the trait, and its strength (dignity, house, directional strength,
//               combustion, navamsa / vargottama, the lord of its nakshatra, neecha bhanga)
//   house_lord  the lord of the house that rules the trait, and its strength
//   occupant    grahas in that house (benefics help; malefics hurt, except in the upachaya houses 3, 6, 10, 11)
//   aspect      Jupiter's aspect helps; Saturn's and Mars' aspects hurt (not in upachaya houses)
//   yoga        named yogas (features.js)
//   gana        the Moon's nakshatra gana (deva / manushya / rakshasa) for temperament
//   paksha      the Moon's brightness (paksha bala)
//   conjunction the Moon together with Mars, Saturn, Rahu or Ketu
// Ratings are saved (horoscope_traits) so later features can match jobs to traits; weak traits feed lessons.
// PRIVACY: like features.js, nothing here holds a date.

import { DASHA_LORDS } from './constants.js';
import { chartFeatures, dignity, SIGN_LORD } from './features.js';

/** Bump when the rules or weights change: saved traits are then worked out again on the next read. */
export const TRAITS_VERSION = 2;

const KENDRA = [1, 4, 7, 10];
const GOOD_HOUSES = [1, 4, 5, 7, 9, 10];
const DUSTHANA = [6, 8, 12];
const UPACHAYA = [3, 6, 10, 11];
const MALEFICS = ['sun', 'mars', 'saturn', 'rahu', 'ketu'];
// Graha aspects (counted from the graha's house, 7th for everyone): Jupiter 5/7/9, Saturn 3/7/10, Mars 4/7/8.
const ASPECTS = { jupiter: [5, 7, 9], saturn: [3, 7, 10], mars: [4, 7, 8] };

/**
 * The traits, in the six groups shown on the page. `karakas` = [graha, weight]; `houses` = houses that rule the
 * trait; `yogas` = [yoga key, effect]; `extra` = special rules by name (see specialReasons);
 * `placements` = [graha, houses, effect] (a graha in one of those houses); `lagnaSigns` = [quality, effect]
 * (the lagna, or the Moon sign without a birth time, is of that quality); `lordSigns` = [house, quality, effect]
 * (that house's lord sits in a sign of that quality).
 * `tendency: true` = neither good nor bad (travel, spirituality, independence): rated low .. very strong, never
 * fed as a weakness, and every graha in its houses adds to it (no benefic / malefic split, no aspects).
 * DECISION: a short, well-known list of significations, kept simple so the reasons stay readable.
 */
const T = (key, group, karakas, houses, more = {}) => ({ key, group, karakas, houses, yogas: [], ...more });
export const TRAITS = [
  // Character and personality
  T(
    'patience',
    'character',
    [
      ['moon', 0.8],
      ['saturn', 0.8],
    ],
    [4],
    {
      extra: ['gana_patience', 'moon_conj_hot', 'jupiter_on_moon'],
      placements: [['mars', [1, 4, 7, 8, 12], -0.4]],
    },
  ),
  T(
    'kindness',
    'character',
    [
      ['jupiter', 1],
      ['moon', 0.4],
    ],
    [9],
    {
      yogas: [['hamsa', 0.7]],
      extra: ['gana_kindness'],
    },
  ),
  T(
    'confidence',
    'character',
    [
      ['sun', 1],
      ['mars', 0.3],
    ],
    [1],
    { yogas: [['raja', 0.3]] },
  ),
  T(
    'leadership',
    'character',
    [
      ['sun', 1],
      ['mars', 0.4],
    ],
    [1, 10],
    {
      yogas: [
        ['raja', 0.5],
        ['yogakaraka', 0.5],
      ],
    },
  ),
  T(
    'humility',
    'character',
    [
      ['jupiter', 0.8],
      ['moon', 0.3],
    ],
    [9],
    {
      yogas: [['hamsa', 0.4]],
      placements: [
        ['sun', [1], -0.5],
        ['rahu', [1], -0.5],
        ['mars', [1], -0.3],
      ],
      lagnaSigns: [['fire', -0.3]],
    },
  ),
  T(
    'honesty',
    'character',
    [
      ['jupiter', 0.8],
      ['sun', 0.4],
      ['saturn', 0.3],
    ],
    [2, 9],
    {
      placements: [['rahu', [1, 2], -0.5]],
    },
  ),
  T(
    'courage',
    'character',
    [
      ['mars', 1],
      ['sun', 0.6],
    ],
    [3],
    {
      yogas: [['ruchaka', 0.7]],
      extra: ['gana_courage'],
    },
  ),
  // Intelligence and abilities
  T(
    'intelligence',
    'abilities',
    [
      ['mercury', 1],
      ['jupiter', 0.6],
    ],
    [5],
    {
      yogas: [
        ['budhaditya', 0.5],
        ['gajakesari', 0.5],
        ['bhadra', 0.5],
      ],
    },
  ),
  T(
    'speech',
    'abilities',
    [
      ['mercury', 1],
      ['venus', 0.4],
    ],
    [2],
    {
      yogas: [
        ['bhadra', 0.5],
        ['budhaditya', 0.3],
      ],
    },
  ),
  T(
    'learning',
    'abilities',
    [
      ['jupiter', 0.8],
      ['mercury', 0.6],
    ],
    [4, 9],
    {
      yogas: [
        ['gajakesari', 0.3],
        ['hamsa', 0.3],
      ],
    },
  ),
  T(
    'creativity',
    'abilities',
    [
      ['venus', 1],
      ['moon', 0.4],
    ],
    [5],
    { yogas: [['malavya', 0.7]] },
  ),
  T(
    'business',
    'abilities',
    [
      ['mercury', 1],
      ['venus', 0.3],
    ],
    [7, 11],
    {
      yogas: [
        ['dhana', 0.5],
        ['budhaditya', 0.3],
      ],
    },
  ),
  T(
    'skill',
    'abilities',
    [
      ['mercury', 0.6],
      ['mars', 0.6],
    ],
    [3, 10],
  ),
  T(
    'focus',
    'abilities',
    [
      ['moon', 0.7],
      ['mercury', 0.7],
      ['saturn', 0.5],
    ],
    [],
    { extra: ['moon_conj_nodes'] },
  ),
  // Feelings and relationships
  T('emotional_balance', 'feelings', [['moon', 1.2]], [4], {
    yogas: [
      ['gajakesari', 0.5],
      ['kemadruma', -1],
    ],
    extra: ['paksha', 'moon_conj_all', 'jupiter_on_moon'],
  }),
  T(
    'love',
    'feelings',
    [
      ['venus', 1],
      ['moon', 0.4],
    ],
    [5, 7],
    {
      yogas: [['malavya', 0.5]],
      placements: [['ketu', [7], -0.3]],
    },
  ),
  T(
    'family',
    'feelings',
    [
      ['moon', 0.8],
      ['jupiter', 0.4],
    ],
    [2, 4],
    {
      placements: [['ketu', [2, 4], -0.4]],
    },
  ),
  T(
    'social',
    'feelings',
    [
      ['venus', 0.6],
      ['moon', 0.6],
    ],
    [7, 11],
    {
      placements: [
        ['saturn', [1], -0.3],
        ['ketu', [1], -0.3],
      ],
    },
  ),
  T(
    'trust',
    'feelings',
    [
      ['moon', 0.8],
      ['jupiter', 0.4],
    ],
    [],
    {
      extra: ['moon_conj_all'],
      placements: [
        ['rahu', [1, 7], -0.4],
        ['saturn', [7], -0.3],
      ],
    },
  ),
  // Way of life
  T(
    'hard_work',
    'lifestyle',
    [
      ['saturn', 0.8],
      ['mars', 0.6],
    ],
    [3, 6],
    {
      yogas: [
        ['sasa', 0.4],
        ['ruchaka', 0.4],
      ],
    },
  ),
  T('discipline', 'lifestyle', [['saturn', 1]], [6], { yogas: [['sasa', 0.7]] }),
  T(
    'travel',
    'lifestyle',
    [
      ['rahu', 0.6],
      ['moon', 0.4],
    ],
    [3, 9, 12],
    {
      tendency: true,
      lagnaSigns: [
        ['movable', 0.4],
        ['fixed', -0.3],
      ],
    },
  ),
  T(
    'spirituality',
    'lifestyle',
    [
      ['jupiter', 0.8],
      ['ketu', 0.5],
    ],
    [9, 12],
    {
      tendency: true,
      yogas: [['hamsa', 0.4]],
    },
  ),
  T(
    'money',
    'lifestyle',
    [
      ['jupiter', 0.6],
      ['venus', 0.4],
    ],
    [2, 11],
    { yogas: [['dhana', 0.7]] },
  ),
  // How they work
  T(
    'obedience',
    'work',
    [
      ['saturn', 0.7],
      ['moon', 0.4],
    ],
    [6],
    {
      placements: [
        ['sun', [1], -0.3],
        ['mars', [1], -0.3],
      ],
      lagnaSigns: [
        ['fixed', -0.3],
        ['dual', 0.3],
      ],
    },
  ),
  T(
    'independence',
    'work',
    [
      ['sun', 0.6],
      ['mars', 0.5],
    ],
    [1],
    {
      tendency: true,
      lagnaSigns: [
        ['fire', 0.4],
        ['dual', -0.2],
      ],
    },
  ),
  T(
    'service',
    'work',
    [
      ['jupiter', 0.5],
      ['saturn', 0.4],
      ['moon', 0.3],
    ],
    [6],
    { extra: ['gana_kindness'] },
  ),
  T(
    'respect_elders',
    'work',
    [
      ['jupiter', 1],
      ['sun', 0.3],
    ],
    [9],
  ),
  T(
    'loyalty',
    'work',
    [
      ['saturn', 0.5],
      ['jupiter', 0.5],
      ['moon', 0.3],
    ],
    [7],
    {
      lagnaSigns: [
        ['fixed', 0.4],
        ['movable', -0.3],
      ],
    },
  ),
  T(
    'responsibility',
    'work',
    [
      ['saturn', 0.6],
      ['sun', 0.6],
    ],
    [10],
  ),
  T(
    'teamwork',
    'work',
    [
      ['venus', 0.5],
      ['mercury', 0.4],
      ['moon', 0.3],
    ],
    [7, 11],
  ),
  T('job_stability', 'work', [['saturn', 0.8]], [10], {
    placements: [
      ['rahu', [10], -0.6],
      ['ketu', [10], -0.6],
    ],
    lordSigns: [
      [10, 'fixed', 0.5],
      [10, 'movable', -0.4],
    ],
  }),
  // With other people
  T(
    'peaceful',
    'social',
    [
      ['moon', 0.5],
      ['jupiter', 0.5],
      ['venus', 0.4],
    ],
    [7],
    {
      extra: ['gana_patience'],
      placements: [['mars', [1, 7], -0.4]],
    },
  ),
  T(
    'outgoing',
    'social',
    [
      ['sun', 0.5],
      ['mars', 0.4],
      ['mercury', 0.4],
    ],
    [1, 3],
    {
      placements: [
        ['ketu', [1], -0.3],
        ['saturn', [1], -0.3],
      ],
    },
  ),
  T(
    'gentle_speech',
    'social',
    [
      ['venus', 0.7],
      ['mercury', 0.5],
      ['jupiter', 0.3],
    ],
    [2],
  ),
  T(
    'open_mind',
    'social',
    [
      ['jupiter', 0.7],
      ['mercury', 0.5],
    ],
    [9],
    {
      lagnaSigns: [
        ['fixed', -0.3],
        ['dual', 0.3],
      ],
    },
  ),
];
export const TRAIT_KEYS = TRAITS.map((t) => t.key);
export const TRAIT_GROUPS = ['character', 'abilities', 'feelings', 'lifestyle', 'work', 'social'];
const BY_KEY = Object.fromEntries(TRAITS.map((t) => [t.key, t]));
/** Group and kind of a trait, for the page. */
export const traitMeta = (key) => ({ group: BY_KEY[key]?.group, tendency: Boolean(BY_KEY[key]?.tendency) });

// Sign qualities (rashi index 0 = Mesha): movable / fixed / dual, and the fire signs.
const QUALITY_SIGNS = {
  movable: [0, 3, 6, 9],
  fixed: [1, 4, 7, 10],
  dual: [2, 5, 8, 11],
  fire: [0, 4, 8],
};

/**
 * Lessons each weak trait feeds (topic keys). Admins can change this map (setting horoscope_trait_topics; a trait
 * missing there uses this default); keys that are not active topics are skipped. Tendencies feed nothing.
 */
export const DEFAULT_TRAIT_TOPICS = {
  patience: ['anger_management', 'emotional_regulation'],
  kindness: ['relationship_communication', 'conflict_resolution'],
  confidence: ['self_confidence', 'public_speaking'],
  leadership: ['self_confidence', 'goal_setting'],
  humility: ['relationship_communication', 'social_skills'],
  honesty: ['relationship_communication', 'decision_making'],
  courage: ['self_confidence', 'decision_making'],
  intelligence: ['study_skills', 'critical_thinking'],
  speech: ['public_speaking', 'workplace_communication'],
  learning: ['study_skills', 'exam_preparation'],
  creativity: ['drawing_art', 'writing'],
  business: ['starting_small_business', 'saving_budgeting'],
  skill: ['time_management', 'goal_setting'],
  focus: ['focus_attention', 'procrastination'],
  emotional_balance: ['stress_management', 'emotional_regulation'],
  love: ['relationship_communication'],
  family: ['relationship_communication', 'conflict_resolution'],
  social: ['social_skills', 'relationship_communication'],
  trust: ['emotional_regulation', 'relationship_communication'],
  hard_work: ['procrastination', 'habit_building'],
  discipline: ['habit_building', 'time_management'],
  money: ['saving_budgeting', 'financial_discipline'],
  obedience: ['workplace_communication', 'first_job_skills'],
  service: ['social_skills'],
  respect_elders: ['relationship_communication'],
  loyalty: ['relationship_communication'],
  responsibility: ['time_management', 'goal_setting'],
  teamwork: ['workplace_communication', 'conflict_resolution'],
  job_stability: ['first_job_skills', 'career_exploration'],
  peaceful: ['conflict_resolution', 'anger_management'],
  outgoing: ['self_confidence', 'social_skills'],
  gentle_speech: ['relationship_communication', 'workplace_communication'],
  open_mind: ['critical_thinking', 'conflict_resolution'],
};

const DIGNITY_POINTS = { exalted: 2, own: 1.5, friend: 0.5, neutral: 0, enemy: -0.5, debilitated: -2 };
const r2 = (x) => Math.round(x * 100) / 100;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const houseFrom = (sign, ref) => ((sign - ref + 12) % 12) + 1;

/** Strength of one graha (-2.5 .. 2.5) with the parts that made it. */
function grahaStrength(k, chart, ref) {
  const g = chart.grahas[k];
  const parts = [];
  const push = (code, value, extra = {}) => value && parts.push({ code, value, ...extra });
  const d = dignity(k, g.rashi);
  const dp = d === 'node' ? 0 : (DIGNITY_POINTS[d] ?? 0) / (k === 'rahu' || k === 'ketu' ? 2 : 1);
  push('dignity', dp, { dignity: d, sign: g.rashi });
  // Neecha bhanga: the lord of the debilitation sign in a kendra from the first house or from the Moon.
  if (d === 'debilitated' && k !== 'rahu' && k !== 'ketu') {
    const lord = SIGN_LORD[g.rashi];
    const ls = chart.grahas[lord].rashi;
    if (KENDRA.includes(houseFrom(ls, ref)) || KENDRA.includes(houseFrom(ls, chart.grahas.moon.rashi)))
      push('neecha_bhanga', 1.5, { lord });
  }
  const house = houseFrom(g.rashi, ref);
  if (GOOD_HOUSES.includes(house)) push('house', 0.5, { house });
  else if (DUSTHANA.includes(house)) push('house', -0.5, { house });
  const dig = { sun: 10, mars: 10, jupiter: 1, mercury: 1, moon: 4, venus: 4, saturn: 7 }[k];
  if (dig === house) push('dig_bala', 0.5);
  if (k !== 'sun' && k !== 'rahu' && k !== 'ketu') {
    const orb =
      g.retro && { mercury: 12, venus: 8 }[k]
        ? { mercury: 12, venus: 8 }[k]
        : { moon: 12, mars: 17, mercury: 14, jupiter: 11, venus: 10, saturn: 15 }[k];
    const diff = Math.abs(g.lon - chart.grahas.sun.lon) % 360;
    if (Math.min(diff, 360 - diff) <= orb) push('combust', -1);
  }
  if (g.navamsa === g.rashi) push('vargottama', 0.5);
  else {
    const nd = dignity(k, g.navamsa);
    if (nd === 'exalted' || nd === 'own') push('navamsa', 0.5, { dignity: nd, sign: g.navamsa });
    if (nd === 'debilitated') push('navamsa', -0.5, { dignity: nd, sign: g.navamsa });
  }
  // The lord of the nakshatra the graha sits in passes on its own strength.
  const nl = DASHA_LORDS[g.nakshatra % 9];
  if (nl !== k && nl !== 'rahu' && nl !== 'ketu') {
    const nd = dignity(nl, chart.grahas[nl].rashi);
    if (nd === 'exalted' || nd === 'own')
      push('nak_lord', 0.5, { nakshatra: g.nakshatra, lord: nl, dignity: nd });
    if (nd === 'debilitated') push('nak_lord', -0.5, { nakshatra: g.nakshatra, lord: nl, dignity: nd });
  }
  const total = clamp(
    parts.reduce((s, p) => s + p.value, 0),
    -2.5,
    2.5,
  );
  return { total, parts, sign: g.rashi, house };
}

const aspectsHouse = (from, fromHouse, house) =>
  (ASPECTS[from] ?? [7]).some((n) => ((fromHouse + n - 2) % 12) + 1 === house);

/**
 * @param {object} chart the saved chart
 * @returns {{ version:number, basis:'lagna'|'moon', lagna_uncertain:boolean,
 *   traits: Array<{key:string, rating:number, score:number, reasons:object[]}> }}
 */
export function chartTraits(chart) {
  const features = chartFeatures(chart, null);
  const hasLagna = Boolean(chart.lagna);
  const ref = hasLagna ? chart.lagna.rashi : chart.grahas.moon.rashi;
  const strength = {};
  for (const k of Object.keys(chart.grahas)) strength[k] = grahaStrength(k, chart, ref);
  const houseOf = (k) => strength[k].house;
  const moonSign = chart.grahas.moon.rashi;
  const withMoon = (list) => list.filter((k) => k !== 'moon' && chart.grahas[k].rashi === moonSign);
  const yogaKeys = new Set(features.yogas.map((y) => y.key));
  const gana = chart.panchanga.gana;

  const special = {
    gana_courage: () => (gana === 'rakshasa' ? [{ type: 'gana', gana, effect: 0.4 }] : []),
    gana_patience: () =>
      gana === 'deva'
        ? [{ type: 'gana', gana, effect: 0.5 }]
        : gana === 'rakshasa'
          ? [{ type: 'gana', gana, effect: -0.5 }]
          : [],
    gana_kindness: () => (gana === 'deva' ? [{ type: 'gana', gana, effect: 0.4 }] : []),
    moon_conj_hot: () =>
      withMoon(['mars', 'rahu']).map((k) => ({ type: 'conjunction', grahas: ['moon', k], effect: -0.5 })),
    moon_conj_nodes: () =>
      withMoon(['rahu', 'ketu']).map((k) => ({ type: 'conjunction', grahas: ['moon', k], effect: -0.5 })),
    moon_conj_all: () =>
      withMoon(['saturn', 'rahu', 'ketu']).map((k) => ({
        type: 'conjunction',
        grahas: ['moon', k],
        effect: k === 'saturn' ? -0.3 : -0.5,
      })),
    jupiter_on_moon: () => {
      // Jupiter with the Moon, or the Moon 5th, 7th or 9th from Jupiter (Jupiter's aspects).
      const n = houseFrom(moonSign, chart.grahas.jupiter.rashi);
      return [1, 5, 7, 9].includes(n)
        ? [{ type: 'aspect', from: 'jupiter', target: 'moon', effect: 0.5 }]
        : [];
    },
    paksha: () => {
      // Paksha bala: bright near the full moon, dark near the new moon.
      const t = chart.panchanga.tithi;
      const fromNew = t <= 15 ? t : 30 - t; // 0..15
      if (fromNew >= 11) return [{ type: 'paksha', tithi: t, effect: 0.5 }];
      if (fromNew <= 3) return [{ type: 'paksha', tithi: t, effect: -0.5 }];
      return [];
    },
  };

  const traits = TRAITS.map((trait) => {
    const reasons = [];
    for (const [k, w] of trait.karakas) {
      const s = strength[k];
      if (s.total !== 0)
        reasons.push({
          type: 'karaka',
          graha: k,
          sign: s.sign,
          house: s.house,
          effect: r2(w * s.total),
          parts: s.parts,
        });
    }
    for (const h of trait.houses) {
      const sign = (ref + h - 1) % 12;
      const lord = SIGN_LORD[sign];
      const ls = strength[lord];
      if (ls.total !== 0)
        reasons.push({
          type: 'house_lord',
          house: h,
          lord,
          lord_house: ls.house,
          lord_sign: ls.sign,
          effect: r2(0.7 * ls.total),
          parts: ls.parts,
        });
      for (const k of Object.keys(chart.grahas)) {
        if (houseOf(k) !== h) continue;
        let effect;
        if (trait.tendency) effect = 0.3;
        else if (MALEFICS.includes(k)) effect = UPACHAYA.includes(h) ? 0.5 : -0.5;
        else if (k === 'moon') effect = chart.panchanga.paksha === 'shukla' ? 0.5 : 0;
        else effect = 0.5;
        if (effect)
          reasons.push({
            type: 'occupant',
            house: h,
            graha: k,
            effect,
            upachaya: !trait.tendency && MALEFICS.includes(k) && UPACHAYA.includes(h),
            tendency: Boolean(trait.tendency) || undefined,
          });
      }
      if (trait.tendency) continue;
      for (const from of Object.keys(ASPECTS)) {
        const fh = houseOf(from);
        if (fh === h || !aspectsHouse(from, fh, h)) continue;
        const effect = from === 'jupiter' ? 0.5 : UPACHAYA.includes(h) ? 0 : -0.5;
        if (effect) reasons.push({ type: 'aspect', from, house: h, effect });
      }
    }
    for (const [y, effect] of trait.yogas)
      if (yogaKeys.has(y)) reasons.push({ type: 'yoga', yoga: y, effect });
    for (const name of trait.extra ?? []) reasons.push(...special[name]());
    for (const [k, houses, effect] of trait.placements ?? [])
      if (houses.includes(houseOf(k)))
        reasons.push({ type: 'placement', graha: k, house: houseOf(k), effect });
    for (const [quality, effect] of trait.lagnaSigns ?? [])
      if (QUALITY_SIGNS[quality].includes(ref))
        reasons.push({ type: 'lagna_sign', sign: ref, quality, effect });
    for (const [h, quality, effect] of trait.lordSigns ?? []) {
      const lord = SIGN_LORD[(ref + h - 1) % 12];
      const ls = chart.grahas[lord].rashi;
      if (QUALITY_SIGNS[quality].includes(ls))
        reasons.push({ type: 'lord_sign', house: h, lord, sign: ls, quality, effect });
    }

    const score = r2(reasons.reduce((s, r) => s + r.effect, 0));
    reasons.sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect));
    return {
      key: trait.key,
      group: trait.group,
      tendency: Boolean(trait.tendency),
      rating: ratingOf(trait.key, score),
      score,
      reasons,
    };
  });

  return {
    version: TRAITS_VERSION,
    basis: hasLagna ? 'lagna' : 'moon',
    lagna_uncertain: Boolean(chart.uncertain?.lagna),
    // The nature of the lagna sign (or the Moon sign without a birth time): a short description on the page.
    nature: { sign: ref, from: hasLagna ? 'lagna' : 'moon' },
    traits,
  };
}

// DECISION: the rating compares the score with many other births, per trait (some traits have more rules, so their
// raw scores run higher). Cut-offs = the 12th / 34th / 66th / 88th percentile of each trait's score over 4,000 random
// births 1945-2006 in 8 cities (20% with no birth time): about 12% very weak, 22% weak, 32% medium, 22% good,
// 12% very good. Re-make them (scratch generator over the same births) whenever the rules or TRAITS_VERSION change.
export const RATING_CUTS = {
  patience: [-0.95, 0.3, 1.7, 3.05],
  kindness: [-1.1, 0.2, 1.75, 3.15],
  confidence: [-0.75, 0.35, 1.5, 2.75],
  leadership: [-0.3, 1.25, 2.95, 4.5],
  humility: [-1.35, -0.15, 1.2, 2.4],
  honesty: [-1.5, 0, 1.8, 3.4],
  courage: [-0.15, 1.15, 2.55, 3.9],
  intelligence: [-1.2, 0.25, 1.85, 3.2],
  speech: [-1.1, 0.1, 1.4, 2.65],
  learning: [-1.65, -0.05, 1.7, 3.45],
  creativity: [-1, 0.35, 1.75, 3.15],
  business: [-0.55, 0.85, 2.5, 3.95],
  skill: [-0.15, 1.35, 2.95, 4.3],
  focus: [-0.6, 0.25, 1.3, 2.15],
  emotional_balance: [-0.85, 0.5, 1.8, 3.05],
  love: [-1.15, 0.35, 2, 3.65],
  family: [-1.15, 0.25, 1.7, 3],
  social: [-0.4, 0.9, 2.45, 3.7],
  trust: [-0.6, 0.2, 0.9, 1.6],
  hard_work: [0.2, 1.7, 3.3, 4.9],
  discipline: [-0.35, 0.7, 2.15, 3.4],
  travel: [0.1, 1.45, 2.85, 4.15],
  spirituality: [-0.45, 0.9, 2.3, 3.75],
  money: [-0.4, 1.1, 2.55, 3.85],
  obedience: [-0.2, 0.8, 2.05, 3.1],
  independence: [-0.3, 0.6, 1.7, 2.8],
  service: [0, 1, 2.15, 3.2],
  respect_elders: [-1.25, 0, 1.5, 2.8],
  loyalty: [-0.75, 0.3, 1.45, 2.7],
  responsibility: [-0.2, 0.85, 2, 3.25],
  teamwork: [-0.45, 0.8, 2.2, 3.55],
  job_stability: [-0.45, 0.6, 1.8, 3],
  peaceful: [-0.85, 0.25, 1.5, 2.65],
  outgoing: [-0.6, 0.8, 2.25, 3.6],
  gentle_speech: [-1, 0.25, 1.45, 2.65],
  open_mind: [-1.35, -0.2, 1.15, 2.4],
};
/** 1 = very weak, 2 = weak, 3 = medium, 4 = good, 5 = very good. */
export function ratingOf(key, score) {
  let rating = 1;
  for (const cut of RATING_CUTS[key] ?? []) if (score > cut) rating += 1;
  return rating;
}

/**
 * Topic keys to feed from the weak traits: very weak → up to 2 topics, weak → 1; at most 4 in all,
 * weakest first. `map` is the admin map trait → topic keys; `active` the set of active topic keys.
 */
export function weakTopics(traits, map, active) {
  const out = [];
  const weak = traits
    .filter((t) => t.rating <= 2 && !BY_KEY[t.key]?.tendency)
    .sort((a, b) => a.rating - b.rating || a.score - b.score);
  for (const t of weak) {
    const want = t.rating === 1 ? 2 : 1;
    const keys = (map[t.key] ?? []).filter((k) => active.has(k) && !out.includes(k)).slice(0, want);
    out.push(...keys);
    if (out.length >= 4) break;
  }
  return out.slice(0, 4);
}
