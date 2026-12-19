import { describe, it, expect } from 'vitest';
import { useTestConfig } from './helpers/testConfig.js';
import { selectLifeTraits } from '../src/services/lifeTraitService.js';
import { cleanJob } from '../src/services/admin/jobProfilesService.js';
import { companionZod } from '../src/services/schemas/companionChat.js';

useTestConfig();

describe('selectLifeTraits', () => {
  it('keeps known keys with confidence >= 0.7 and a non-zero value, at most 2, no repeats', () => {
    const r = selectLifeTraits([
      { trait: 'hands_on', value: 1, confidence: 0.9 },
      { trait: 'hands_on', value: 2, confidence: 0.9 },
      { trait: 'made_up', value: 1, confidence: 0.9 },
      { trait: 'patience', value: -1, confidence: 0.5 },
      { trait: 'patience', value: 0, confidence: 0.9 },
      { trait: 'speech', value: -2, confidence: 0.8 },
      { trait: 'people', value: 1, confidence: 0.95 },
    ]);
    expect(r.map((t) => t.trait)).toEqual(['hands_on', 'speech']);
  });
});

describe('companion schema life_traits', () => {
  it('parses life traits and drops a malformed list instead of failing the reply', () => {
    const base = { reply: 'hi', detected_topic_keys: [], safety: { level: 'none', category: 'none' } };
    expect(
      companionZod.parse({ ...base, life_traits: [{ trait: 'hands_on', value: 1, confidence: 0.9 }] }).life_traits,
    ).toEqual([{ trait: 'hands_on', value: 1, confidence: 0.9 }]);
    expect(companionZod.parse({ ...base, life_traits: [{ trait: 'x', value: 7, confidence: 1 }] }).life_traits).toEqual(
      [],
    );
    expect(companionZod.parse(base).life_traits).toEqual([]);
  });
});

describe('cleanJob (admin AI draft)', () => {
  it('keeps known traits (max 6, weight 1-3), fields and styles; snake-cases the key', () => {
    const j = cleanJob({
      key: 'Bus Conductor',
      label_en: 'Bus conductor',
      label_si: 'බස් කොන්දොස්තර',
      label_ta: '',
      traits: [
        { trait: 'patience', weight: 5 },
        { trait: 'nonsense', weight: 2 },
        { trait: 'gentle_speech', weight: 0 },
      ],
      fields: ['labour', 'space'],
      work_styles: ['people', 'travel', 'flying'],
      unsuitable: false,
    });
    expect(j).toEqual({
      key: 'bus_conductor',
      labels: { en: 'Bus conductor', si: 'බස් කොන්දොස්තර' },
      traits: { patience: 3, gentle_speech: 1 },
      fields: ['labour'],
      work_styles: ['people', 'travel'],
    });
  });

  it('refuses something that is not a job, or has no usable traits', () => {
    const base = { key: 'x_y', label_en: 'X', label_si: '', label_ta: '', fields: [], work_styles: [] };
    expect(cleanJob({ ...base, traits: [{ trait: 'patience', weight: 2 }], unsuitable: true })).toBe(null);
    expect(cleanJob({ ...base, traits: [{ trait: 'nope', weight: 2 }], unsuitable: false })).toBe(null);
  });
});
