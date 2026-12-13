import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { useTestConfig } from './helpers/testConfig.js';
import { fakeDb, hasOp } from './helpers/fakeDb.js';

const user = {
  id: '11111111-1111-4111-8111-111111111111',
  role: 'reviewer',
  status: 'active',
  pi_username: 'rev',
};
const A = '33333333-3333-4333-8333-333333333333';
let fake;
let tables;
let rpcs;
vi.mock('../src/db.js', () => ({ db: () => fake.client }));
vi.mock('../src/services/userService.js', async (orig) => ({
  ...(await orig()),
  getUserById: vi.fn(async () => user),
}));
vi.mock('../src/services/auditService.js', () => ({ logAudit: vi.fn(async () => {}) }));
vi.mock('../src/services/geminiService.js', async (orig) => ({
  ...(await orig()),
  generateJson: vi.fn(async () => ({
    ok: true,
    model: 'm',
    data: {
      reply: 'Here are ideas',
      suggestions: [
        {
          key: 'Vehicle Care!',
          label_en: 'Vehicle care',
          topics: [
            { topic_key: 'tyre safety', label_en: 'Tyre safety', feed_type: 'weird', discipline: 'safety' },
            { topic_key: 'budgeting', label_en: 'Budgeting', feed_type: 'hobby', discipline: 'finance' },
          ],
        },
      ],
    },
  })),
}));

useTestConfig();
const { createApp } = await import('../src/app.js');
const { signAppToken } = await import('../src/services/tokenService.js');
const app = await createApp();
const as = (role) => {
  user.role = role;
  return `Bearer ${signAppToken(user)}`;
};

beforeEach(() => {
  vi.clearAllMocks();
  rpcs = { reviewer_topic_keys: () => ({ data: ['budgeting'], error: null }) };
  tables = {};
  fake = fakeDb({
    tables: new Proxy(
      {},
      { get: (_t, n) => (ops) => tables[n]?.(ops) ?? { data: [], error: null, count: 0 } },
    ),
    rpc: new Proxy({}, { get: (_t, n) => (a) => rpcs[n]?.(a) ?? { data: null, error: null } }),
  });
});

describe('article reviewers', () => {
  it('see only articles of their categories', async () => {
    const r = await request(app).get('/api/admin/articles?status=draft').set('Authorization', as('reviewer'));
    expect(r.status).toBe(200);
    const call = fake.calls.find((c) => c.table === 'articles_library');
    expect(call.ops).toContainEqual(['in', 'topic_key', ['budgeting']]);
  });

  it('cannot open or approve an article outside their categories (404)', async () => {
    tables.articles_library = () => ({ data: { topic_key: 'tax_rules' }, error: null });
    expect(
      (await request(app).get(`/api/admin/articles/${A}`).set('Authorization', as('reviewer'))).status,
    ).toBe(404);
    const ap = await request(app)
      .post(`/api/admin/articles/${A}/approve`)
      .set('Authorization', as('reviewer'));
    expect(ap.status).toBe(404);
    expect(fake.calls.some((c) => c.table === 'articles_library' && hasOp(c.ops, 'update'))).toBe(false);
  });

  it('approving a master also approves its draft translations', async () => {
    tables.articles_library = (ops) =>
      hasOp(ops, 'update')
        ? { data: { id: A, translated_from_id: null }, error: null }
        : { data: { topic_key: 'budgeting' }, error: null };
    rpcs.cascade_article_review = () => ({ data: 2, error: null });
    const r = await request(app)
      .post(`/api/admin/articles/${A}/approve`)
      .set('Authorization', as('reviewer'));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'approved', translations: 2 });
  });

  it('have no other admin access', async () => {
    for (const url of [
      '/api/admin/overview',
      '/api/admin/reports',
      '/api/admin/studio/jobs',
      '/api/admin/reviewers',
      '/api/admin/resources',
    ]) {
      expect((await request(app).get(url).set('Authorization', as('reviewer'))).status, url).toBe(403);
    }
  });

  it('granting needs at least one category; staff accounts are refused', async () => {
    const none = await request(app)
      .put('/api/admin/reviewers')
      .set('Authorization', as('admin'))
      .send({ username: 'kamal', categoryIds: [] });
    expect(none.status).toBe(400);
    tables.users = () => ({
      data: { id: '22222222-2222-4222-8222-222222222222', role: 'moderator', status: 'active' },
      error: null,
    });
    const staff = await request(app)
      .put('/api/admin/reviewers')
      .set('Authorization', as('admin'))
      .send({ username: '@kamal', categoryIds: ['44444444-4444-4444-8444-444444444444'] });
    expect(staff.status).toBe(409);
    expect(staff.body.error.code).toBe('ALREADY_STAFF');
  });
});

describe('content studio', () => {
  it('needs admin', async () => {
    for (const url of [
      '/api/admin/studio/plan',
      '/api/admin/studio/batch/preview',
      '/api/admin/studio/batch',
    ]) {
      expect((await request(app).post(url).set('Authorization', as('moderator')).send({})).status, url).toBe(
        403,
      );
    }
  });

  it('batch preview rejects a malformed batch with 400', async () => {
    const res = await request(app)
      .post('/api/admin/studio/batch/preview')
      .set('Authorization', as('admin'))
      .send({ spec: { requests: [] } });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_BATCH');
  });

  it('assistant suggestions get clean keys, known enums, sensitive flags and "exists" marks', async () => {
    tables.life_categories = () => ({
      data: [{ key: 'financial_literacy', labels: { en: 'Money' } }],
      error: null,
    });
    tables.taxonomy_topics = () => ({ data: [{ topic_key: 'budgeting' }], error: null });
    const r = await request(app)
      .post('/api/admin/studio/chat')
      .set('Authorization', as('admin'))
      .send({ messages: [{ role: 'admin', text: 'Ideas for vehicle owners?' }] });
    expect(r.status).toBe(200);
    const [cat] = r.body.suggestions;
    expect(cat).toMatchObject({ key: 'vehicle_care', exists: false });
    expect(cat.topics[0]).toMatchObject({
      topic_key: 'tyre_safety',
      feed_type: 'hobby',
      discipline: 'safety',
      sensitive: true,
      exists: false,
    });
    expect(cat.topics[1]).toMatchObject({ topic_key: 'budgeting', exists: true });
  });

  it('import validates keys and labels', async () => {
    const bad = await request(app)
      .post('/api/admin/studio/import')
      .set('Authorization', as('admin'))
      .send({ categories: [{ key: 'Bad Key', labels: { en: 'x' }, topics: [] }] });
    expect(bad.status).toBe(400);
  });
});
