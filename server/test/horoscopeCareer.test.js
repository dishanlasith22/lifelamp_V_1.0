import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useTestConfig } from './helpers/testConfig.js';
import { fakeDb } from './helpers/fakeDb.js';
import { computeChart } from '../src/services/astro/chart.js';
import { CAREER_RULES_VERSION } from '../src/services/astro/careerConfig.js';

useTestConfig();

let fake;
let user;
let chart;
let cached;
let upserts;
vi.mock('../src/db.js', () => ({ db: () => fake.client }));
vi.mock('../src/services/settingsService.js', () => ({
  getSetting: vi.fn(async (k, d) => (k === 'horoscope_enabled' ? true : d)),
}));
vi.mock('../src/services/userService.js', () => ({
  getUserById: vi.fn(async () => user),
  updateUser: vi.fn(async () => {}),
}));

const { getMyCareer } = await import('../src/services/horoscopeCareerService.js');
const NOW = Date.parse('2026-12-18T00:00:00Z');
const savedChart = computeChart({
  date: { year: 1990, month: 10, day: 3 },
  time: { hour: 6, minute: 0 },
  timeAccuracy: 'exact',
  place: { lat: 6.93, lon: 79.85, timezone: 'Asia/Colombo' },
});

beforeEach(() => {
  user = { id: 'u1', role: 'user', status: 'active' };
  chart = savedChart;
  cached = null;
  upserts = [];
  fake = fakeDb({
    tables: {
      horoscope_charts: () => ({ data: chart ? { chart } : null }),
      horoscope_career: (ops) => {
        const up = ops.find((o) => o[0] === 'upsert');
        if (up) {
          upserts.push(up[1]);
          return { data: null };
        }
        return { data: cached };
      },
    },
  });
});

describe('getMyCareer', () => {
  it('no saved chart → null (nothing is worked out)', async () => {
    chart = null;
    expect(await getMyCareer('u1', NOW)).toEqual({ career: null });
    expect(upserts).toEqual([]);
  });

  it('reads the saved chart, caches the result with its kinds of work, and hides the debug from users', async () => {
    const r = await getMyCareer('u1', NOW);
    expect(r.career.methods).toHaveLength(10);
    expect(r.debug).toBeUndefined();
    expect(r.career.debug).toBeUndefined();
    for (const m of r.career.methods) expect(m.debug).toBeUndefined();
    expect(upserts).toHaveLength(1);
    expect(upserts[0]).toMatchObject({ user_id: 'u1', rules_version: CAREER_RULES_VERSION });
    expect(upserts[0].top_fields).toContain('it');
    expect(JSON.stringify(upserts[0])).not.toMatch(/1990-10-03|06:00/);
  });

  it('staff see the debug details for their own chart', async () => {
    user = { id: 'u1', role: 'admin', status: 'active' };
    const r = await getMyCareer('u1', NOW);
    expect(r.debug.input.grahas.mercury.rashi).toBe(5);
    expect(r.career.methods[0].debug.parts[0].code).toBe('base');
  });

  it('uses a fresh cached result; works it out again when old or the rules changed', async () => {
    const first = (await getMyCareer('u1', NOW)).career;
    cached = {
      rules_version: CAREER_RULES_VERSION,
      result: { ...upserts[0].result },
      computed_at: new Date(NOW).toISOString(),
    };
    await getMyCareer('u1', NOW + 86400_000);
    expect(upserts).toHaveLength(1);
    cached.computed_at = new Date(NOW - 8 * 86400_000).toISOString();
    await getMyCareer('u1', NOW);
    expect(upserts).toHaveLength(2);
    cached = { ...cached, computed_at: new Date(NOW).toISOString(), rules_version: CAREER_RULES_VERSION - 1 };
    await getMyCareer('u1', NOW);
    expect(upserts).toHaveLength(3);
    expect(first.summary.topFields).toHaveLength(3);
  });
});
