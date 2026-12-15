import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useTestConfig } from './helpers/testConfig.js';
import { fakeDb } from './helpers/fakeDb.js';

// Catalog → Articles → Add article: hand-written (no Gemini call) or written by the AI now.
let fake;
let state;
vi.mock('../src/db.js', () => ({ db: () => fake.client }));
vi.mock('../src/services/auditService.js', () => ({ logAudit: vi.fn(async () => {}) }));
vi.mock('../src/services/geminiService.js', () => ({ generateJson: vi.fn() }));
vi.mock('../src/services/catalogArticleService.js', async (orig) => ({
  ...(await orig()),
  generateCatalogArticle: vi.fn(),
}));

useTestConfig();
const studio = await import('../src/services/admin/studioV2Service.js');
const { generateCatalogArticle } = await import('../src/services/catalogArticleService.js');
const { generateJson } = await import('../src/services/geminiService.js');

const CAT = '11111111-1111-4111-8111-111111111111';
const actor = { id: 'admin1', role: 'admin' };
const SUB = { id: '22222222-2222-4222-8222-222222222222', code: '1.26', sensitive: false, category_id: 'c01', topic_key: 'sleep' };
const manual = {
  summary: 'Why sleep matters for memory and mood.',
  body_md: 'Sleep helps the brain store what you learned during the day. '.repeat(3),
  theory_name: 'Memory consolidation during sleep',
  source_refs: [{ title: 'Why We Sleep', author_or_org: 'Matthew Walker', year: 2017, type: 'book' }],
  quiz: [],
  action_step: 'Go to bed 15 minutes earlier tonight.',
  dimension_tags: ['knowledge'],
  tags: ['Sleep', 'memory'],
};

beforeEach(() => {
  vi.clearAllMocks();
  state = { titles: [], article: null, sub: SUB, discipline: 'skills', synced: 0 };
  fake = fakeDb({
    tables: {
      subcategories: (ops) => {
        if (ops.some((o) => o[0] === 'eq' && o[1] === 'id')) return { data: { ...state.sub }, error: null };
        return { data: state.sub, error: null };
      },
      article_titles: (ops) => {
        const ins = ops.find((o) => o[0] === 'insert')?.[1];
        if (ins) {
          const rows = ins.map((r, i) => ({ ...r, id: `t${state.titles.length + i + 1}` }));
          state.titles.push(...rows);
          return { data: rows.map((r) => ({ id: r.id })), error: null };
        }
        const upd = ops.find((o) => o[0] === 'update')?.[1];
        if (upd) {
          Object.assign(state.titles[0], upd);
          return { data: null, error: null };
        }
        if (ops.some((o) => o[0] === 'ilike')) {
          const want = ops.find((o) => o[0] === 'ilike')[2].toLowerCase();
          return { data: state.titles.find((t) => t.title.toLowerCase() === want) ?? null, error: null };
        }
        if (ops.some((o) => o[0] === 'single')) return { data: state.titles[0], error: null };
        return { data: state.titles, error: null };
      },
      taxonomy_topics: () => ({
        data: { topic_key: 'sleep', discipline: state.discipline, sensitive: false },
        error: null,
      }),
      articles: (ops) => {
        const ins = ops.find((o) => o[0] === 'insert')?.[1];
        if (ins) {
          state.article = { id: 'a1', ...ins };
          return { data: { id: 'a1' }, error: null };
        }
        return { data: { id: 'a1', status: state.article?.status ?? 'published' }, error: null };
      },
    },
    rpc: {
      sync_topic_lesson_titles: () => {
        state.synced += 1;
        return { data: {}, error: null };
      },
    },
  });
});

const base = { categoryId: CAT, topicKey: 'sleep', title: 'Why Sleep Helps Memory' };

describe('catalog: add an article', () => {
  it('hand-written: adds the title, saves the article (published), no Gemini call', async () => {
    const r = await studio.createArticle(actor, { ...base, mode: 'manual', article: manual });
    expect(r).toEqual({ articleId: 'a1', status: 'published', titleId: 't1' });
    expect(state.titles[0]).toMatchObject({
      title: 'Why Sleep Helps Memory',
      key: '1.26-001',
      status: 'done',
      article_id: 'a1',
    });
    expect(state.synced).toBe(1); // lesson plan refreshed before the article (the feed mirror needs it)
    expect(state.article).toMatchObject({
      title_id: 't1',
      subcategory_id: SUB.id,
      title: 'Why Sleep Helps Memory',
      theory_name: 'Memory consolidation during sleep',
      discipline: 'skills',
      tags: ['sleep', 'memory'],
      status: 'published',
      model: 'manual',
      prompt_version: 'manual',
    });
    expect(generateJson).not.toHaveBeenCalled();
    expect(generateCatalogArticle).not.toHaveBeenCalled();
  });

  it('hand-written in a sensitive discipline waits for review', async () => {
    state.discipline = 'health';
    const r = await studio.createArticle(actor, { ...base, mode: 'manual', article: manual });
    expect(r.status).toBe('draft');
  });

  it('every card needs a quiz or an action step, and real sources', async () => {
    await expect(
      studio.createArticle(actor, { ...base, mode: 'manual', article: { ...manual, action_step: '' } }),
    ).rejects.toThrow(/quiz question or a small action step/);
    await expect(
      studio.createArticle(actor, { ...base, mode: 'manual', article: { ...manual, source_refs: [] } }),
    ).rejects.toThrow();
    expect(state.titles).toHaveLength(0); // nothing saved
  });

  it('refuses a title that already has an article, and a sub category outside the catalog', async () => {
    state.titles.push({ id: 't9', title: 'Why Sleep Helps Memory', article_id: 'a9', status: 'done' });
    await expect(
      studio.createArticle(actor, { ...base, mode: 'manual', article: manual }),
    ).rejects.toMatchObject({
      code: 'ARTICLE_EXISTS',
    });
    state.sub = null;
    await expect(studio.createArticle(actor, { ...base, mode: 'ai' })).rejects.toMatchObject({
      code: 'NOT_IN_CATALOG',
    });
  });

  it('AI: writes the article for the new title now; a busy model keeps the title for later', async () => {
    vi.mocked(generateCatalogArticle).mockResolvedValueOnce({ status: 'created', articleId: 'a1' });
    const r = await studio.createArticle(actor, { ...base, mode: 'ai', format: 'facts-list' });
    expect(r.articleId).toBe('a1');
    expect(generateCatalogArticle).toHaveBeenCalledWith('t1', { userId: 'admin1' });
    expect(state.titles[0]).toMatchObject({ format: 'facts-list', status: 'pending' });

    vi.mocked(generateCatalogArticle).mockResolvedValueOnce({ status: 'failed', errorStatus: 503 });
    await expect(
      studio.createArticle(actor, { ...base, title: 'Why We Dream', mode: 'ai' }),
    ).rejects.toMatchObject({ code: 'AI_FAILED', status: 502 });
    expect(state.titles.map((t) => t.title)).toContain('Why We Dream');
  });
});
