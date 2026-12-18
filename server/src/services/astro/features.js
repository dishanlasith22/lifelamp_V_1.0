// Chart features for the My Stars AI guide (stage 2). Everything here is computed by rules from the saved chart,
// never guessed by the AI: the AI only explains these facts in plain words.
// Classical Parashari rules, kept simple and well known: sign lords, exaltation / debilitation, natural friendships,
// combustion, directional strength, a short list of named yogas, Jaimini atmakaraka / amatyakaraka, the 10th house.
// PRIVACY: the output holds no dates (dasha dates would give the birth date), only signs, houses and durations.

import { NAKSHATRAS, RASHIS, VARAS, YOGAS } from './constants.js';

const SEVEN = ['sun', 'moon', 'mars', 'mercury', 'jupiter', 'venus', 'saturn'];

/** Lord of each sign (index 0 = Mesha). */
export const SIGN_LORD = [
  'mars',
  'venus',
  'mercury',
  'moon',
  'sun',
  'mercury',
  'venus',
  'mars',
  'jupiter',
  'saturn',
  'saturn',
  'jupiter',
];
const EXALT = { sun: 0, moon: 1, mars: 9, mercury: 5, jupiter: 3, venus: 11, saturn: 6, rahu: 1, ketu: 7 };
const FRIENDS = {
  sun: ['moon', 'mars', 'jupiter'],
  moon: ['sun', 'mercury'],
  mars: ['sun', 'moon', 'jupiter'],
  mercury: ['sun', 'venus'],
  jupiter: ['sun', 'moon', 'mars'],
  venus: ['mercury', 'saturn'],
  saturn: ['mercury', 'venus'],
};
const ENEMIES = {
  sun: ['venus', 'saturn'],
  moon: [],
  mars: ['mercury'],
  mercury: ['moon'],
  jupiter: ['mercury', 'venus'],
  venus: ['sun', 'moon'],
  saturn: ['sun', 'moon', 'mars'],
};
// Degrees from the Sun within which a graha is combust (retrograde Mercury / Venus: smaller orb).
const COMBUST = { moon: 12, mars: 17, mercury: 14, jupiter: 11, venus: 10, saturn: 15 };
const COMBUST_RETRO = { mercury: 12, venus: 8 };
// House where each graha gets directional strength (dig bala).
const DIG = { sun: 10, mars: 10, jupiter: 1, mercury: 1, moon: 4, venus: 4, saturn: 7 };
const KENDRA = [1, 4, 7, 10];
const TRIKONA = [1, 5, 9];
const DUSTHANA = [6, 8, 12];
const MAHAPURUSHA = {
  mars: 'ruchaka',
  mercury: 'bhadra',
  jupiter: 'hamsa',
  venus: 'malavya',
  saturn: 'sasa',
};

const houseFrom = (sign, ref) => ((sign - ref + 12) % 12) + 1;
const angleDiff = (a, b) => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};

/** exalted | debilitated | own | friend | neutral | enemy (Rahu / Ketu: exalted, debilitated or node). */
export function dignity(graha, sign) {
  if (EXALT[graha] === sign) return 'exalted';
  if ((EXALT[graha] + 6) % 12 === sign) return 'debilitated';
  if (graha === 'rahu' || graha === 'ketu') return 'node';
  const lord = SIGN_LORD[sign];
  if (lord === graha) return 'own';
  if (FRIENDS[graha].includes(lord)) return 'friend';
  if (ENEMIES[graha].includes(lord)) return 'enemy';
  return 'neutral';
}

/** Houses (1-12, counted from ref) that a graha rules. */
const ownedHouses = (graha, ref) =>
  SIGN_LORD.map((l, s) => (l === graha ? houseFrom(s, ref) : null))
    .filter(Boolean)
    .sort((a, b) => a - b);

const DIGNITY_SCORE = { exalted: 5, own: 4, friend: 2, neutral: 1, node: 1, enemy: 0, debilitated: -2 };

/**
 * @param {object} chart the saved chart (computeChart output)
 * @param {{ maha: object, bhukti: object, antara?: object } | null} current running periods (currentDasha)
 * @param {number} nowMs
 */
export function chartFeatures(chart, current, nowMs = Date.now()) {
  const g = chart.grahas;
  const hasLagna = Boolean(chart.lagna);
  // DECISION: with no known birth time the Moon's sign is used as the first house (chandra lagna), as is usual.
  const ref = hasLagna ? chart.lagna.rashi : g.moon.rashi;
  const moonSign = g.moon.rashi;
  const sign = (k) => g[k].rashi;

  const grahas = {};
  for (const k of Object.keys(g)) {
    const house = houseFrom(sign(k), ref);
    const dig = DIG[k] === house;
    const orb = g[k].retro && COMBUST_RETRO[k] ? COMBUST_RETRO[k] : COMBUST[k];
    const combust = orb != null && angleDiff(g[k].lon, g.sun.lon) <= orb;
    const d = dignity(k, sign(k));
    let score = DIGNITY_SCORE[d];
    if (KENDRA.includes(house) || TRIKONA.includes(house)) score += 1;
    if (DUSTHANA.includes(house)) score -= 1;
    if (dig) score += 1;
    if (combust) score -= 1;
    grahas[k] = {
      sign: RASHIS[sign(k)],
      house,
      nakshatra: NAKSHATRAS[g[k].nakshatra],
      dignity: d,
      retrograde: Boolean(g[k].retro) && k !== 'rahu' && k !== 'ketu',
      combust,
      directional_strength: dig,
      navamsa_sign: RASHIS[g[k].navamsa],
      navamsa_dignity: dignity(k, g[k].navamsa),
      rules_houses: k === 'rahu' || k === 'ketu' ? [] : ownedHouses(k, ref),
      score,
    };
  }

  const strongest = SEVEN.slice()
    .sort((a, b) => grahas[b].score - grahas[a].score)
    .slice(0, 3);
  const weakest = SEVEN.slice()
    .sort((a, b) => grahas[a].score - grahas[b].score)
    .slice(0, 2)
    .filter((k) => grahas[k].score <= 0);

  // Jaimini karakas: the highest degree within its sign = atmakaraka, the next = amatyakaraka (career).
  const byDeg = SEVEN.slice().sort((a, b) => g[b].deg - g[a].deg);

  // ---- yogas (named, rule based) ----
  const yogas = [];
  const add = (key, grahasIn, kind = 'positive') => yogas.push({ key, grahas: grahasIn, kind });
  for (const [k, name] of Object.entries(MAHAPURUSHA)) {
    const d = grahas[k].dignity;
    if ((d === 'own' || d === 'exalted') && KENDRA.includes(grahas[k].house)) add(name, [k]);
  }
  if (KENDRA.includes(houseFrom(sign('jupiter'), moonSign))) add('gajakesari', ['jupiter', 'moon']);
  if (sign('sun') === sign('mercury')) add('budhaditya', ['sun', 'mercury']);
  if (sign('moon') === sign('mars')) add('chandra_mangala', ['moon', 'mars']);
  // Planets (not Sun, Rahu, Ketu) on either side of the Moon.
  const near = (h) =>
    ['mars', 'mercury', 'jupiter', 'venus', 'saturn'].filter((k) => houseFrom(sign(k), moonSign) === h);
  const second = near(2);
  const twelfth = near(12);
  if (second.length && twelfth.length) add('durudhara', [...second, ...twelfth]);
  else if (second.length) add('sunapha', second);
  else if (twelfth.length) add('anapha', twelfth);
  // Kemadruma is cancelled by a graha with the Moon or in a kendra from it.
  else if (
    !['mars', 'mercury', 'jupiter', 'venus', 'saturn'].some((k) =>
      KENDRA.includes(houseFrom(sign(k), moonSign)),
    )
  )
    add('kemadruma', ['moon'], 'challenge');
  if (hasLagna) {
    const lordOf = (h) => SIGN_LORD[(ref + h - 1) % 12];
    // Raja yoga: a kendra lord and a trikona lord together (or one graha ruling both: yogakaraka).
    const kendraLords = new Set([4, 7, 10].map(lordOf));
    const trikonaLords = new Set([5, 9].map(lordOf));
    for (const k of SEVEN) if (kendraLords.has(k) && trikonaLords.has(k)) add('yogakaraka', [k]);
    const seen = new Set();
    for (const a of kendraLords)
      for (const b of trikonaLords) {
        const id = [a, b].sort().join('+');
        if (a !== b && sign(a) === sign(b) && !seen.has(id)) {
          seen.add(id);
          add('raja', [a, b]);
        }
      }
    // Dhana yoga: lord of 2 or 11 together with the lord of 1, 5 or 9.
    const wealth = new Set([2, 11].map(lordOf));
    const fortune = new Set([1, 5, 9].map(lordOf));
    const dseen = new Set();
    for (const a of wealth)
      for (const b of fortune) {
        const id = [a, b].sort().join('+');
        if (a !== b && sign(a) === sign(b) && !dseen.has(id)) {
          dseen.add(id);
          add('dhana', [a, b]);
        }
      }
    // Viparita raja yoga: a lord of 6, 8 or 12 placed in 6, 8 or 12.
    for (const h of DUSTHANA) {
      const l = lordOf(h);
      if (
        DUSTHANA.includes(grahas[l].house) &&
        !yogas.some((y) => y.key === 'viparita_raja' && y.grahas[0] === l)
      )
        add('viparita_raja', [l]);
    }
  }

  // ---- career ----
  const tenthSign = (ref + 9) % 12;
  const tenthLord = SIGN_LORD[tenthSign];
  const career = {
    tenth_sign: RASHIS[tenthSign],
    tenth_lord: tenthLord,
    tenth_lord_house: grahas[tenthLord].house,
    tenth_lord_sign: grahas[tenthLord].sign,
    tenth_lord_dignity: grahas[tenthLord].dignity,
    grahas_in_tenth: Object.keys(grahas).filter((k) => grahas[k].house === 10),
    tenth_from_moon_sign: RASHIS[(moonSign + 9) % 12],
    grahas_tenth_from_moon: Object.keys(g).filter((k) => houseFrom(sign(k), moonSign) === 10),
    amatyakaraka: byDeg[1],
    d10_lagna_sign: chart.vargas?.d10Lagna == null ? null : RASHIS[chart.vargas.d10Lagna],
    d10_lagna_lord: chart.vargas?.d10Lagna == null ? null : SIGN_LORD[chart.vargas.d10Lagna],
  };
  if (career.d10_lagna_lord) career.d10_lagna_lord_d10_sign = RASHIS[g[career.d10_lagna_lord].dasamsa];

  // ---- running dasha (lords, houses, time left; no dates) ----
  const left = (p) =>
    p ? Math.max(0, Math.round((Date.parse(p.end) - nowMs) / (30.4375 * 86400_000))) : null;
  const period = (p) =>
    p
      ? {
          lord: p.lord,
          house: grahas[p.lord].house,
          dignity: grahas[p.lord].dignity,
          rules_houses: grahas[p.lord].rules_houses,
          months_left: left(p),
        }
      : null;
  const periods = chart.dasha?.periods ?? [];
  const mahaIdx = current?.maha ? periods.findIndex((p) => p.start === current.maha.start) : -1;
  const dasha = {
    maha: period(current?.maha),
    bhukti: period(current?.bhukti),
    next_maha: mahaIdx >= 0 && periods[mahaIdx + 1] ? periods[mahaIdx + 1].lord : null,
  };

  return {
    birth_time_known: hasLagna,
    birth_time_accuracy: chart.timeAccuracy,
    first_house_from: hasLagna ? 'lagna' : 'moon',
    lagna: hasLagna
      ? {
          sign: RASHIS[chart.lagna.rashi],
          nakshatra: NAKSHATRAS[chart.lagna.nakshatra],
          lord: SIGN_LORD[chart.lagna.rashi],
          lord_house: grahas[SIGN_LORD[chart.lagna.rashi]].house,
          lord_dignity: grahas[SIGN_LORD[chart.lagna.rashi]].dignity,
          navamsa_lagna_sign: RASHIS[chart.vargas.d9Lagna],
          uncertain: Boolean(chart.uncertain?.lagna),
        }
      : null,
    moon: {
      sign: RASHIS[moonSign],
      nakshatra: NAKSHATRAS[g.moon.nakshatra],
      pada: g.moon.pada,
      sign_uncertain: Boolean(chart.uncertain?.moonRashi),
      nakshatra_uncertain: Boolean(chart.uncertain?.nakshatra),
    },
    sun_sign: RASHIS[sign('sun')],
    atmakaraka: byDeg[0],
    panchanga: {
      tithi: chart.panchanga.tithi,
      paksha: chart.panchanga.paksha,
      yoga: YOGAS[chart.panchanga.yoga - 1],
      karana: chart.panchanga.karana,
      gana: chart.panchanga.gana,
      nadi: chart.panchanga.nadi,
      vara: VARAS[chart.panchanga.vara],
    },
    grahas,
    strongest,
    weakest,
    yogas,
    career,
    dasha,
  };
}

/** Yoga keys the guide may describe (the AI must use only these). */
export const YOGA_KEYS = [
  'ruchaka',
  'bhadra',
  'hamsa',
  'malavya',
  'sasa',
  'gajakesari',
  'budhaditya',
  'chandra_mangala',
  'sunapha',
  'anapha',
  'durudhara',
  'kemadruma',
  'yogakaraka',
  'raja',
  'dhana',
  'viparita_raja',
];
