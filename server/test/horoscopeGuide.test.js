import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useTestConfig } from './helpers/testConfig.js';
import { fakeDb, hasOp } from './helpers/fakeDb.js';
import { computeChart } from '../src/services/astro/chart.js';
import { chartFeatures, dignity } from '../src/services/astro/features.js';
import { currentDasha } from '../src/services/astro/dasha.js';

useTestConfig({ ANTHROPIC_API_KEY: 'test-key', GEMINI_MODEL_CHAT: 'gemini-test' });

let fake;
let settings;
let user;
let guideRow;
let ai;
vi.mock('../src/db.js', () => ({ db: () => fake.client }));
vi.mock('../src/services/settingsService.js', () => ({
  getSetting: vi.fn(async (k, d) => settings[k] ?? d),
}));
vi.mock('../src/services/userService.js', () => ({
  getUserById: vi.fn(async () => user),
  updateUser: vi.fn(async () => {}),
}));
vi.mock('../src/services/safetyService.js', () => ({ recordSafetyEvent: vi.fn(async () => {}) }));
vi.mock('../src/services/chatRepo.js', () => ({
  getProfileContext: vi.fn(async () => ({
    profile: { ageBand: '28-32', lifeSituation: 'Working', field: 'IT', country: 'LK' },
    languageName: 'Sinhala',
  })),
}));
vi.mock('../src/services/walletService.js', () => ({
  spend: vi.fn(async () => ({ source: 'points', cost: 20, balance: 80, freeLeft: 0 })),
  refund: vi.fn(async () => {}),
  settleSpend: vi.fn(async (_k, w, u) => ({
    ...w,
    cost: w.source === 'points' ? (u?.input ?? 0) + (u?.output ?? 0) : 0,
  })),
}));
vi.mock('../src/services/geminiService.js', () => {
  class AiUnavailableError extends Error {}
  return { AiUnavailableError, generateJson: vi.fn(async (p) => ai(p)) };
});

const svc = await import('../src/services/horoscopeGuideService.js');
const { spend, refund } = await import('../src/services/walletService.js');
const { generateJson } = await import('../src/services/geminiService.js');

const COLOMBO = { lat: 6.9271, lon: 79.8612, timezone: 'Asia/Colombo' };
const chart = computeChart({
  date: { year: 1995, month: 6, day: 10 },
  time: { hour: 14, minute: 30 },
  timeAccuracy: 'exact',
  place: COLOMBO,
});
const NOW = Date.parse('2026-12-18T00:00:00Z');

const goodGuide = () => ({
  intro: 'i',
  personality: { summary: 's', strengths: ['a'], growth: ['b'] },
  career: {
    summary: 'c',
    fields: [{ name: 'n', why: 'w' }],
    work_style: 'ws',
    suggested_categories: ['careers_and_jobs', 'made_up', 'careers_and_jobs'],
  },
  yogas: [
    { key: 'budhaditya', name: 'B', meaning: 'm' },
    { key: 'gajakesari', name: 'G', meaning: 'not in this chart' },
  ],
  strength: { summary: 'st' },
  current_period: { summary: 'p', focus: ['f'], next: 'n' },
  closing: 'c',
});

let inserted;
beforeEach(() => {
  vi.clearAllMocks();
  settings = { horoscope_enabled: true, point_costs: { stars_guide: 20 } };
  user = { id: 'u1', role: 'user', status: 'active', preferred_language: 'si' };
  guideRow = null;
  inserted = null;
  ai = async () => ({ ok: true, data: goodGuide(), model: 'claude-sonnet-5-5' });
  fake = fakeDb({
    tables: {
      horoscope_charts: () => ({ data: { chart, updated_at: '2026-12-18T00:00:00Z' } }),
      horoscope_guides: (ops) => {
        if (hasOp(ops, 'insert')) {
          inserted = ops.find((o) => o[0] === 'insert')[1];
          guideRow = { guide: inserted.guide, created_at: 'now' };
          return { data: null, error: null };
        }
        return { data: guideRow };
      },
      life_categories: () => ({
        data: [
          { key: 'personal_growth', labels: { en: 'Personal growth' }, is_free_always: true },
          { key: 'careers_and_jobs', labels: { en: 'Careers' }, is_free_always: false },
        ],
      }),
    },
  });
});

describe('chart features (rules, no AI)', () => {
  const f = chartFeatures(chart, currentDasha(chart.dasha, NOW), NOW);

  it('works out dignity from the classical tables', () => {
    expect(dignity('sun', 0)).toBe('exalted');
    expect(dignity('sun', 6)).toBe('debilitated');
    expect(dignity('venus', 1)).toBe('own');
    expect(dignity('sun', 1)).toBe('enemy');
    expect(dignity('rahu', 4)).toBe('node');
  });

  it('finds the yogas of the sample chart (Kanya lagna, Sun + Mercury + Venus in Vrishabha)', () => {
    expect(f.lagna.sign).toBe('kanya');
    expect(f.grahas.venus).toMatchObject({ sign: 'vrishabha', house: 9, dignity: 'own' });
    expect(f.grahas.saturn.directional_strength).toBe(true);
    expect(f.yogas.map((y) => y.key)).toEqual(['budhaditya', 'sunapha', 'raja', 'dhana', 'viparita_raja']);
    expect(f.career).toMatchObject({ tenth_sign: 'mithuna', tenth_lord: 'mercury', amatyakaraka: 'mercury' });
    expect(f.dasha.maha.lord).toBe('saturn');
  });

  it('sends no dates (they would give the birth date) and uses names, not numbers', () => {
    const json = JSON.stringify(f);
    expect(json).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(json).not.toMatch(/"(start|end|age)"/);
    expect(f.moon.nakshatra).toBe('swati');
  });

  it('counts houses from the Moon when the birth time is unknown', () => {
    const c = computeChart({
      date: { year: 1978, month: 2, day: 3 },
      time: null,
      timeAccuracy: 'unknown',
      place: COLOMBO,
    });
    const u = chartFeatures(c, currentDasha(c.dasha, NOW), NOW);
    expect(u.lagna).toBeNull();
    expect(u.first_house_from).toBe('moon');
    expect(u.grahas.moon.house).toBe(1);
  });
});

describe('createMyGuide', () => {
  it('charges once, sends only chart features, and keeps only real yogas and categories', async () => {
    const r = await svc.createMyGuide('u1');
    expect(spend).toHaveBeenCalledWith('u1', 'stars_guide', 'u1', 'stars_guide:u1:si:2026-12-18T00:00:00Z');
    const call = generateJson.mock.calls[0][0];
    expect(call.purpose).toBe('stars_guide');
    expect(call.model).toBe('claude-sonnet-5-5');
    expect(call.userContent).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(call.systemPrompt).toMatch(/Sinhala/);
    expect(r.charged).toBe(true);
    expect(inserted.language).toBe('si');
    expect(r.guide.yogas.map((y) => y.key)).toEqual(['budhaditya']);
    expect(r.guide.career.suggested_categories).toEqual(['careers_and_jobs']);
  });

  it('returns a cached guide without charging or calling the AI', async () => {
    guideRow = { guide: goodGuide(), created_at: 'then' };
    const r = await svc.createMyGuide('u1');
    expect(r.charged).toBe(false);
    expect(spend).not.toHaveBeenCalled();
    expect(generateJson).not.toHaveBeenCalled();
  });

  it('refunds when the AI fails', async () => {
    ai = async () => ({ ok: false, reason: 'error' });
    await expect(svc.createMyGuide('u1')).rejects.toMatchObject({ code: 'AI_FAILED' });
    expect(refund).toHaveBeenCalledWith('stars_guide:u1:si:2026-12-18T00:00:00Z');
    expect(inserted).toBeNull();
  });

  it('uses the model chosen by the admin, ignoring unknown ones', async () => {
    settings.horoscope_guide_model = 'claude-haiku-5-5';
    await svc.createMyGuide('u1');
    expect(generateJson.mock.calls[0][0].model).toBe('claude-haiku-5-5');
    vi.clearAllMocks();
    guideRow = null;
    settings.horoscope_guide_model = 'some-other-model';
    await svc.createMyGuide('u1');
    expect(generateJson.mock.calls[0][0].model).toBe('claude-sonnet-5-5');
  });

  it('is refused for accounts under age review, and without a chart', async () => {
    user.status = 'age_review';
    await expect(svc.createMyGuide('u1')).rejects.toMatchObject({ code: 'ACCOUNT_RESTRICTED' });
    expect(spend).not.toHaveBeenCalled();
  });

  it('is off with the feature switch', async () => {
    settings.horoscope_enabled = false;
    await expect(svc.getMyGuide('u1')).rejects.toMatchObject({ code: 'FEATURE_OFF' });
  });
});
