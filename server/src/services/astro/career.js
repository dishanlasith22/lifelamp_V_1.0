// My Stars, career guess (admin decision, Dec 2026): ten classical methods read from the SAVED chart only
// (no new birth chart is worked out). Each method gives a main graha (and supporting ones) and the kinds of work
// they signify (careerConfig.js). A method whose data is not in the saved chart says so ("no data") and never
// makes up a value:
//   - no known birth time → no lagna, so the lagna-based methods (1, 3, 4, 6, 8) have no data;
//   - KP (method 9) needs Placidus house cusps, which need the birth time and place: not stored → no data.
// The only new astronomy is today's transit of Jupiter and Saturn (method 7), for today's date, not the birth.
// The "agreement" % says how much the methods agree; it is not a statistical probability.
// PRIVACY: reads the chart the user saved; the result holds dasha dates only, as the saved chart already does.

import { DASHA_LORDS } from './constants.js';
import { dignity, SIGN_LORD } from './features.js';
import { siderealPositions } from './ephemeris.js';
import { CAREER_RULES_VERSION, GRAHA_FIELDS, SCORING } from './careerConfig.js';

const SEVEN = ['sun', 'moon', 'mars', 'mercury', 'jupiter', 'venus', 'saturn'];
const NINE = [...SEVEN, 'rahu', 'ketu'];
const KENDRA = [1, 4, 7, 10];
const TRIKONA = [1, 5, 9];
const DUSTHANA = [6, 8, 12];
const COMBUST = { moon: 12, mars: 17, mercury: 14, jupiter: 11, venus: 10, saturn: 15 };
const COMBUST_RETRO = { mercury: 12, venus: 8 };
const POWER = { exalted: 2, own: 1.5, friend: 0.5, neutral: 0, node: 0, enemy: -0.5, debilitated: -2 };

export const METHOD_KEYS = [
  'lagna_10th',
  'moon_sun_10th',
  'navamsa_lord',
  'dasamsa',
  'amatyakaraka',
  'artha_trikona',
  'dasha_transit',
  'star_lord',
  'kp_sub_lord',
  'karakatva',
];

const houseFrom = (sign, ref) => ((sign - ref + 12) % 12) + 1;
/** The sign n houses from `sign` (n = 1 is the sign itself). */
const nth = (sign, n) => (sign + n - 1) % 12;
const angle = (a, b) => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};
const r2 = (x) => Math.round(x * 100) / 100;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/**
 * @param {object} chart the saved chart (horoscope_charts.chart)
 * @param {number} nowMs today (for the running dasha and the transits)
 */
export function chartCareer(chart, nowMs = Date.now()) {
  const g = chart.grahas;
  const hasLagna = Boolean(chart.lagna);
  const lagna = hasLagna ? chart.lagna.rashi : null;
  const moonSign = g.moon.rashi;
  const occupants = (sign) => NINE.filter((k) => g[k].rashi === sign);

  const combust = (k) => {
    if (k === 'sun' || k === 'rahu' || k === 'ketu') return false;
    const orb = g[k].retro && COMBUST_RETRO[k] ? COMBUST_RETRO[k] : COMBUST[k];
    return angle(g[k].lon, g.sun.lon) <= orb;
  };
  const neechaBhanga = (k) => {
    if (dignity(k, g[k].rashi) !== 'debilitated' || k === 'rahu' || k === 'ketu') return false;
    const ls = g[SIGN_LORD[g[k].rashi]].rashi;
    return KENDRA.includes(houseFrom(ls, lagna ?? moonSign)) || KENDRA.includes(houseFrom(ls, moonSign));
  };

  /** Strength of a graha for the agreement %, with its parts (SCORING.strength). */
  const strength = {};
  for (const k of NINE) {
    const s = SCORING.strength;
    const parts = [];
    const d = dignity(k, g[k].rashi);
    if (s[d]) parts.push({ code: 'dignity', dignity: d, value: s[d] });
    if (neechaBhanga(k)) parts.push({ code: 'neecha_bhanga', value: s.neecha_bhanga });
    if (g[k].retro && k !== 'rahu' && k !== 'ketu') parts.push({ code: 'retrograde', value: s.retrograde });
    if (combust(k)) parts.push({ code: 'combust', value: s.combust });
    strength[k] = {
      dignity: d,
      retro: Boolean(g[k].retro) && k !== 'rahu' && k !== 'ketu',
      combust: combust(k),
      adj: r2(parts.reduce((t, p) => t + p.value, 0)),
      parts,
    };
  }
  /** Power used to pick the stronger of two grahas (dignity, house, combustion, neecha bhanga). */
  const power = (k, ref) => {
    const h = houseFrom(g[k].rashi, ref);
    let p = POWER[dignity(k, g[k].rashi)] ?? 0;
    if (KENDRA.includes(h) || TRIKONA.includes(h)) p += 0.5;
    if (DUSTHANA.includes(h)) p -= 0.5;
    if (strength[k].combust) p -= 1;
    if (neechaBhanga(k)) p += 1.5;
    return r2(p);
  };
  const stronger = (list, ref) =>
    list.slice().sort((a, b) => power(b, ref) - power(a, ref) || SEVEN.indexOf(a) - SEVEN.indexOf(b))[0];

  const noData = (key, missing) => ({ key, available: false, missing });
  const result = (key, graha, secondary, facts) => ({
    key,
    available: true,
    graha,
    secondary: [...new Set(secondary)].filter((k) => k !== graha),
    facts,
  });

  // Jaimini chara karakas (7-karaka scheme, as features.js): highest degree in its sign = atmakaraka, next = amatya.
  const byDeg = SEVEN.slice().sort((a, b) => g[b].deg - g[a].deg);
  const tenthLordLagna = hasLagna ? SIGN_LORD[nth(lagna, 10)] : null;

  const methods = {};

  // 1. The 10th house from the lagna and its lord.
  if (!hasLagna) methods.lagna_10th = noData('lagna_10th', 'no_birth_time');
  else {
    const sign = nth(lagna, 10);
    const lord = SIGN_LORD[sign];
    methods.lagna_10th = result('lagna_10th', lord, occupants(sign), {
      sign,
      lord,
      lordSign: g[lord].rashi,
      lordHouse: houseFrom(g[lord].rashi, lagna),
      occupants: occupants(sign),
    });
  }

  // 2. The 10th from the Moon and from the Sun: the stronger lord leads.
  {
    const fromMoon = nth(moonSign, 10);
    const fromSun = nth(g.sun.rashi, 10);
    const moonLord = SIGN_LORD[fromMoon];
    const sunLord = SIGN_LORD[fromSun];
    const lead = stronger([moonLord, sunLord], moonSign);
    methods.moon_sun_10th = result(
      'moon_sun_10th',
      lead,
      [moonLord, sunLord, ...occupants(fromMoon), ...occupants(fromSun)],
      {
        fromMoon: { sign: fromMoon, lord: moonLord, occupants: occupants(fromMoon) },
        fromSun: { sign: fromSun, lord: sunLord, occupants: occupants(fromSun) },
        lead: lead === moonLord ? 'moon' : 'sun',
      },
    );
  }

  // 3. Varahamihira: the lord of the navamsa sign the 10th lord stands in.
  if (!hasLagna) methods.navamsa_lord = noData('navamsa_lord', 'no_birth_time');
  else {
    const nav = g[tenthLordLagna].navamsa;
    const lord = SIGN_LORD[nav];
    methods.navamsa_lord = result('navamsa_lord', lord, [tenthLordLagna], {
      tenthLord: tenthLordLagna,
      navamsaSign: nav,
      navamsaLord: lord,
    });
  }

  // 4. Dasamsa (D10): the 10th lord of the D10 chart leads; the D10 lagna lord and the strongest D10 graha support.
  if (!hasLagna || chart.vargas?.d10Lagna == null) methods.dasamsa = noData('dasamsa', 'no_birth_time');
  else {
    const d10 = chart.vargas.d10Lagna;
    const tenth = nth(d10, 10);
    const lord = SIGN_LORD[tenth];
    const d10Power = (k) => {
      const h = houseFrom(g[k].dasamsa, d10);
      return (POWER[dignity(k, g[k].dasamsa)] ?? 0) + (KENDRA.includes(h) || TRIKONA.includes(h) ? 0.5 : 0);
    };
    const strongest = SEVEN.slice().sort(
      (a, b) => d10Power(b) - d10Power(a) || SEVEN.indexOf(a) - SEVEN.indexOf(b),
    )[0];
    methods.dasamsa = result('dasamsa', lord, [SIGN_LORD[d10], strongest], {
      d10Lagna: d10,
      lagnaLord: SIGN_LORD[d10],
      tenthSign: tenth,
      tenthLord: lord,
      strongest,
      strongestSign: g[strongest].dasamsa,
      strongestDignity: dignity(strongest, g[strongest].dasamsa),
    });
  }

  // 5. Jaimini: the amatyakaraka, and the 10th from the karakamsa (the atmakaraka's navamsa sign).
  {
    const ak = byDeg[0];
    const amk = byDeg[1];
    const karakamsa = g[ak].navamsa;
    const tenth = nth(karakamsa, 10);
    const inTenth = NINE.filter((k) => g[k].navamsa === tenth);
    methods.amatyakaraka = result('amatyakaraka', amk, [SIGN_LORD[tenth], ...inTenth], {
      amatyakaraka: amk,
      amatyaSign: g[amk].rashi,
      atmakaraka: ak,
      karakamsa,
      tenthSign: tenth,
      tenthLord: SIGN_LORD[tenth],
      occupants: inTenth,
    });
  }

  // 6. Artha trikona (2, 6, 10) and the 11th: the strongest of their lords; job (6th) or business (7th, 11th).
  if (!hasLagna) methods.artha_trikona = noData('artha_trikona', 'no_birth_time');
  else {
    const lords = Object.fromEntries([2, 6, 10, 11].map((h) => [h, SIGN_LORD[nth(lagna, h)]]));
    const lead = stronger(Object.values(lords), lagna);
    const seventh = SIGN_LORD[nth(lagna, 7)];
    // Service: the 6th lord (and Saturn, karaka of service). Business: the 7th lord (trade, partners), the 11th
    // lord (gains) and Mercury (karaka of trade). Grahas in those houses add to them.
    const inHouse = (h) => occupants(nth(lagna, h)).length * 0.5;
    const job = r2(power(lords[6], lagna) + 0.5 * power('saturn', lagna) + inHouse(6));
    const business = r2(
      power(seventh, lagna) +
        0.5 * power(lords[11], lagna) +
        0.5 * power('mercury', lagna) +
        inHouse(7) +
        0.5 * inHouse(11),
    );
    const diff = job - business;
    const mode = Math.abs(diff) < SCORING.jobBusinessMargin ? 'both' : diff > 0 ? 'job' : 'business';
    methods.artha_trikona = result('artha_trikona', lead, [], {
      lords,
      lead,
      seventhLord: seventh,
      jobScore: job,
      businessScore: business,
      mode,
    });
  }

  // 8. Star lord: the lord of the nakshatra the 10th lord stands in.
  if (!hasLagna) methods.star_lord = noData('star_lord', 'no_birth_time');
  else {
    const nak = g[tenthLordLagna].nakshatra;
    const lord = DASHA_LORDS[nak % 9];
    methods.star_lord = result('star_lord', lord, [tenthLordLagna], {
      tenthLord: tenthLordLagna,
      nakshatra: nak,
      starLord: lord,
    });
  }

  // 9. KP: needs the Placidus cusp of the 10th house (birth time + place), which the app does not store.
  methods.kp_sub_lord = noData('kp_sub_lord', 'kp_cusps');

  // 7. Dasha and transit: the next (or running) period of a career graha, and today's Jupiter / Saturn.
  {
    const ref = hasLagna ? lagna : moonSign;
    const careerLords = new Map(); // graha → why it is a career graha
    const addLord = (k, why) => {
      if (!careerLords.has(k)) careerLords.set(k, []);
      careerLords.get(k).push(why);
    };
    addLord(SIGN_LORD[nth(ref, 10)], 'tenth_lord');
    for (const k of occupants(nth(ref, 10))) addLord(k, 'in_tenth');
    addLord(byDeg[1], 'amatyakaraka');
    if (methods.dasamsa.available) addLord(methods.dasamsa.graha, 'd10_tenth_lord');
    if (methods.star_lord.available) addLord(methods.star_lord.graha, 'star_lord');

    const until = nowMs + SCORING.dashaHorizonYears * 365.25 * 86400_000;
    // The first period whose bhukti lord AND maha lord are career grahas, if it starts within dashaPreferYears;
    // otherwise the first whose bhukti lord is one.
    const prefer = nowMs + SCORING.dashaPreferYears * 365.25 * 86400_000;
    const candidates = [];
    let running = null;
    for (const maha of chart.dasha?.periods ?? []) {
      for (const b of maha.bhuktis ?? []) {
        const start = Date.parse(b.start);
        const end = Date.parse(b.end);
        if (start <= nowMs && nowMs < end)
          running = { maha: maha.lord, bhukti: b.lord, start: b.start, end: b.end };
        if (end <= nowMs || start > until || !careerLords.has(b.lord)) continue;
        const score = careerLords.has(maha.lord) ? 2 : 1;
        candidates.push({ maha: maha.lord, bhukti: b.lord, start: b.start, end: b.end, score });
      }
    }
    const best =
      candidates.find((c) => c.score === 2 && Date.parse(c.start) <= prefer) ?? candidates[0] ?? null;
    // Today's transit (for today's date only).
    const now = siderealPositions(new Date(nowMs), null).grahas;
    const jSign = Math.floor(now.jupiter.lon / 30);
    const sSign = Math.floor(now.saturn.lon / 30);
    const jFrom = houseFrom(jSign, moonSign);
    const sFrom = houseFrom(sSign, moonSign);
    const t = SCORING.transit;
    const transit = {
      jupiter: { sign: jSign, fromMoon: jFrom, good: t.jupiterGood.includes(jFrom) },
      saturn: {
        sign: sSign,
        fromMoon: sFrom,
        good: t.saturnGood.includes(sFrom),
        hard: t.saturnHard.includes(sFrom),
      },
    };
    transit.adj = r2(
      (transit.jupiter.good ? t.jupiterBonus : 0) +
        (transit.saturn.good ? t.saturnBonus : 0) +
        (transit.saturn.hard ? t.saturnHardPenalty : 0),
    );
    const lead = best ? best.bhukti : (running?.bhukti ?? null);
    methods.dasha_transit = lead
      ? result('dasha_transit', lead, best ? [best.maha] : [], {
          basis: hasLagna ? 'lagna' : 'moon',
          careerLords: [...careerLords].map(([k, why]) => ({ graha: k, why })),
          running,
          next: best,
          nextIsRunning: Boolean(best && running && best.start === running.start),
          transit,
        })
      : noData('dasha_transit', 'no_dasha');
  }

  // 10. Karakatva: the graha the methods above name most (weighted), and the work it signifies.
  {
    const tally = {};
    for (const m of Object.values(methods)) {
      if (!m.available) continue;
      const w = SCORING.methodWeight[m.key] ?? 0;
      tally[m.graha] = (tally[m.graha] ?? 0) + w;
      for (const k of m.secondary) tally[k] = (tally[k] ?? 0) + w * SCORING.secondaryShare;
    }
    const ranked = Object.entries(tally)
      .map(([k, v]) => [k, r2(v)])
      .sort((a, b) => b[1] - a[1] || strength[b[0]].adj - strength[a[0]].adj);
    methods.karakatva = ranked.length
      ? result(
          'karakatva',
          ranked[0][0],
          ranked.slice(1, 3).map(([k]) => k),
          {
            tally: ranked.map(([graha, score]) => ({ graha, score })),
          },
        )
      : noData('karakatva', 'no_methods');
  }

  // ---- agreement % per method ----
  const list = METHOD_KEYS.map((k) => methods[k]);
  const fieldsOf = (k) => GRAHA_FIELDS[k] ?? [];
  const a = SCORING.agreement;
  for (const m of list) {
    m.fields = m.available ? fieldsOf(m.graha) : [];
    if (!m.available) continue;
    const others = list.filter((o) => o.available && o.key !== m.key && o.key !== 'karakatva');
    const same = others.filter((o) => o.graha === m.graha).length;
    const shared = others.filter(
      (o) => o.graha !== m.graha && fieldsOf(o.graha).some((f) => m.fields.includes(f)),
    ).length;
    const parts = [
      { code: 'base', value: a.base },
      ...strength[m.graha].parts.map((p) => ({ ...p })),
      ...(same ? [{ code: 'same_graha', count: same, value: r2(same * a.sameGraha) }] : []),
      ...(shared ? [{ code: 'shared_field', count: shared, value: r2(shared * a.sharedField) }] : []),
      ...(m.key === 'dasha_transit' && m.facts.transit.adj
        ? [{ code: 'transit', value: m.facts.transit.adj }]
        : []),
    ];
    m.agreement = Math.round(
      100 *
        clamp(
          parts.reduce((t, p) => t + p.value, 0),
          a.min,
          a.max,
        ),
    );
    m.debug = { parts, strength: strength[m.graha] };
  }

  // ---- summary ----
  const fieldScore = {};
  const fieldBy = {};
  for (const m of list) {
    if (!m.available || m.key === 'karakatva') continue;
    const w = SCORING.methodWeight[m.key] ?? 0;
    const add = (k, share) => {
      for (const f of fieldsOf(k)) {
        fieldScore[f] = (fieldScore[f] ?? 0) + w * share * (1 + strength[k].adj);
        (fieldBy[f] ??= new Set()).add(m.key);
      }
    };
    add(m.graha, 1);
    for (const k of m.secondary) add(k, SCORING.secondaryShare);
  }
  // DECISION: every kind of work of one graha gets the same score, so the summary ranks groups of work by graha
  // (Rahu and Ketu share theirs: one group). Top 3 groups, each with its kinds of work.
  const groups = new Map();
  for (const [f, score] of Object.entries(fieldScore)) {
    const grahas = Object.keys(GRAHA_FIELDS).filter((k) => GRAHA_FIELDS[k].includes(f));
    const id = grahas.join('+');
    const grp = groups.get(id) ?? { grahas, fields: [], score: 0, methods: new Set() };
    grp.fields.push(f);
    grp.score = Math.max(grp.score, score);
    for (const mk of fieldBy[f]) grp.methods.add(mk);
    groups.set(id, grp);
  }
  const best3 = [...groups.values()].sort((x, y) => y.score - x.score).slice(0, SCORING.topFields);
  const total = best3.reduce((t, x) => t + x.score, 0) || 1;
  const top = best3.map((x) => ({
    grahas: x.grahas,
    fields: x.fields,
    score: r2(x.score),
    share: Math.round((100 * x.score) / total),
    methods: x.methods.size,
  }));
  const dt = methods.dasha_transit;

  return {
    version: CAREER_RULES_VERSION,
    basis: hasLagna ? 'lagna' : 'moon',
    lagnaUncertain: Boolean(chart.uncertain?.lagna),
    methods: list,
    summary: {
      topFields: top,
      mode: methods.artha_trikona.available ? methods.artha_trikona.facts.mode : null,
      nextPeriod: dt.available ? dt.facts.next : null,
      available: list.filter((m) => m.available && m.key !== 'karakatva').length,
    },
    debug: {
      strength,
      power: Object.fromEntries(NINE.map((k) => [k, power(k, hasLagna ? lagna : moonSign)])),
      karakaOrder: byDeg.map((k) => ({ graha: k, deg: g[k].deg })),
      fieldScores: Object.fromEntries(Object.entries(fieldScore).map(([f, v]) => [f, r2(v)])),
      input: {
        lagna: hasLagna
          ? { rashi: lagna, deg: chart.lagna.deg, d9: chart.vargas?.d9Lagna, d10: chart.vargas?.d10Lagna }
          : null,
        grahas: Object.fromEntries(
          NINE.map((k) => [
            k,
            {
              rashi: g[k].rashi,
              deg: g[k].deg,
              house: g[k].house,
              nakshatra: g[k].nakshatra,
              pada: g[k].pada,
              navamsa: g[k].navamsa,
              dasamsa: g[k].dasamsa,
              retro: g[k].retro,
            },
          ]),
        ),
      },
    },
  };
}
