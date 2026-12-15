import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useTestConfig } from './helpers/testConfig.js';
import { fakeDb, hasOp } from './helpers/fakeDb.js';

const B1 = '10000000-0000-4000-8000-000000000001';
const B2 = '10000000-0000-4000-8000-000000000002';
const C = '20000000-0000-4000-8000-000000000001';
let fake;
let tables;
let rpcs;
vi.mock('../src/db.js', () => ({ db: () => fake.client }));
vi.mock('../src/services/lookupService.js', () => ({
  getAgeGroups: async () => [
    { id: B1, key: '18-22', min_age: 18, max_age: 22 },
    { id: B2, key: '60+', min_age: 60, max_age: null },
  ],
  getLanguages: async () => [{ code: 'en' }, { code: 'si' }, { code: 'ta' }],
  clearLookupCache: () => {},
}));
vi.mock('../src/services/settingsService.js', () => ({
  getSetting: async (_k, d) => (_k === 'generation_pace_seconds' ? 0 : d),
}));
vi.mock('../src/services/aiUsageService.js', () => ({ estimateCost: async () => 0.001 }));
vi.mock('../src/services/auditService.js', () => ({ logAudit: vi.fn(async () => {}) }));
vi.mock('../src/services/growthKeyService.js', () => ({ clearTaxonomyCache: () => {} }));
vi.mock('../src/services/articleGeneratorService.js', () => ({
  generateArticle: vi.fn(async () => ({ status: 'created' })),
  translateArticle: vi.fn(async () => ({ status: 'created' })),
}));

useTestConfig();
const studio = await import('../src/services/admin/contentStudioService.js');
const { generateArticle, translateArticle } = await import('../src/services/articleGeneratorService.js');

const topicRows = [
  {
    category_id: C,
    sort_order: 1,
    taxonomy_topics: {
      topic_key: 'budgeting',
      labels: { en: 'Budgeting' },
      active: true,
      country_sensitive: false,
      min_age: 18,
    },
  },
  {
    category_id: C,
    sort_order: 2,
    taxonomy_topics: {
      topic_key: 'tax_rules',
      labels: { en: 'Tax' },
      active: true,
      country_sensitive: true,
      min_age: 18,
    },
  },
  {
    category_id: C,
    sort_order: 3,
    taxonomy_topics: {
      topic_key: 'pensions',
      labels: { en: 'Pensions' },
      active: true,
      country_sensitive: false,
      min_age: 50,
    },
  },
];
const existing = [
  {
    id: 'e1',
    topic_key: 'budgeting',
    age_group_id: B1,
    country: 'GLOBAL',
    language: 'en',
    lesson_index: 1,
    status: 'approved',
  },
  {
    id: 'e2',
    topic_key: 'budgeting',
    age_group_id: B1,
    country: 'GLOBAL',
    language: 'si',
    lesson_index: 1,
    status: 'approved',
  },
];
const params = {
  categoryIds: [C],
  ageGroupIds: [B1, B2],
  language: 'en',
  translateTo: ['si', 'ta'],
  lessonFrom: 1,
  lessonTo: 2,
};

beforeEach(() => {
  vi.clearAllMocks();
  studio.setStudioSleep(async () => {});
  rpcs = { generation_job_cost: () => ({ data: 0, error: null }) };
  tables = {
    category_topics: () => ({ data: topicRows, error: null }),
    articles_library: (ops) =>
      hasOp(ops, 'maybeSingle')
        ? { data: { id: 'master', status: 'draft' }, error: null }
        : { data: existing, error: null },
    generation_jobs: () => ({ data: { cancel_requested: false, budget_usd: null }, error: null }),
  };
  fake = fakeDb({
    tables: new Proxy({}, { get: (_t, n) => (ops) => tables[n]?.(ops) ?? { data: null, error: null } }),
    rpc: new Proxy({}, { get: (_t, n) => (a) => rpcs[n]?.(a) ?? { data: null, error: null } }),
  });
});

describe('content studio plan', () => {
  it('skips what exists, country-only topics for GLOBAL and topics above the band age; orders lessons', async () => {
    const p = await studio.planJob(params);
    expect(p.counts).toEqual({ generations: 5, translations: 11, existing: 2, countryOnlySkipped: 4, beyondPlanSkipped: 0 });
    expect(p.steps[0]).toMatchObject({
      type: 'translate',
      topicKey: 'budgeting',
      ageGroupId: B1,
      lesson: 1,
      language: 'ta',
    });
    expect(p.steps[1]).toMatchObject({ type: 'generate', topicKey: 'budgeting', ageGroupId: B1, lesson: 2 });
    expect(p.steps.some((s) => s.topicKey === 'pensions' && s.ageGroupId === B1)).toBe(false);
    expect(p.estimatedUsd).toBeCloseTo(0.016, 6);
  });

  it('generates country-dependent topics for the chosen country only', async () => {
    tables.countries = () => ({ data: { code: 'LK' }, error: null });
    const p = await studio.planJob({ ...params, country: 'LK', translateTo: [] });
    expect(p.steps.filter((s) => s.topicKey === 'tax_rules').every((s) => s.country === 'LK')).toBe(true);
    expect(p.steps.filter((s) => s.topicKey === 'budgeting').every((s) => s.country === 'GLOBAL')).toBe(true);
  });

  it('validates ranges', async () => {
    await expect(studio.planJob({ ...params, lessonFrom: 3, lessonTo: 1 })).rejects.toThrow();
    await expect(studio.planJob({ ...params, wordsMin: 300, wordsMax: 290 })).rejects.toThrow();
    await expect(studio.planJob({ ...params, evil: true })).rejects.toThrow();
  });
});

const jobUpdates = () =>
  fake.calls
    .filter((c) => c.table === 'generation_jobs' && hasOp(c.ops, 'update'))
    .map((c) => c.ops.find((o) => o[0] === 'update')[1]);
const job = {
  id: 'job1',
  params,
  done: 0,
  created_count: 0,
  translated_count: 0,
  skipped_count: 0,
  failed_count: 0,
};

describe('content studio runner', () => {
  it('runs every step as drafts with the word range, counts results and finishes', async () => {
    translateArticle.mockResolvedValueOnce({ status: 'failed' });
    await studio.runJob(job);
    expect(generateArticle).toHaveBeenCalledTimes(5);
    expect(generateArticle.mock.calls[0][1]).toEqual({
      jobId: 'job1',
      words: { min: 150, max: 300 },
      forceDraft: true,
    });
    expect(translateArticle).toHaveBeenCalledWith('master', 'ta', { jobId: 'job1', allowDraft: true });
    const last = jobUpdates().at(-1);
    expect(last).toMatchObject({
      status: 'done',
      done: 16,
      created_count: 5,
      translated_count: 10,
      failed_count: 1,
    });
  });

  it('stops when cancelled', async () => {
    let n = 0;
    tables.generation_jobs = (ops) =>
      hasOp(ops, 'update')
        ? { data: null, error: null }
        : { data: { cancel_requested: n++ >= 2, budget_usd: null }, error: null };
    await studio.runJob(job);
    expect(generateArticle.mock.calls.length + translateArticle.mock.calls.length).toBe(2);
    expect(jobUpdates().at(-1)).toMatchObject({ status: 'cancelled' });
  });

  it('stops at the spending cap before calling Gemini', async () => {
    rpcs.generation_job_cost = () => ({ data: 0.6, error: null });
    tables.generation_jobs = (ops) =>
      hasOp(ops, 'update')
        ? { data: null, error: null }
        : { data: { cancel_requested: false, budget_usd: 0.5 }, error: null };
    await studio.runJob(job);
    expect(generateArticle).not.toHaveBeenCalled();
    expect(jobUpdates().at(-1)).toMatchObject({ status: 'cancelled', error: 'BUDGET_REACHED' });
  });
});

describe('content studio JSON batch', () => {
  const batchTables = () => {
    tables.life_categories = () => ({ data: [{ id: C, key: 'money' }], error: null });
    tables.category_topics = (ops) =>
      ops.some((o) => o[0] === 'select' && o[1] === 'category_id, topic_key')
        ? {
            data: topicRows.map((r) => ({ category_id: C, topic_key: r.taxonomy_topics.topic_key })),
            error: null,
          }
        : { data: topicRows, error: null };
    let n = 0;
    tables.generation_jobs = (ops) =>
      hasOp(ops, 'insert')
        ? { data: { id: `job${++n}` }, error: null }
        : hasOp(ops, 'maybeSingle')
          ? { data: null, error: null }
          : { data: null, error: null };
  };

  it('resolves keys, applies defaults and does not count a step twice', async () => {
    batchTables();
    const b = await studio.resolveBatch({
      defaults: { translateTo: ['si', 'ta'], lessons: [1, 2] },
      requests: [
        { category: 'money', ageBands: ['18-22'], topics: ['budgeting'] },
        { category: 'money', ageBands: 'all' },
      ],
    });
    expect(b.totals.errors).toBe(0);
    expect(b.requests[0].plan.params).toMatchObject({ ageGroupIds: [B1], lessonFrom: 1, lessonTo: 2 });
    // Request 1: budgeting/18-22 = 1 generation + 3 translations (lesson 1 en+si exist).
    expect(b.requests[0].counts).toMatchObject({ generations: 1, translations: 3 });
    // Request 2 covers the same budgeting/18-22 steps again: they are not counted twice.
    expect(b.requests[1].counts).toMatchObject({ generations: 4, translations: 8 });
    expect(b.totals.steps).toBe(16);
  });

  it('reports unknown keys and outside topics per request; a single object or array is accepted', async () => {
    batchTables();
    const b = await studio.resolveBatch([
      { category: 'nope', ageBands: ['99-100'] },
      { category: 'money', topics: ['chess'] },
    ]);
    expect(b.requests[0].errors.join(' ')).toMatch(/Unknown category: nope/);
    expect(b.requests[0].errors.join(' ')).toMatch(/age band: 99-100/);
    expect(b.requests[1].errors.join(' ')).toMatch(/not in these categories: chess/);
    expect(b.totals.errors).toBe(3);
    const one = await studio.resolveBatch({ category: 'money', language: 'xx' });
    expect(one.requests[0].errors.join(' ')).toMatch(/language/i);
    await expect(studio.resolveBatch({ requests: [{ category: 'money', evil: 1 }] })).rejects.toMatchObject({
      code: 'BAD_BATCH',
    });
  });

  it('creates one job per request with work, in order, and refuses a batch with errors', async () => {
    batchTables();
    const actor = { id: 'admin1' };
    const r = await studio.createBatch(actor, {
      spec: [
        { category: 'money', ageBands: ['18-22'], lessons: 1 }, // everything exists → no job
        { category: 'money', ageBands: ['18-22'], lessons: 2, budgetUsd: 0.2 },
      ],
    });
    expect(r.jobs).toEqual(['job1']);
    const inserts = fake.calls
      .filter((c) => c.table === 'generation_jobs' && hasOp(c.ops, 'insert'))
      .map((c) => c.ops.find((o) => o[0] === 'insert')[1]);
    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toMatchObject({ budget_usd: 0.2, created_by: 'admin1' });
    expect(inserts[0].params).toMatchObject({ lessonFrom: 2, lessonTo: 2, ageGroupIds: [B1] });
    await expect(studio.createBatch(actor, { spec: { category: 'nope' } })).rejects.toMatchObject({
      code: 'BATCH_INVALID',
    });
  });
});
