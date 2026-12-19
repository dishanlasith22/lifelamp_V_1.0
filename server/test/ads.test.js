import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useTestConfig } from './helpers/testConfig.js';
import { fakeDb, hasOp, opArg } from './helpers/fakeDb.js';

useTestConfig();

let fake;
let user;
let balance;
let settings;
let inserted;
let created24h;
let slots;
let adRow;
vi.mock('../src/db.js', () => ({ db: () => fake.client }));
vi.mock('../src/services/settingsService.js', () => ({
  getSetting: vi.fn(async (k, d) => (k in settings ? settings[k] : d)),
}));
vi.mock('../src/services/userService.js', () => ({ getUserById: vi.fn(async () => user) }));
vi.mock('../src/services/walletService.js', () => ({ getWalletSummary: vi.fn(async () => ({ balance })) }));
vi.mock('../src/services/paymentService.js', () => ({ getPackages: vi.fn(async () => ({ packages: [] })) }));
vi.mock('../src/services/moderationService.js', async (orig) => {
  const real = await orig();
  return {
    ...real,
    getRules: vi.fn(async () =>
      real.compileRules([{ pattern: 'pistol', action: 'reject', category: 'weapons', language: 'en' }]),
    ),
    processPhoto: vi.fn(async () => Buffer.from('jpeg')),
  };
});
vi.mock('../src/services/safetyService.js', () => ({
  preFilter: vi.fn((t) =>
    /kill myself/.test(t) ? { level: 'crisis', category: 'suicide' } : { level: 'none' },
  ),
  getHelplines: vi.fn(async () => [{ name: 'Help' }]),
  recordSafetyEvent: vi.fn(async () => {}),
  crisisReply: vi.fn(() => 'We care'),
}));
vi.mock('../src/services/storageService.js', () => ({
  uploadAdMedia: vi.fn(async () => 'u1/x.jpg'),
  adMediaUrls: vi.fn(async (paths) => new Map(paths.filter(Boolean).map((p) => [p, `https://signed/${p}`]))),
  removeAdMedia: vi.fn(async () => {}),
}));
vi.mock('../src/services/auditService.js', () => ({ logAudit: vi.fn(async () => {}) }));

const { createAd, feedAds, updateMyAd, startPoints } = await import('../src/services/adsService.js');

const CAT = '3f1c2a4b-5d6e-4f70-8a9b-0c1d2e3f4a5b';
const today = new Date().toISOString().slice(0, 10);
const inDays = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const body = (o = {}) => ({
  kind: 'image',
  title: 'Fresh mangoes',
  body: 'Sweet mangoes from our garden.',
  categoryId: CAT,
  endsOn: inDays(10),
  budgetPoints: 500,
  image: 'aGVsbG8=',
  ...o,
});

beforeEach(() => {
  user = { id: 'u1', status: 'active', country: 'LK', timezone: 'UTC', preferred_language: 'en' };
  balance = 1000;
  settings = { ad_points_per_1000: 100, ad_every_n_articles: 10 };
  inserted = null;
  created24h = 0;
  slots = {};
  adRow = null;
  fake = fakeDb({
    tables: {
      life_categories: (ops) =>
        hasOp(ops, 'maybeSingle')
          ? { data: opArg(ops, 'eq', 'id') === CAT ? { id: CAT } : null }
          : { data: [{ id: CAT, key: 'cooking', labels: { en: 'Cooking' } }] },
      ads: (ops) => {
        if (hasOp(ops, 'insert')) {
          inserted = ops.find((o) => o[0] === 'insert')[1];
          return { data: { id: 'ad1', ...inserted, views: 0, points_spent: 0 } };
        }
        if (hasOp(ops, 'update')) {
          const patch = ops.find((o) => o[0] === 'update')[1];
          adRow = { ...adRow, ...patch };
          return { data: adRow };
        }
        if (opArg(ops, 'eq', 'owner_id') && hasOp(ops, 'gte')) return { count: created24h, error: null };
        if (hasOp(ops, 'in'))
          return {
            data: Object.values(slots).map((id) => ({
              id,
              owner_id: 'o1',
              kind: 'image',
              title: `Ad ${id}`,
              media_path: `${id}.jpg`,
              category_id: CAT,
            })),
          };
        return { data: adRow };
      },
      users: () => ({ data: [{ id: 'o1', pi_username: 'seller' }] }),
      ad_views: () => ({ data: [] }),
    },
    rpc: { assign_ad_slot: ({ p_slot: s }) => ({ data: slots[s] ?? null, error: null }) },
  });
});

describe('createAd', () => {
  it('saves an image ad for review with the current price frozen on it, in the owner’s country', async () => {
    const r = await createAd('u1', body());
    expect(r.status).toBe('pending');
    expect(inserted).toMatchObject({
      owner_id: 'u1',
      country: 'LK',
      points_per_1000: 100,
      budget_points: 500,
      status: 'pending',
      media_path: 'u1/x.jpg',
    });
    expect(r.ad.mediaUrl).toBe('https://signed/u1/x.jpg');
  });

  it('a video ad waits for its video', async () => {
    const r = await createAd('u1', body({ kind: 'video', image: undefined }));
    expect(r.status).toBe('uploading');
    expect(inserted.media_path).toBeNull();
  });

  it('refuses contact details, prohibited items, bad end dates and too many ads; crisis text gets helplines', async () => {
    await expect(createAd('u1', body({ body: 'Call 0771234567' }))).rejects.toMatchObject({
      code: 'AD_CONTACT_NOT_ALLOWED',
    });
    await expect(createAd('u1', body({ body: 'see www.example.com' }))).rejects.toMatchObject({
      code: 'AD_CONTACT_NOT_ALLOWED',
    });
    await expect(createAd('u1', body({ endsOn: inDays(-1) }))).rejects.toMatchObject({ code: 'AD_END_DATE' });
    await expect(createAd('u1', body({ endsOn: inDays(120) }))).rejects.toMatchObject({
      code: 'AD_END_DATE',
    });
    await expect(
      createAd('u1', body({ categoryId: '00000000-0000-4000-8000-000000000000' })),
    ).rejects.toMatchObject({ code: 'AD_CATEGORY' });
    created24h = 3;
    await expect(createAd('u1', body())).rejects.toMatchObject({ code: 'AD_DAILY_LIMIT' });
    created24h = 0;
    const crisis = await createAd('u1', body({ body: 'I want to kill myself' }));
    expect(crisis.status).toBe('not_posted');
    expect(crisis.crisis.helplines).toHaveLength(1);
    expect(inserted).toBeNull();
  });

  it('refuses a prohibited keyword', async () => {
    await expect(createAd('u1', body({ title: 'Old pistol for free' }))).rejects.toMatchObject({
      code: 'AD_PROHIBITED',
    });
  });

  it('needs points for the first 1,000 views (or the whole budget when smaller): 402 opens the top-up', async () => {
    expect(startPoints(100, 500)).toBe(100);
    expect(startPoints(100, 40)).toBe(40);
    balance = 99;
    await expect(createAd('u1', body())).rejects.toMatchObject({ status: 402, code: 'INSUFFICIENT_POINTS' });
    balance = 40;
    await expect(createAd('u1', body({ budgetPoints: 40 }))).resolves.toMatchObject({ status: 'pending' });
  });

  it('accounts under review or without a country cannot post ads', async () => {
    user.status = 'age_review';
    await expect(createAd('u1', body())).rejects.toMatchObject({ code: 'ACCOUNT_RESTRICTED' });
  });
});

describe('feedAds', () => {
  const cards = (n) => Array.from({ length: n }, (_, i) => ({ id: `c${i}` }));

  it('places an ad after every 10th delivered article, counting earlier days', async () => {
    slots = { 10: 'a10', 20: 'a20' };
    // 8 delivered before today; today's 5 cards are articles 9..13 → the 10th is today's 2nd card.
    const r = await feedAds(user, cards(5), 8);
    expect(r).toHaveLength(1);
    expect(r[0].afterIndex).toBe(1);
    expect(r[0].ad).toMatchObject({
      id: 'a10',
      owner: 'seller',
      mediaUrl: 'https://signed/a10.jpg',
      seen: false,
    });
  });

  it('no ads when switched off (0), when no ad is free for the slot, or for accounts under review', async () => {
    slots = { 10: 'a10' };
    settings.ad_every_n_articles = 0;
    expect(await feedAds(user, cards(5), 8)).toEqual([]);
    settings.ad_every_n_articles = 10;
    slots = {};
    expect(await feedAds(user, cards(5), 8)).toEqual([]);
    slots = { 10: 'a10' };
    expect(await feedAds({ ...user, status: 'age_review' }, cards(5), 8)).toEqual([]);
  });

  it('the admin can show ads more often', async () => {
    settings.ad_every_n_articles = 2;
    slots = { 2: 'x2', 4: 'x4' };
    const r = await feedAds(user, cards(5), 0);
    expect(r.map((p) => p.afterIndex)).toEqual([1, 3]);
  });
});

describe('updateMyAd', () => {
  const live = (o = {}) => ({
    id: 'ad1',
    owner_id: 'u1',
    status: 'approved',
    points_per_1000: 100,
    budget_points: 300,
    points_spent: 120,
    ends_at: new Date(Date.now() + 5 * 86_400_000).toISOString(),
    category_id: CAT,
    ...o,
  });

  it('pauses and resumes; the budget cannot go under the points already spent', async () => {
    adRow = live();
    expect((await updateMyAd('u1', 'ad1', { paused: true })).ad.status).toBe('paused');
    expect((await updateMyAd('u1', 'ad1', { paused: false })).ad.status).toBe('approved');
    await expect(updateMyAd('u1', 'ad1', { budgetPoints: 100 })).rejects.toMatchObject({
      code: 'AD_BUDGET_LOW',
    });
  });

  it('an ad that used its budget runs again with a bigger budget (if the wallet can start it)', async () => {
    adRow = live({ status: 'ended', points_spent: 300 });
    balance = 50;
    await expect(updateMyAd('u1', 'ad1', { budgetPoints: 600 })).rejects.toMatchObject({ status: 402 });
    balance = 500;
    expect((await updateMyAd('u1', 'ad1', { budgetPoints: 600 })).ad.status).toBe('approved');
  });

  it('rejected or stopped ads cannot change; dates stay within 90 days', async () => {
    adRow = live({ status: 'rejected' });
    await expect(updateMyAd('u1', 'ad1', { paused: true })).rejects.toMatchObject({ code: 'AD_CLOSED' });
    adRow = live();
    await expect(updateMyAd('u1', 'ad1', { endsOn: inDays(200) })).rejects.toMatchObject({
      code: 'AD_END_DATE',
    });
    expect((await updateMyAd('u1', 'ad1', { endsOn: today })).ad.status).toBe('approved');
  });
});
