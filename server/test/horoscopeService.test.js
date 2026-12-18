import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useTestConfig } from './helpers/testConfig.js';
import { fakeDb } from './helpers/fakeDb.js';

useTestConfig();

let fake;
let settings;
let user;
vi.mock('../src/db.js', () => ({ db: () => fake.client }));
vi.mock('../src/services/settingsService.js', () => ({
  getSetting: vi.fn(async (k, d) => settings[k] ?? d),
}));
vi.mock('../src/services/userService.js', () => ({
  getUserById: vi.fn(async () => user),
  updateUser: vi.fn(async () => {}),
}));
vi.mock('../src/services/safetyService.js', () => ({ recordSafetyEvent: vi.fn(async () => {}) }));

const svc = await import('../src/services/horoscopeService.js');
const { updateUser } = await import('../src/services/userService.js');
const { recordSafetyEvent } = await import('../src/services/safetyService.js');
const { TRAIT_KEYS } = await import('../src/services/astro/traits.js');

let saved;
let traitRows;
let traitSync;
let termsVersion;
beforeEach(() => {
  vi.clearAllMocks();
  settings = { horoscope_enabled: true, horoscope_max_edits: 3 };
  user = { id: 'u1', role: 'user', status: 'active' };
  saved = null;
  traitRows = [];
  traitSync = [];
  termsVersion = svc.TERMS_VERSION;
  fake = fakeDb({
    tables: {
      places: () => ({ data: { lat: '6.93194', lon: '79.84778', timezone: 'Asia/Colombo' } }),
      horoscope_charts: (ops) => {
        const upd = ops.find((o) => o[0] === 'update');
        if (upd) termsVersion = upd[1].terms_version;
        return { data: saved ? { chart: saved, terms_version: termsVersion } : null };
      },
      horoscope_traits: () => ({ data: traitRows }),
      taxonomy_topics: (ops) => ({
        data: ops.some((o) => o[0] === 'eq' && o[1] === 'active')
          ? ['public_speaking', 'anger_management', 'self_confidence', 'stress_management'].map((k) => ({
              topic_key: k,
            }))
          : [{ topic_key: 'public_speaking', labels: { en: 'Public speaking' } }],
      }),
      user_growth_keys: () => ({ data: traitSync.at(-1)?.p_topics?.map((k) => ({ topic_key: k })) ?? [] }),
      users: () => ({ data: { horoscope_saves: saved ? 1 : 0 } }),
    },
    rpc: {
      save_horoscope_chart: (args) => {
        saved = args.p_chart;
        return { data: { saves: 1, edits_left: 3 } };
      },
      save_horoscope_traits: (args) => {
        traitSync.push(args);
        traitRows = args.p_traits.map((t) => ({
          trait: t.key,
          rating: t.rating,
          score: t.score,
          reasons: t.reasons,
          rules_version: args.p_version,
        }));
        return { data: 0 };
      },
      search_places: () => ({
        data: [{ id: 1, name: 'Colombo', admin1: 'Western', country: 'LK', population: 1 }],
      }),
    },
  });
});

const body = (over = {}) => ({
  acceptTerms: true,
  termsVersion: svc.TERMS_VERSION,
  date: { year: 1995, month: 6, day: 10 },
  timeAccuracy: 'exact',
  time: { hour: 14, minute: 30 },
  placeId: 1248991,
  ...over,
});
const code = (p) => p.then(() => null).catch((e) => e.code);

describe('access', () => {
  it('is hidden from users while the admin switch is off, open to admins', async () => {
    settings.horoscope_enabled = false;
    expect(await code(svc.getMyChart('u1'))).toBe('FEATURE_OFF');
    expect(await code(svc.saveMyChart('u1', body()))).toBe('FEATURE_OFF');
    user.role = 'admin';
    expect((await svc.getMyChart('u1')).enabled).toBe(false);
  });
});

describe('saveMyChart', () => {
  it('saves the computed chart only, never the birth details', async () => {
    const res = await svc.saveMyChart('u1', body());
    const text = JSON.stringify(saved);
    expect(text).not.toMatch(/1995|14:30|Colombo|6\.93|79\.84/);
    expect(saved.lagna.rashi).toBeTypeOf('number');
    expect(res.chart.current.maha.lord).toBeTypeOf('string');
    expect(res.termsAccepted).toBe(true);
  });

  it('needs the terms ticked and the current terms version', async () => {
    expect(await code(svc.saveMyChart('u1', body({ acceptTerms: false })))).toBe('TERMS_REQUIRED');
    expect(await code(svc.saveMyChart('u1', body({ termsVersion: 'old' })))).toBe('TERMS_CHANGED');
    expect(saved).toBeNull();
  });

  it('refuses impossible or future dates without echoing them', async () => {
    const e = await svc.saveMyChart('u1', body({ date: { year: 1995, month: 2, day: 30 } })).catch((x) => x);
    expect(e.code).toBe('INVALID_BIRTH_DETAILS');
    expect(JSON.stringify({ m: e.message, x: e.extra })).not.toMatch(/1995|30/);
    expect(await code(svc.saveMyChart('u1', body({ date: { year: 2099, month: 1, day: 1 } })))).toBe(
      'INVALID_BIRTH_DETAILS',
    );
    expect(await code(svc.saveMyChart('u1', body({ time: null })))).toBe('INVALID_BIRTH_DETAILS');
  });

  it('a birth date under 18 sends the account to review and saves nothing', async () => {
    const y = new Date().getUTCFullYear() - 10;
    expect(await code(svc.saveMyChart('u1', body({ date: { year: y, month: 1, day: 1 } })))).toBe(
      'ADULTS_ONLY',
    );
    expect(updateUser).toHaveBeenCalledWith('u1', { status: 'age_review' });
    expect(recordSafetyEvent).toHaveBeenCalledWith('u1', 'concern', 'possible_minor', 'horoscope');
    expect(saved).toBeNull();
  });

  it('unknown time: no lagna', async () => {
    await svc.saveMyChart('u1', body({ timeAccuracy: 'unknown', time: null }));
    expect(saved.lagna).toBeNull();
  });
});

describe('searchPlaces', () => {
  it('needs 2+ letters and strips LIKE wildcards', async () => {
    expect((await svc.searchPlaces('u1', { q: 'c' })).places).toEqual([]);
    const spy = vi.spyOn(fake.client, 'rpc');
    await svc.searchPlaces('u1', { q: 'co%l_o', country: 'LK' });
    expect(spy).toHaveBeenCalledWith('search_places', { p_q: 'co l o', p_country: 'LK', p_limit: 10 });
  });
});

describe('traits (stage 3)', () => {
  it('saving a chart saves its traits and feeds the weak ones', async () => {
    const r = await svc.saveMyChart('u1', body());
    expect(traitSync).toHaveLength(1);
    const args = traitSync[0];
    expect(args.p_feed).toBe(true);
    expect(args.p_traits).toHaveLength(TRAIT_KEYS.length);
    expect(JSON.stringify(args)).not.toMatch(/1995|14:30/);
    // Only active topics of weak traits, at most 4.
    const weak = new Set(args.p_traits.filter((t) => t.rating <= 2).map((t) => t.key));
    expect(args.p_topics.length).toBeLessThanOrEqual(4);
    for (const k of args.p_topics)
      expect(['public_speaking', 'anger_management', 'self_confidence', 'stress_management']).toContain(k);
    if (!weak.size) expect(args.p_topics).toEqual([]);
    expect(r.traits.list).toHaveLength(TRAIT_KEYS.length);
    expect(r.traits.basis).toBe('lagna');
  });

  it('reads saved traits without working them out again', async () => {
    await svc.saveMyChart('u1', body());
    const n = traitSync.length;
    const r = await svc.getMyChart('u1');
    expect(traitSync).toHaveLength(n);
    expect(r.traits.list.map((t) => t.key)[0]).toBe('patience');
    expect(r.traits.list[0]).toMatchObject({ group: 'character', tendency: false });
    expect(r.traits.nature.from).toBe('lagna');
  });

  it('old terms: traits are shown but nothing is fed until the new terms are accepted', async () => {
    await svc.saveMyChart('u1', body());
    traitRows = [];
    termsVersion = 'old';
    const r = await svc.getMyChart('u1');
    expect(r.termsAccepted).toBe(false);
    expect(traitSync.at(-1).p_feed).toBe(false);
    expect(await code(svc.acceptTerms('u1', { acceptTerms: true, termsVersion: 'old' }))).toBe(
      'TERMS_CHANGED',
    );
    const after = await svc.acceptTerms('u1', { acceptTerms: true, termsVersion: svc.TERMS_VERSION });
    expect(after.termsAccepted).toBe(true);
    expect(traitSync.at(-1).p_feed).toBe(true);
  });

  it('accepting terms needs a chart', async () => {
    expect(await code(svc.acceptTerms('u1', { acceptTerms: true, termsVersion: svc.TERMS_VERSION }))).toBe(
      'NO_CHART',
    );
  });
});
