// My Stars, career guess (admin decision, Dec 2026): the settings an admin may want to change.
// Which kinds of work each graha signifies, and the rules that turn the 10 methods into an "agreement" score.
// Change the numbers here; bump CAREER_RULES_VERSION so cached results (horoscope_career) are worked out again.

/** Bump when anything below (or the rules in career.js) changes. */
export const CAREER_RULES_VERSION = 1;

/**
 * Kinds of work each graha signifies (classical karakatva, as given by the admin). Keys only: the names in each
 * language are in the client i18n files (stars.career.field.*). Rahu and Ketu share theirs.
 */
export const GRAHA_FIELDS = {
  sun: ['government', 'administration'],
  moon: ['public_service', 'nursing', 'food'],
  mars: ['military', 'police', 'engineering', 'surgery'],
  mercury: ['trade', 'accounting', 'media', 'it'],
  jupiter: ['teaching', 'law', 'banking', 'counselling'],
  venus: ['arts', 'fashion', 'entertainment'],
  saturn: ['factory', 'construction', 'labour', 'oil', 'minerals'],
  rahu: ['foreign', 'technology', 'research', 'spiritual'],
  ketu: ['foreign', 'technology', 'research', 'spiritual'],
};
export const FIELD_KEYS = [...new Set(Object.values(GRAHA_FIELDS).flat())];

/**
 * How the "agreement between methods" is worked out. It is NOT a real probability: it says how strongly the
 * classical methods point the same way for this chart.
 *   method % = base + the main graha's strength + sameGraha × (other methods with the same main graha)
 *              + sharedField × (other methods whose graha shares a kind of work) [+ transit for method 7]
 */
export const SCORING = {
  // Weight of each method in the summary (top kinds of work) and in method 10's count.
  methodWeight: {
    lagna_10th: 1,
    moon_sun_10th: 0.8,
    navamsa_lord: 0.8,
    dasamsa: 1,
    amatyakaraka: 0.9,
    artha_trikona: 0.6,
    dasha_transit: 0.6,
    star_lord: 0.7,
    kp_sub_lord: 0.8,
  },
  // Grahas that only support a method's answer (planets in the 10th, the other lord ...) count this share.
  secondaryShare: 0.5,
  // Strength of the main graha (added to the %; as a factor 1 + x in the summary).
  // DECISION: classical texts give a retrograde graha extra strength (cheshta bala), so retrograde adds a little.
  strength: {
    exalted: 0.25,
    own: 0.2,
    friend: 0.1,
    neutral: 0,
    node: 0,
    enemy: -0.1,
    debilitated: -0.25,
    neecha_bhanga: 0.15,
    retrograde: 0.05,
    combust: -0.15,
  },
  agreement: { base: 0.35, sameGraha: 0.08, sharedField: 0.03, min: 0.05, max: 0.95 },
  // Gochara from the Moon sign (classical good houses): Jupiter in 2, 5, 7, 9, 11; Saturn in 3, 6, 11.
  transit: {
    jupiterGood: [2, 5, 7, 9, 11],
    saturnGood: [3, 6, 11],
    jupiterBonus: 0.05,
    saturnBonus: 0.03,
    saturnHard: [12, 1, 2], // sade sati
    saturnHardPenalty: -0.03,
  },
  // Method 6: below this difference between the job and business scores the answer is "both".
  jobBusinessMargin: 0.75,
  // Method 7: how far ahead to look for a good career period.
  dashaHorizonYears: 25,
  // Prefer a period where both the maha and the bhukti lord are career grahas if it starts within this many years.
  dashaPreferYears: 12,
  topFields: 3,
};
