import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { useTestConfig } from './helpers/testConfig.js';

// --- Mock the data layer: no real DB or Pi calls in tests (Section 17) ---
const user = {
  id: '11111111-1111-4111-8111-111111111111',
  pi_uid: 'pi-uid-from-pi',
  pi_username: 'pioneer_from_pi',
  role: 'user',
  status: 'active',
  preferred_language: 'en',
  timezone: 'UTC',
};
vi.mock('../src/services/userService.js', async (orig) => ({
  ...(await orig()),
  upsertPiUser: vi.fn(async (identity) => ({
    user: { ...user, pi_uid: identity.uid, pi_username: identity.username },
    isNew: true,
  })),
  getUserById: vi.fn(async () => user),
  updateUser: vi.fn(async (_id, patch) => ({ ...user, ...patch })),
}));
vi.mock('../src/services/lookupService.js', () => ({
  getActiveAgeGroupIds: vi.fn(async () => new Set()),
  getOnboardingOptions: vi.fn(async () => ({ ageGroups: [], lifeSituations: [], fields: [] })),
  getLanguages: vi.fn(async () => [{ code: 'en' }, { code: 'si' }]),
  getCountries: vi.fn(async () => [{ code: 'LK', names: { en: 'Sri Lanka' } }]),
  getRegions: vi.fn(async () => []),
  getAgeGroups: vi.fn(async () => [{ id: '22222222-2222-4222-8222-222222222222' }]),
  getLifeSituations: vi.fn(async () => [
    { key: 'studying', asks_study_field: true, asks_work_field: false },
    { key: 'working', asks_study_field: false, asks_work_field: true },
    { key: 'studying_and_working', asks_study_field: true, asks_work_field: true },
    { key: 'homemaker', asks_study_field: false, asks_work_field: false },
  ]),
  getFields: vi.fn(async () => []),
  getRoles: vi.fn(async () => []),
}));
vi.mock('../src/services/walletService.js', () => ({
  getWalletSummary: vi.fn(async () => ({ balance: 0 })),
}));
vi.mock('../src/services/horoscopeService.js', () => ({
  horoscopeAccess: vi.fn(async () => ({ enabled: false, allowed: false })),
}));
vi.mock('../src/services/publicFeedService.js', () => ({
  getPublicFeed: vi.fn(async (lang) => ({
    articles: [{ id: 'a1', title: 'Two-minute rule', language: lang }],
    locked: false,
    unlock: { pi: 0.9, freePerDay: 20, message: {} },
  })),
}));
vi.mock('../src/services/categoryService.js', async () => {
  const { AppError } = await import('../src/utils/errors.js');
  return {
    ensureAlwaysFreeCategories: vi.fn(async () => {}),
    getCatalog: vi.fn(async () => ({ categories: [], usage: {} })),
    getMyCategories: vi.fn(async () => ({ categories: [], usage: {} })),
    addCategory: vi.fn(async () => {
      throw new AppError(402, 'CATEGORY_LIMIT_REACHED', 'limit', { weeklyCost: 20 });
    }),
    removeCategory: vi.fn(async () => ({})),
  };
});

const { upsertPiUser } = await import('../src/services/userService.js');
const { signAppToken } = await import('../src/services/tokenService.js');

async function makeApp(overrides) {
  useTestConfig(overrides);
  const { createApp } = await import('../src/app.js');
  return createApp();
}

const piResponse = (status, body) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

beforeEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('health & public', () => {
  it('GET /api/health works without auth', async () => {
    const res = await request(await makeApp()).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
  });

  it('GET /api/public/feed works without auth', async () => {
    const res = await request(await makeApp()).get('/api/public/feed?lang=si');
    expect(res.status).toBe(200);
    expect(res.body.articles[0].language).toBe('si');
  });

  it('protected routes need a JWT', async () => {
    const res = await request(await makeApp()).get('/api/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('rejects a forged JWT', async () => {
    const res = await request(await makeApp())
      .get('/api/me')
      .set('Authorization', 'Bearer abc.def.ghi');
    expect(res.status).toBe(401);
  });

  it('GET /me renews a sign-in that is a day old, not a new or an expired one', async () => {
    const app = await makeApp({ JWT_TTL_MINUTES: '43200' });
    const { verifyAppToken } = await import('../src/services/tokenService.js');
    const tokenFromDaysAgo = (days) => {
      vi.useFakeTimers({ toFake: ['Date'], now: Date.now() - days * 86_400_000 });
      try {
        return signAppToken(user);
      } finally {
        vi.useRealTimers();
      }
    };
    const me = (t) => request(app).get('/api/me').set('Authorization', `Bearer ${t}`);
    const fresh = await me(tokenFromDaysAgo(0));
    expect(fresh.status).toBe(200);
    expect(fresh.body.token).toBeUndefined();
    const old = await me(tokenFromDaysAgo(29));
    expect(old.status).toBe(200);
    expect(verifyAppToken(old.body.token).sub).toBe(user.id);
    expect(verifyAppToken(old.body.token).exp).toBeGreaterThan(Date.now() / 1000 + 29 * 86_400);
    expect((await me(tokenFromDaysAgo(31))).status).toBe(401);
  });
});

describe('POST /api/auth/pi', () => {
  it('rejects an invalid Pi token', async () => {
    vi.stubGlobal('fetch', piResponse(401, { error: 'invalid' }));
    const res = await request(await makeApp())
      .post('/api/auth/pi')
      .send({ accessToken: 'bad-token-123' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('PI_TOKEN_INVALID');
    expect(upsertPiUser).not.toHaveBeenCalled();
  });

  it('checks a just-issued token again when Pi refuses it the first time', async () => {
    let n = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) =>
        String(url).includes('/v2/me') && ++n === 1
          ? new Response(JSON.stringify({ error: 'invalid' }), { status: 401 })
          : new Response(JSON.stringify({ uid: 'pi-uid-1', username: 'pioneer_1' }), { status: 200 }),
      ),
    );
    const res = await request(await makeApp())
      .post('/api/auth/pi')
      .send({ accessToken: 'fresh-token-123' });
    expect(n).toBe(2);
    expect(res.status).not.toBe(401);
    expect(upsertPiUser).toHaveBeenCalledWith({ uid: 'pi-uid-1', username: 'pioneer_1' });
  });

  it('uses the identity from Pi /v2/me, never the client body', async () => {
    const fetchMock = piResponse(200, { uid: 'pi-uid-from-pi', username: 'pioneer_from_pi' });
    vi.stubGlobal('fetch', fetchMock);
    const res = await request(await makeApp())
      .post('/api/auth/pi')
      .send({ accessToken: 'good-token-123', uid: 'attacker', username: 'admin' });
    // zod .object() strips unknown keys; identity must come from Pi.
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://pi.test/v2/me',
      expect.objectContaining({ headers: { Authorization: 'Bearer good-token-123' } }),
    );
    expect(upsertPiUser).toHaveBeenCalledWith({ uid: 'pi-uid-from-pi', username: 'pioneer_from_pi' });
    expect(res.body.token).toBeTruthy();
    expect(res.body.user.piUsername).toBe('pioneer_from_pi');
    expect(res.body.user).not.toHaveProperty('pi_uid');
    expect(res.body.onboardingRequired).toBe(true);
  });

  it('returns 502 when Pi is unreachable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network');
      }),
    );
    const res = await request(await makeApp())
      .post('/api/auth/pi')
      .send({ accessToken: 'good-token-123' });
    expect(res.status).toBe(502);
  });

  it('validates the body', async () => {
    const res = await request(await makeApp())
      .post('/api/auth/pi')
      .send({});
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('dev login', () => {
  it('does not exist outside development + sandbox', async () => {
    const res = await request(await makeApp({ NODE_ENV: 'test' }))
      .post('/api/auth/dev')
      .send({});
    expect([401, 404]).toContain(res.status);
    expect(upsertPiUser).not.toHaveBeenCalled();
  });

  it('works in development + sandbox', async () => {
    const res = await request(await makeApp({ NODE_ENV: 'development', PI_SANDBOX: 'true' }))
      .post('/api/auth/dev')
      .send({ username: 'tester' });
    expect(res.status).toBe(200);
    expect(res.body.token).toBeTruthy();
    expect(upsertPiUser).toHaveBeenCalledWith({ uid: 'dev-tester', username: 'tester' });
  });
});

describe('profile & categories', () => {
  const auth = () => `Bearer ${signAppToken(user)}`;

  it('PUT /api/me/profile refuses without the 18+ confirmation', async () => {
    const res = await request(await makeApp())
      .put('/api/me/profile')
      .set('Authorization', auth())
      .send({
        adultConfirmed: false,
        termsAccepted: true,
        ageGroupId: '22222222-2222-4222-8222-222222222222',
        lifeSituation: 'working',
        gender: 'female',
        country: 'LK',
        language: 'en',
      });
    expect(res.status).toBe(400);
  });

  it('PUT /api/me/profile rejects unknown (PII) fields', async () => {
    const res = await request(await makeApp())
      .put('/api/me/profile')
      .set('Authorization', auth())
      .send({
        adultConfirmed: true,
        termsAccepted: true,
        ageGroupId: '22222222-2222-4222-8222-222222222222',
        lifeSituation: 'working',
        gender: 'female',
        country: 'LK',
        language: 'en',
        phone: '0771234567',
      });
    expect(res.status).toBe(400);
  });

  it('PUT /api/me/profile saves a valid profile', async () => {
    const res = await request(await makeApp())
      .put('/api/me/profile')
      .set('Authorization', auth())
      .send({
        adultConfirmed: true,
        termsAccepted: true,
        ageGroupId: '22222222-2222-4222-8222-222222222222',
        lifeSituation: 'working',
        gender: 'female',
        country: 'LK',
        language: 'si',
        timezone: 'Asia/Colombo',
      });
    expect(res.status).toBe(200);
    expect(res.body.user.preferredLanguage).toBe('si');
  });

  it('PUT /api/me/profile saves several life situations with one main one', async () => {
    const app = await makeApp();
    const save = (body) =>
      request(app)
        .put('/api/me/profile')
        .set('Authorization', auth())
        .send({
          adultConfirmed: true,
          termsAccepted: true,
          ageGroupId: '22222222-2222-4222-8222-222222222222',
          gender: 'female',
          country: 'LK',
          language: 'en',
          ...body,
        });
    const saved = async (body) => {
      const { user: u } = (await save(body)).body;
      return [u.lifeSituation, u.lifeSituations];
    };
    expect(await saved({ lifeSituations: ['homemaker', 'working', 'studying'] })).toEqual([
      'studying_and_working',
      ['studying', 'working', 'homemaker'],
    ]);
    expect(await saved({ lifeSituations: ['homemaker', 'working'] })).toEqual([
      'working',
      ['working', 'homemaker'],
    ]);
    // The app from before 0042 sends one.
    expect(await saved({ lifeSituation: 'studying_and_working' })).toEqual([
      'studying_and_working',
      ['studying', 'working'],
    ]);
    expect((await save({ lifeSituations: [] })).status).toBe(400);
    expect((await save({})).status).toBe(400);
    expect((await save({ lifeSituations: ['working', 'astronaut'] })).status).toBe(400);
  });

  it('POST /api/me/categories maps the limit to 402 with the weekly cost', async () => {
    const res = await request(await makeApp())
      .post('/api/me/categories')
      .set('Authorization', auth())
      .send({ categoryId: '33333333-3333-4333-8333-333333333333' });
    expect(res.status).toBe(402);
    expect(res.body.error).toMatchObject({ code: 'CATEGORY_LIMIT_REACHED', weeklyCost: 20 });
  });

  it('adding every category in a row is not rate limited and does not use up the general limit', async () => {
    const app = await makeApp();
    const { signAppToken: sign } = await import('../src/services/tokenService.js');
    const token = `Bearer ${sign({ id: '99999999-9999-4999-8999-999999999999', role: 'user' })}`;
    const statuses = [];
    for (let i = 0; i < 100; i++) {
      const res = await request(app)
        .post('/api/me/categories')
        .set('Authorization', token)
        .send({ categoryId: '33333333-3333-4333-8333-333333333333' });
      statuses.push(res.status);
    }
    expect(statuses).not.toContain(429);
    const other = await request(app).get('/api/me').set('Authorization', token);
    expect(other.status).not.toBe(429);
  });
});
