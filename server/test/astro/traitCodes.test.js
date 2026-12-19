import { describe, it, expect } from 'vitest';
import { TRAIT_KEYS } from '../../src/services/astro/traits.js';
import { CODE_TRAITS, TRAIT_CODES } from '../../src/services/astro/traitCodes.js';

// The numbers are inside QRs people already hold: they must never change.
const FROZEN = {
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
};

describe('trait QR codes', () => {
  it('every trait has a number (add the next free number for a new trait)', () => {
    for (const k of TRAIT_KEYS) expect(TRAIT_CODES[k], k).toBeTypeOf('number');
  });

  it('numbers are unique, 1..255, and map back', () => {
    const nums = Object.values(TRAIT_CODES);
    expect(new Set(nums).size).toBe(nums.length);
    for (const [k, n] of Object.entries(TRAIT_CODES)) {
      expect(n).toBeGreaterThanOrEqual(1);
      expect(n).toBeLessThanOrEqual(255);
      expect(CODE_TRAITS[n]).toBe(k);
    }
  });

  it('existing numbers never change', () => {
    for (const [k, n] of Object.entries(FROZEN)) expect(TRAIT_CODES[k], k).toBe(n);
  });
});
