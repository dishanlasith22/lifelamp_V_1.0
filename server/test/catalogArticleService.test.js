import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useTestConfig } from './helpers/testConfig.js';
import { fakeDb, opArg } from './helpers/fakeDb.js';

// Catalog articles (content studio v2): one per title, review rule, sibling titles in the prompt, translations.
let fake;
let inserted;
let existingArticle;
let topic;
vi.mock('../src/services/factsService.js', () => ({ findFacts: vi.fn(async () => null) }));
vi.mock('../src/db.js', () => ({ db: () => fake.client }));
vi.mock('../src/services/geminiService.js', () => ({ generateJson: vi.fn() }));
vi.mock('../src/services/settingsService.js', () => ({
  getSetting: vi.fn(async (key, fallback) =>
    key === 'article_word_range' ? { min: 300, max: 450 } : fallback,
  ),
}));
vi.mock('../src/services/lookupService.js', () => ({
  getLanguages: async () => [
    { code: 'en', english_name: 'English' },
    { code: 'si', english_name: 'Sinhala' },
  ],
}));

useTestConfig({ GEMINI_MODEL_ARTICLE: 'model-a', GEMINI_MODEL_CHAT: 'model-c' });
const svc = await import('../src/services/catalogArticleService.js');
const { generateJson } = await import('../src/services/geminiService.js');

const TITLE = {
  id: '30000000-0000-4000-8000-000000000001',
  title: 'What Was the Big Bang? A Simple Explanation',
  sort_order: 1,
  key: '1.1-001',
  format: 'profile',
  angle: null,
  subcategory_id: 'sub1',
  subcategories: {
    id: 'sub1',
    code: '1.1',
    name_en: 'Big Bang and Origin of the Universe',
    description: 'How the universe began',
    sensitive: false,
    topic_key: 'big_bang',
    category_id: 'cat1',
    categories: { id: 'cat1', name_en: 'Universe and Space' },
  },
};
const written = {
  insufficient_theory: false,
  title: TITLE.title,
  summary: 'The Big Bang is how the universe began.',
  body_md: 'x'.repeat(300),
  theory_name: 'Big Bang cosmology',
  discipline: 'science',
  source_refs: [{ title: 'Cosmos', author_or_org: 'Carl Sagan', type: 'book' }],
  confidence: 'high',
  quiz: [
    { q: 'How old?', options: ['13.8 billion years', '6,000 years'], answer_index: 0, explain: 'CMB data.' },
  ],
  action_step: 'Look at the night sky.',
  dimension_tags: ['knowledge'],
  tags: ['Big Bang', 'cosmology'],
};

beforeEach(() => {
  inserted = [];
  existingArticle = null;
  topic = { topic_key: 'big_bang', discipline: 'science', sensitive: false };
  svc.clearCatalogNegativeCache();
  vi.mocked(generateJson).mockReset();
  fake = fakeDb({
    tables: {
      articles: (ops) => {
        if (ops.some((o) => o[0] === 'insert')) {
          inserted.push(opArg(ops, 'insert') ?? ops.find((o) => o[0] === 'insert')[1]);
          return { data: { id: 'new-article' }, error: null };
        }
        if (opArg(ops, 'eq', 'id')) {
          return {
            data: {
              id: 'a1',
              title: 'T',
              summary: 'S',
              body_md: 'B',
              quiz: written.quiz,
              action_step: 'A',
              status: 'published',
            },
            error: null,
          };
        }
        return { data: existingArticle, error: null };
      },
      article_titles: (ops) => {
        if (ops.some((o) => o[0] === 'neq'))
          return { data: [{ title: 'Cosmic Inflation' }, { title: 'The CMB' }], error: null };
        if (ops.some((o) => o[0] === 'update')) return { data: null, error: null };
        return { data: TITLE, error: null };
      },
      taxonomy_topics: () => ({ data: topic, error: null }),
      article_translations: (ops) => {
        if (ops.some((o) => o[0] === 'insert')) {
          inserted.push(ops.find((o) => o[0] === 'insert')[1]);
          return { data: { id: 'tr1' }, error: null };
        }
        return { data: null, error: null };
      },
    },
    rpc: { try_generation_lock: () => ({ data: true, error: null }) },
  });
});

describe('generateCatalogArticle', () => {
  it('never calls Gemini when the title already has an article', async () => {
    existingArticle = { id: 'a0' };
    const r = await svc.generateCatalogArticle(TITLE.id, { jobId: 'j1' });
    expect(r).toMatchObject({ status: 'exists', articleId: 'a0' });
    expect(generateJson).not.toHaveBeenCalled();
  });

  it('writes about the exact title, sends the sibling titles as do-not-cover, publishes non-sensitive', async () => {
    vi.mocked(generateJson).mockImplementation(async (p) => {
      p.onUsage({ input: 900, output: 700, cost: 0.0004 });
      return { ok: true, data: written, model: 'model-a' };
    });
    const r = await svc.generateCatalogArticle(TITLE.id, {
      jobId: 'j1',
      model: 'model-a',
      words: { min: 150, max: 300 },
    });
    expect(r).toMatchObject({
      status: 'created',
      articleId: 'new-article',
      usage: { input: 900, output: 700 },
    });
    const call = vi.mocked(generateJson).mock.calls[0][0];
    expect(call.userContent).toContain(`TITLE: ${TITLE.title}`);
    expect(call.userContent).toContain('DO NOT COVER: "Cosmic Inflation"; "The CMB"');
    expect(call.userContent).toContain('FORMAT: profile');
    expect(call.userContent).toContain('LENGTH: body_md must be 150-300 words'); // the job's own range wins
    expect(call.fallbackModel).toBeUndefined(); // studio jobs never switch model silently
    expect(inserted[0]).toMatchObject({
      title_id: TITLE.id,
      title: TITLE.title,
      status: 'published',
      tags: ['big bang', 'cosmology'],
      slug: 'what-was-the-big-bang-a-simple-explanation-1-1-001',
      input_tokens: 900,
      cost_usd: 0.0004,
      generation_job_id: 'j1',
    });
  });

  it('without a word range, uses the admin setting article_word_range', async () => {
    vi.mocked(generateJson).mockResolvedValue({ ok: true, data: written, model: 'model-a' });
    await svc.generateCatalogArticle(TITLE.id, { userId: 'u1' });
    expect(vi.mocked(generateJson).mock.calls[0][0].userContent).toContain(
      'LENGTH: body_md must be 300-450 words',
    );
  });

  it('keeps sensitive subjects as drafts for review', async () => {
    topic = { topic_key: 'first_aid', discipline: 'safety', sensitive: true };
    vi.mocked(generateJson).mockResolvedValue({ ok: true, data: written, model: 'model-a' });
    await svc.generateCatalogArticle(TITLE.id);
    expect(inserted[0]).toMatchObject({ status: 'draft', discipline: 'safety' });
  });

  it('reports a rate limit so the worker can back off', async () => {
    vi.mocked(generateJson).mockResolvedValue({ ok: false, reason: 'error', status: 429 });
    const r = await svc.generateCatalogArticle(TITLE.id, { jobId: 'j1' });
    expect(r).toMatchObject({ status: 'failed', errorStatus: 429 });
    expect(inserted).toHaveLength(0);
  });
});

describe('translateCatalogArticle', () => {
  it('saves a translation with the master status and quiz answers', async () => {
    vi.mocked(generateJson).mockResolvedValue({
      ok: true,
      data: {
        title: 'මහා පිපිරුම',
        summary: 'සාරාංශය',
        body_md: 'ය'.repeat(150),
        quiz: [{ q: 'කොපමණද?', options: ['අ', 'ආ'], answer_index: 1, explain: 'x' }],
        action_step: 'අහස බලන්න.',
      },
      model: 'model-c',
    });
    const r = await svc.translateCatalogArticle('a1', 'si');
    expect(r.status).toBe('created');
    expect(vi.mocked(generateJson).mock.calls[0][0].model).toBe('model-c');
    expect(inserted[0]).toMatchObject({ article_id: 'a1', lang_code: 'si', status: 'published' });
    expect(inserted[0].quiz[0].answer_index).toBe(0); // from the master, not the model
  });

  it('discards a translation whose quiz shape differs', async () => {
    vi.mocked(generateJson).mockResolvedValue({
      ok: true,
      data: { title: 'T', summary: 'S', body_md: 'B'.repeat(120), quiz: [], action_step: 'A' },
      model: 'model-c',
    });
    const r = await svc.translateCatalogArticle('a1', 'si', { jobId: 'j1' });
    expect(r).toMatchObject({ status: 'failed', reason: 'quiz_mismatch' });
    expect(inserted).toHaveLength(0);
  });
});
