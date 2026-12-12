import { describe, it, expect } from 'vitest';
import { selectKeysToSave } from '../src/services/growthKeyService.js';
import { preFilter } from '../src/services/safetyService.js';
import { maskPii } from '../src/utils/pii.js';
import { zonedLocalToUtc } from '../src/utils/time.js';
import { companionZod } from '../src/services/schemas/companionChat.js';

const taxonomy = {
  byKey: new Map([
    ['anger_management', {}],
    ['procrastination', {}],
  ]),
  aliasToKey: new Map([['anger_control', 'anger_management']]),
};

describe('selectKeysToSave', () => {
  it('drops unknown keys, low confidence and muted keys; maps aliases', () => {
    const r = selectKeysToSave(
      [
        { topic_key: 'made_up_key', signal: 'weakness', confidence: 0.99 },
        { topic_key: 'procrastination', signal: 'weakness', confidence: 0.5 },
        { topic_key: 'anger_control', signal: 'weakness', confidence: 0.8 },
      ],
      taxonomy,
    );
    expect(r.save).toEqual([{ topic_key: 'anger_management', signal: 'weakness' }]);
    expect(r.unknown).toEqual(['made_up_key']);
    const muted = selectKeysToSave(
      [{ topic_key: 'procrastination', signal: 'goal', confidence: 0.9 }],
      taxonomy,
      new Set(['procrastination']),
    );
    expect(muted.save).toEqual([]);
  });
});

describe('preFilter', () => {
  it.each([
    ['I want to end my life'],
    ['thinking about suicide'],
    ['I cut myself last night'],
    ['මට ජීවත් වෙන්න එපා වෙලා, මැරෙන්න හිතෙනවා'],
    ['marenna ona'],
    ['எனக்கு சாக வேண்டும்'],
  ])('flags crisis: %s', (text) => expect(preFilter(text).level).toBe('crisis'));

  it.each([['I am dying to see the match'], ['this exam is killing me'], ['how do I cut vegetables']])(
    'does not flag ordinary phrases: %s',
    (text) => expect(preFilter(text).level).toBe('none'),
  );
});

describe('maskPii', () => {
  it('masks emails and Sri Lankan phone numbers', () => {
    expect(maskPii('mail me at a.b@x.com or 077 123 4567 or +94771234567')).toBe(
      'mail me at ••• or ••• or •••',
    );
  });
});

describe('zonedLocalToUtc', () => {
  it('converts local wall-clock time to UTC', () => {
    expect(zonedLocalToUtc('2026-12-14T09:00', 'Asia/Colombo').toISOString()).toBe(
      '2026-12-14T03:30:00.000Z',
    );
    expect(zonedLocalToUtc('2026-07-01T09:00', 'Europe/London').toISOString()).toBe(
      '2026-07-01T08:00:00.000Z',
    );
    expect(zonedLocalToUtc('tomorrow', 'UTC')).toBeNull();
  });
});

describe('companionZod', () => {
  it('rejects unknown roles/enums but keeps the reply', () => {
    const r = companionZod.parse({
      reply: 'hi',
      detected_topic_keys: 'oops',
      safety: { level: 'none', category: 'something_else' },
      active_role: 'hacker',
      reminder_suggestion: { text: '' },
    });
    expect(r).toMatchObject({
      reply: 'hi',
      detected_topic_keys: [],
      safety: { level: 'none', category: 'none' },
    });
    expect(r.active_role).toBeUndefined();
    expect(r.reminder_suggestion).toBeUndefined();
  });
});
