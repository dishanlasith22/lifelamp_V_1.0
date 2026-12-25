import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { useTestConfig } from './helpers/testConfig.js';
import { fakeDb, hasOp, opArg } from './helpers/fakeDb.js';

const user = {
  id: '11111111-1111-4111-8111-111111111111',
  role: 'user',
  status: 'active',
  pi_username: 'me_user',
};
const OTHER = '22222222-2222-4222-8222-222222222222';
let fake;
let tables;
let rpcs;
vi.mock('../src/db.js', () => ({ db: () => fake.client }));
vi.mock('../src/services/userService.js', async (orig) => ({
  ...(await orig()),
  getUserById: vi.fn(async () => user),
}));
vi.mock('../src/services/auditService.js', () => ({ logAudit: vi.fn(async () => {}) }));
vi.mock('../src/services/storageService.js', () => ({
  removePhotos: vi.fn(async () => {}),
  signedUrls: vi.fn(async () => new Map()),
  uploadIntentPhoto: vi.fn(),
  removeAdMedia: vi.fn(async () => {}),
  adMediaUrls: vi.fn(async () => new Map()),
  uploadAdMedia: vi.fn(),
}));

useTestConfig();
const { createApp } = await import('../src/app.js');
const { signAppToken } = await import('../src/services/tokenService.js');
const { logAudit } = await import('../src/services/auditService.js');
const { removePhotos } = await import('../src/services/storageService.js');
const { setAccountStatusDeps } = await import('../src/services/accountStatusService.js');
const { buildSchema, RESOURCES } = await import('../src/services/admin/resources.js');
const app = await createApp();
const auth = () => `Bearer ${signAppToken(user)}`;
const as = (role) => {
  user.role = role;
  return auth();
};

beforeEach(() => {
  vi.clearAllMocks();
  user.role = 'user';
  setAccountStatusDeps({ lookup: async () => ({ status: 'active', deleted: false }) });
  tables = {};
  rpcs = {};
  fake = fakeDb({
    tables: new Proxy(
      {},
      { get: (_t, name) => (ops) => tables[name]?.(ops) ?? { data: [], error: null, count: 0 } },
    ),
    rpc: new Proxy({}, { get: (_t, name) => (args) => rpcs[name]?.(args) ?? { data: {}, error: null } }),
  });
});

describe('admin console role checks (server-side)', () => {
  const routes = [
    ['get', '/api/admin/overview', 'admin'],
    ['get', '/api/admin/users', 'admin'],
    ['get', `/api/admin/ai-usage?userId=${OTHER}`, 'admin'],
    ['get', '/api/admin/payments', 'admin'],
    ['get', '/api/admin/audit', 'admin'],
    ['get', '/api/admin/settings', 'admin'],
    ['get', '/api/admin/reports', 'moderator'],
    ['get', '/api/admin/resources', 'moderator'],
    ['post', `/api/admin/users/${OTHER}/points`, 'super_admin'],
    ['patch', `/api/admin/users/${OTHER}/role`, 'super_admin'],
  ];
  it.each(routes)('%s %s needs %s', async (method, url, min) => {
    const below = { moderator: 'user', admin: 'moderator', super_admin: 'admin' }[min];
    const r = await request(app)[method](url).set('Authorization', as(below)).send({});
    expect(r.status).toBe(403);
  });

  it('a moderator can view prohibited rules but not edit them; model pricing edits need super_admin', async () => {
    tables.prohibited_rules = () => ({
      data: [{ id: 'r1', category: 'weapons', pattern: 'gun' }],
      error: null,
      count: 1,
    });
    const list = await request(app)
      .get('/api/admin/r/prohibited_rules')
      .set('Authorization', as('moderator'));
    expect(list.status).toBe(200);
    expect(list.body.meta.canEdit).toBe(false);
    const add = await request(app)
      .post('/api/admin/r/prohibited_rules')
      .set('Authorization', as('moderator'))
      .send({ category: 'weapons', pattern: 'x', action: 'reject' });
    expect(add.status).toBe(403);
    expect(
      (await request(app).get('/api/admin/r/taxonomy').set('Authorization', as('moderator'))).status,
    ).toBe(403);
    const price = await request(app)
      .post('/api/admin/r/model_pricing')
      .set('Authorization', as('admin'))
      .send({ model: 'm', input_usd_per_million: 1, output_usd_per_million: 2 });
    expect(price.status).toBe(403);
  });
});

describe('generic editors', () => {
  it('schemas are strict, require English labels and never let immutable keys change', () => {
    const create = buildSchema(RESOURCES.taxonomy, 'create');
    expect(
      create.safeParse({ topic_key: 'a_b', labels: { en: 'A' }, feed_type: 'hobby', discipline: 'skills' })
        .success,
    ).toBe(true);
    expect(
      create.safeParse({ topic_key: 'A B', labels: { en: 'A' }, feed_type: 'hobby', discipline: 'skills' })
        .success,
    ).toBe(false);
    expect(
      create.safeParse({ topic_key: 'a_b', labels: { si: 'අ' }, feed_type: 'hobby', discipline: 'skills' })
        .success,
    ).toBe(false);
    expect(
      create.safeParse({
        topic_key: 'a_b',
        labels: { en: 'A' },
        feed_type: 'hobby',
        discipline: 'skills',
        evil: 1,
      }).success,
    ).toBe(false);
    expect(buildSchema(RESOURCES.taxonomy, 'update').safeParse({ topic_key: 'other' }).success).toBe(false);
  });

  it('creates a row, clears nothing unexpected and audits it', async () => {
    tables.helplines = (ops) => ({ data: { id: 'h1', ...opArg(ops, 'insert') }, error: null });
    tables.helplines = (ops) => {
      const ins = ops.find((o) => o[0] === 'insert')?.[1];
      return { data: { id: 'h1', ...ins }, error: null };
    };
    const r = await request(app).post('/api/admin/r/helplines').set('Authorization', as('admin')).send({
      country: 'LK',
      category: 'general_crisis',
      name: 'CCCline',
      phone: '1333',
      verified_at: '2026-12-01',
    });
    expect(r.status).toBe(201);
    expect(r.body._id).toBe('h1');
    expect(logAudit).toHaveBeenCalledWith(user.id, 'helplines.create', 'helplines', 'h1', expect.any(Object));
    const bad = await request(app)
      .post('/api/admin/r/helplines')
      .set('Authorization', as('admin'))
      .send({ country: 'LK', category: 'general_crisis', name: 'X', url: 'http://insecure.example' });
    expect(bad.status).toBe(400);
  });

  it('adds a sub category from a typed name: creates the topic (copying the category), then links it', async () => {
    const CAT = '11111111-1111-4111-8111-111111111111';
    const inserted = {};
    tables.taxonomy_topics = (ops) => {
      const ins = ops.find((o) => o[0] === 'insert')?.[1];
      if (ins) {
        inserted.topic = ins;
        return { data: null, error: null };
      }
      return { data: inserted.topic ?? null, error: null }; // no topic with this key until it is inserted
    };
    tables.category_topics = (ops) => {
      const ins = ops.find((o) => o[0] === 'insert')?.[1];
      if (ins) {
        inserted.link = ins;
        return { data: ins, error: null };
      }
      return {
        data: [
          { taxonomy_topics: { feed_type: 'world', discipline: 'health' } },
          { taxonomy_topics: { feed_type: 'world', discipline: 'health' } },
          { taxonomy_topics: { feed_type: 'tech', discipline: 'tech' } },
        ],
        error: null,
      };
    };
    tables.categories = () => ({ data: { id: 'c-01', code: '01' }, error: null });
    tables.subcategories = (ops) => {
      const ins = ops.find((o) => o[0] === 'insert')?.[1];
      if (ins) {
        inserted.sub = ins;
        return { data: null, error: null };
      }
      return {
        data: [
          { code: '1.1', sort_order: 1, topic_key: 'big_bang' },
          { code: '1.25', sort_order: 25, topic_key: 'black_holes' },
        ],
        error: null,
      };
    };
    const r = await request(app)
      .post('/api/admin/r/category_topics')
      .set('Authorization', as('admin'))
      .send({ category_id: CAT, new_topic: { label_en: 'Sleep & Rest Basics', label_si: 'නින්ද' } });
    expect(r.status).toBe(201);
    expect(inserted.topic).toMatchObject({
      topic_key: 'sleep_rest_basics',
      labels: { en: 'Sleep & Rest Basics', si: 'නින්ද' },
      feed_type: 'world',
      discipline: 'health',
      sensitive: true,
      chat_taggable: false,
    });
    expect(inserted.link).toMatchObject({ category_id: CAT, topic_key: 'sleep_rest_basics' });
    // The title catalog gets the sub category too (next code), so the Content studio shows it.
    expect(inserted.sub).toMatchObject({
      category_id: 'c-01',
      code: '1.26',
      name_en: 'Sleep & Rest Basics',
      name_si: 'නින්ද',
      sort_order: 26,
      topic_key: 'sleep_rest_basics',
      sensitive: true,
    });
    expect(logAudit).toHaveBeenCalledWith(
      user.id,
      'taxonomy.create',
      'taxonomy',
      'sleep_rest_basics',
      expect.any(Object),
    );

    const both = await request(app)
      .post('/api/admin/r/category_topics')
      .set('Authorization', as('admin'))
      .send({ category_id: CAT, topic_key: 'x_y', new_topic: { label_en: 'Other' } });
    expect(both.status).toBe(400);
    const empty = await request(app)
      .post('/api/admin/r/category_topics')
      .set('Authorization', as('admin'))
      .send({ category_id: CAT, new_topic: { label_en: 'සිංහල' } });
    expect(empty.status).toBe(400);
    const otherTable = await request(app)
      .post('/api/admin/r/audience_rules')
      .set('Authorization', as('admin'))
      .send({ category_id: CAT, mode: 'available', new_topic: { label_en: 'Sneaky' } });
    expect(otherTable.status).toBe(400);
  });

  it('a sub category outside the title catalog gets no catalog row', async () => {
    tables.categories = () => ({ data: null, error: null });
    let subInsert = false;
    tables.subcategories = (ops) => {
      if (hasOp(ops, 'insert')) subInsert = true;
      return { data: [], error: null };
    };
    tables.category_topics = (ops) => ({ data: ops.find((o) => o[0] === 'insert')?.[1] ?? [], error: null });
    const r = await request(app)
      .post('/api/admin/r/category_topics')
      .set('Authorization', as('admin'))
      .send({ category_id: '11111111-1111-4111-8111-111111111111', topic_key: 'chess' });
    expect(r.status).toBe(201);
    expect(subInsert).toBe(false);
  });

  it('studio: adds titles to a sub category at the end, skipping ones already there', async () => {
    const SUB = '22222222-2222-4222-8222-222222222222';
    let rows = null;
    tables.subcategories = () => ({ data: { id: SUB, code: '1.26', category_id: 'c-01' }, error: null });
    tables.article_titles = (ops) => {
      const ins = ops.find((o) => o[0] === 'insert')?.[1];
      if (ins) {
        rows = ins;
        return { data: ins.map((_, i) => ({ id: `t${i}` })), error: null };
      }
      return { data: [{ title: 'What Is Sleep?', sort_order: 1 }], error: null };
    };
    let synced = false;
    rpcs.sync_topic_lesson_titles = () => {
      synced = true;
      return { data: {}, error: null };
    };
    const r = await request(app)
      .post(`/api/admin/studio/v2/subcategories/${SUB}/titles`)
      .set('Authorization', as('admin'))
      .send({ titles: ['what is sleep?', 'Why  We Dream', 'Why We Dream'], format: 'facts-list' });
    expect(r.status).toBe(201);
    expect(r.body).toEqual({ added: 1, skipped: 2, titleIds: ['t0'] });
    expect(rows).toEqual([
      {
        subcategory_id: SUB,
        title: 'Why We Dream',
        sort_order: 2,
        key: '1.26-002',
        format: 'facts-list',
        status: 'pending',
      },
    ]);
    expect(synced).toBe(true);
    expect(
      (
        await request(app)
          .post(`/api/admin/studio/v2/subcategories/${SUB}/titles`)
          .set('Authorization', as('moderator'))
          .send({ titles: ['A title'] })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post(`/api/admin/studio/v2/subcategories/${SUB}/titles`)
          .set('Authorization', as('admin'))
          .send({ titles: [] })
      ).status,
    ).toBe(400);
  });

  it('refuses invalid regex rules and deactivating English', async () => {
    const r = await request(app)
      .post('/api/admin/r/prohibited_rules')
      .set('Authorization', as('admin'))
      .send({ category: 'weapons', pattern: 're:([unclosed', action: 'reject' });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('INVALID_PATTERN');
    const en = await request(app).delete('/api/admin/r/languages/en').set('Authorization', as('admin'));
    expect(en.status).toBe(405); // languages cannot be removed at all; deactivation goes through PATCH
    tables.languages = () => ({ data: { code: 'en', active: true }, error: null });
    const off = await request(app)
      .patch('/api/admin/r/languages/en')
      .set('Authorization', as('admin'))
      .send({ active: false });
    expect(off.status).toBe(400);
    expect(off.body.error.code).toBe('ENGLISH_REQUIRED');
  });

  it('updates record before/after of changed fields only (AI role prompt history)', async () => {
    const before = { key: 'teacher', prompt_addon: 'old', sort_order: 3 };
    tables.ai_roles = (ops) =>
      hasOp(ops, 'update')
        ? { data: { ...before, ...ops.find((o) => o[0] === 'update')[1] }, error: null }
        : { data: before, error: null };
    const r = await request(app)
      .patch('/api/admin/r/ai_roles/teacher')
      .set('Authorization', as('admin'))
      .send({ prompt_addon: 'new', sort_order: 3 });
    expect(r.status).toBe(200);
    expect(logAudit).toHaveBeenCalledWith(user.id, 'ai_roles.update', 'ai_roles', 'teacher', {
      before: { prompt_addon: 'old' },
      after: { prompt_addon: 'new' },
    });
  });

  it('maps database constraint errors to clear 4xx codes', async () => {
    tables.age_groups = () => ({
      data: null,
      error: { code: '23P01', message: 'conflicting key value violates exclusion constraint' },
    });
    const r = await request(app)
      .post('/api/admin/r/age_groups')
      .set('Authorization', as('admin'))
      .send({ key: '20-24', min_age: 20, max_age: 24, labels: { en: '20–24' }, sort_order: 9 });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('OVERLAP');
    const low = await request(app)
      .post('/api/admin/r/age_groups')
      .set('Authorization', as('admin'))
      .send({ key: '16-17', min_age: 16, max_age: 17, labels: { en: 'x' }, sort_order: 1 });
    expect(low.status).toBe(400); // 18+ only, before the database is even asked
  });
});

describe('settings', () => {
  it('validates per key; pricing and the kill switch need super_admin; changes are audited', async () => {
    tables.app_settings = () => ({ data: { value: 5 }, error: null });
    const ok = await request(app)
      .put('/api/admin/settings/daily_feed_limit')
      .set('Authorization', as('admin'))
      .send({ value: 7 });
    expect(ok.status).toBe(200);
    expect(logAudit).toHaveBeenCalledWith(user.id, 'settings.update', 'setting', 'daily_feed_limit', {
      before: 5,
      after: 7,
    });
    expect(
      (
        await request(app)
          .put('/api/admin/settings/daily_feed_limit')
          .set('Authorization', as('admin'))
          .send({ value: 0 })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .put('/api/admin/settings/ai_kill_switch')
          .set('Authorization', as('admin'))
          .send({ value: true })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .put('/api/admin/settings/tokens_usd_per_million')
          .set('Authorization', as('admin'))
          .send({ value: 50 })
      ).status,
    ).toBe(403);
    const dup = await request(app)
      .put('/api/admin/settings/topup_packages')
      .set('Authorization', as('super_admin'))
      .send({
        value: [
          { id: 'a', pi_amount: 1, bonus_points: 0 },
          { id: 'a', pi_amount: 2, bonus_points: 0 },
        ],
      });
    expect(dup.status).toBe(400);
    expect(
      (
        await request(app)
          .put('/api/admin/settings/unknown_key')
          .set('Authorization', as('super_admin'))
          .send({ value: 1 })
      ).status,
    ).toBe(404);
  });
});

describe('content studio settings', () => {
  it('article word range: admin can set it; at least 20 words apart, 80-800', async () => {
    tables.app_settings = () => ({ data: { value: { min: 400, max: 600 } }, error: null });
    const put = (value) =>
      request(app)
        .put('/api/admin/settings/article_word_range')
        .set('Authorization', as('admin'))
        .send({ value });
    expect((await put({ min: 300, max: 500 })).status).toBe(200);
    expect((await put({ min: 500, max: 510 })).status).toBe(400);
    expect((await put({ min: 50, max: 500 })).status).toBe(400);
    expect((await put({ min: 400, max: 600, extra: 1 })).status).toBe(400);
  });
});

describe('safety settings', () => {
  it('article report percent: 0-100, decimals allowed', async () => {
    tables.app_settings = () => ({ data: { value: 5 }, error: null });
    const put = (value) =>
      request(app)
        .put('/api/admin/settings/article_report_percent')
        .set('Authorization', as('admin'))
        .send({ value });
    expect((await put(2.5)).status).toBe(200);
    expect((await put(0)).status).toBe(200);
    expect((await put(101)).status).toBe(400);
    expect((await put(-1)).status).toBe(400);
  });
});

describe('user actions', () => {
  it('cannot act on yourself or on staff at your level; suspend needs days', async () => {
    tables.users = () => ({ data: { id: OTHER, role: 'admin', status: 'active' }, error: null });
    const self = await request(app)
      .patch(`/api/admin/users/${user.id}/status`)
      .set('Authorization', as('admin'))
      .send({ status: 'banned' });
    expect(self.status).toBe(400);
    const peer = await request(app)
      .patch(`/api/admin/users/${OTHER}/status`)
      .set('Authorization', as('admin'))
      .send({ status: 'banned' });
    expect(peer.status).toBe(403);
    tables.users = (ops) =>
      hasOp(ops, 'update')
        ? { data: null, error: null }
        : { data: { id: OTHER, role: 'user', status: 'age_review' }, error: null };
    const noDays = await request(app)
      .patch(`/api/admin/users/${OTHER}/status`)
      .set('Authorization', as('admin'))
      .send({ status: 'suspended' });
    expect(noDays.status).toBe(400);
    const restore = await request(app)
      .patch(`/api/admin/users/${OTHER}/status`)
      .set('Authorization', as('admin'))
      .send({ status: 'active' });
    expect(restore.status).toBe(200);
    expect(logAudit).toHaveBeenCalledWith(
      user.id,
      'user.restore',
      'user',
      OTHER,
      expect.objectContaining({ from: 'age_review' }),
    );
  });

  it('points adjustment below zero gives a clear error', async () => {
    rpcs.admin_adjust_points = () => ({ data: null, error: { message: 'INSUFFICIENT_POINTS' } });
    const r = await request(app)
      .post(`/api/admin/users/${OTHER}/points`)
      .set('Authorization', as('super_admin'))
      .send({ delta: -500, note: 'correction' });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('BALANCE_BELOW_ZERO');
  });
});

describe('own account: delete, export, banned', () => {
  it('delete needs the username typed; photos are removed from storage', async () => {
    rpcs.delete_user_account = () => ({ data: { photos: ['u/1.jpg'] }, error: null });
    const wrong = await request(app)
      .delete('/api/me')
      .set('Authorization', auth())
      .send({ confirm: 'someone' });
    expect(wrong.status).toBe(400);
    const ok = await request(app).delete('/api/me').set('Authorization', auth()).send({ confirm: 'ME_USER' });
    expect(ok.status).toBe(200);
    expect(removePhotos).toHaveBeenCalledWith(['u/1.jpg']);
  });

  it('export is a no-store JSON attachment', async () => {
    rpcs.export_user_data = () => ({ data: { profile: { pi_username: 'me_user' } }, error: null });
    const r = await request(app).get('/api/me/export').set('Authorization', auth());
    expect(r.status).toBe(200);
    expect(r.headers['content-disposition']).toContain('attachment');
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.body.profile.pi_username).toBe('me_user');
  });

  it('banned accounts are refused and deleted accounts signed out, even with a valid token', async () => {
    setAccountStatusDeps({ lookup: async () => ({ status: 'banned', deleted: false }) });
    const banned = await request(app).get('/api/me').set('Authorization', auth());
    expect(banned.status).toBe(403);
    expect(banned.body.error.code).toBe('ACCOUNT_BANNED');
    setAccountStatusDeps({ lookup: async () => ({ status: 'active', deleted: true }) });
    expect((await request(app).get('/api/me').set('Authorization', auth())).status).toBe(401);
  });
});
