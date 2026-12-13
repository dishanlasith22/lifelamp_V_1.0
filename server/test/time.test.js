import { describe, it, expect } from 'vitest';
import { weekStartLocal } from '../src/utils/time.js';

describe('weekStartLocal', () => {
  it('returns the Monday of the week in the user timezone', () => {
    // Sunday 2026-12-13 20:00 UTC is already Monday 2026-12-14 in Colombo (+05:30).
    const at = new Date('2026-12-13T20:00:00Z');
    expect(weekStartLocal('UTC', at)).toBe('2026-12-07');
    expect(weekStartLocal('Asia/Colombo', at)).toBe('2026-12-14');
    expect(weekStartLocal('UTC', new Date('2026-12-14T00:00:00Z'))).toBe('2026-12-14');
  });
});
