// Fixed numbers for the My Stars traits, used inside trait QR codes (admin decision, Dec 2026).
// APPEND ONLY: never change or reuse a number, because QRs already shown carry them. A new trait in traits.js gets
// the next free number here (test/astro/traitCodes.test.js fails until it has one). Ratings are their own numbers:
// 1 very weak .. 5 very good (tendencies: 1 very low .. 5 very strong).
export const TRAIT_CODES = Object.freeze({
  patience: 1,
  kindness: 2,
  confidence: 3,
  leadership: 4,
  humility: 5,
  honesty: 6,
  courage: 7,
  intelligence: 8,
  speech: 9,
  learning: 10,
  creativity: 11,
  business: 12,
  skill: 13,
  focus: 14,
  emotional_balance: 15,
  love: 16,
  family: 17,
  social: 18,
  trust: 19,
  hard_work: 20,
  discipline: 21,
  travel: 22,
  spirituality: 23,
  money: 24,
  obedience: 25,
  independence: 26,
  service: 27,
  respect_elders: 28,
  loyalty: 29,
  responsibility: 30,
  teamwork: 31,
  job_stability: 32,
  peaceful: 33,
  outgoing: 34,
  gentle_speech: 35,
  open_mind: 36,
});

export const CODE_TRAITS = Object.freeze(
  Object.fromEntries(Object.entries(TRAIT_CODES).map(([k, n]) => [n, k])),
);
