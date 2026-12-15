import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useTestConfig } from './helpers/testConfig.js';
import { fakeDb, opArg, hasOp } from './helpers/fakeDb.js';

useTestConfig({ GEMINI_MODEL_ARTICLE: 'art-model', GEMINI_MODEL_CHAT: 'chat-model' });

let fake;
vi.mock('../src/db.js', () => ({ db: () => fake.client }));
const settings = { daily_feed_limit: 3, free_daily_article_generations: 3, auto_approve_non_sensitive: true };
vi.mock('../src/services/settingsService.js', () => ({
  getSetting: vi.fn(async (k, d) => settings[k] ?? d),
}));
vi.mock('../src/services/userService.js', () => ({
  getUserById: vi.fn(async () => ({
    id: 'u1',
    age_group_id: 'b1',
    preferred_language: 'en',
    timezone: 'UTC',
  })),
}));
vi.mock('../src/services/aiUsageService.js', () => ({ countCallsToday: vi.fn(async () => 0) }));
vi.mock('../src/services/lookupService.js', () => ({
  getAgeGroups: async () => [{ id: 'b1', key: '18-22', min_age: 18, max_age: 22 }],
  getLifeSituations: async () => [],
  getLanguages: async () => [
    { code: 'en', english_name: 'English' },
    { code: 'si', english_name: 'Sinhala' },
  ],
}));
vi.mock('../src/services/geminiService.js', () => ({
  generateJson: vi.fn(),
  AiUnavailableError: class extends Error {},
}));

const { getTodayFeed, drainBackgroundJobs } = await import('../src/services/feedService.js');
const { generateArticle, clearNegativeCache } = await import('../src/services/articleGeneratorService.js');
const { generateJson } = await import('../src/services/geminiService.js');
const { countCallsToday } = await import('../src/services/aiUsageService.js');

const goodArticle = {
  insufficient_theory: false,
  title: 'Beat procrastination',
  summary: 'Start small with the two-minute rule.',
  body_md: 'x'.repeat(250),
  theory_name: 'Temporal Motivation Theory',
  discipline: 'psychology',
  source_refs: [
    { title: 'The Procrastination Equation', author_or_org: 'Piers Steel', year: 2011, type: 'book' },
  ],
  confidence: 'high',
  quiz: [
    { q: 'What helps?', options: ['Waiting', 'Starting small'], answer_index: 1, explain: 'Small starts.' },
  ],
  action_step: 'Do two minutes now.',
  dimension_tags: ['attitude'],
};
const topicRow = {
  topic_key: 'procrastination',
  feed_type: 'weakness',
  discipline: 'psychology',
  sensitive: false,
  labels: { en: 'Procrastination' },
};

/** A DB with: candidates from feed_candidates, today's delivered rows, an in-memory lock, inserts recorded. */
function makeDb({ candidates = [], delivered = [], master = null, plan = null } = {}) {
  const locks = new Set();
  const inserted = [];
  const deliveredNow = [...delivered];
  fake = fakeDb({
    rpc: {
      feed_candidates: () => ({ data: candidates }),
      deliver_feed_articles: ({ p_article_ids }) => {
        for (const id of p_article_ids)
          deliveredNow.push({ article_id: id, feedback: null, articles_library: { id, topic_key: 't' } });
        return { data: p_article_ids.length };
      },
      try_generation_lock: ({ p_key }) => {
        if (locks.has(p_key)) return { data: false };
        locks.add(p_key);
        return { data: true };
      },
      release_generation_lock: ({ p_key }) => {
        locks.delete(p_key);
        return { data: null };
      },
    },
    tables: {
      user_delivered_articles: () => ({ data: deliveredNow }),
      user_article_progress: () => ({ data: [] }),
      taxonomy_topics: (ops) =>
        hasOp(ops, 'maybeSingle')
          ? { data: plan ? { ...topicRow, planned_lessons: plan.length } : topicRow }
          : { data: [] },
      topic_lesson_titles: (ops) => {
        const hi = opArg(ops, 'lte', 'lesson_index');
        const lo = opArg(ops, 'gte', 'lesson_index');
        const rows = (plan ?? []).map((title, i) => ({ lesson_index: i + 1, title }));
        return { data: rows.filter((r) => r.lesson_index <= hi && r.lesson_index >= lo) };
      },
      articles_library: (ops) => {
        if (hasOp(ops, 'insert')) {
          const row = ops.find((o) => o[0] === 'insert')[1];
          if (inserted.some((r) => r.topic_key === row.topic_key && r.language === row.language))
            return { error: { code: '23505' } };
          inserted.push(row);
          return { data: { id: `new-${inserted.length}`, status: row.status } };
        }
        if (master && opArg(ops, 'eq', 'id') === master.id) return { data: master };
        if (hasOp(ops, 'maybeSingle')) {
          const lang = opArg(ops, 'eq', 'language');
          return { data: inserted.find((r) => r.language === lang) ? { id: 'x', status: 'approved' } : null };
        }
        return { data: [] };
      },
    },
  });
  return { inserted };
}

const cand = (over = {}) => ({
  topic_key: 'procrastination',
  lesson_index: 1,
  source: 'growth',
  discipline: 'psychology',
  sensitive: false,
  gen_country: 'GLOBAL',
  gen_situation: 'any',
  article_id: null,
  master_id: null,
  existing_status: null,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  clearNegativeCache();
  settings.auto_approve_non_sensitive = true;
});

describe('feed: DB-first', () => {
  it('cache hit makes zero Gemini calls', async () => {
    makeDb({ candidates: [cand({ article_id: 'a1' }), cand({ topic_key: 'focus', article_id: 'a2' })] });
    const feed = await getTodayFeed('u1');
    await drainBackgroundJobs();
    expect(feed.cards.map((c) => c.id)).toEqual(['a1', 'a2']);
    expect(generateJson).not.toHaveBeenCalled();
  });

  it('respects daily_feed_limit (already delivered today counts)', async () => {
    const delivered = [{ article_id: 'd1', feedback: null, articles_library: { id: 'd1', topic_key: 'x' } }];
    makeDb({
      delivered,
      candidates: ['a1', 'a2', 'a3', 'a4'].map((id, i) => cand({ topic_key: `t${i}`, article_id: id })),
    });
    const feed = await getTodayFeed('u1');
    expect(feed.cards).toHaveLength(3);
    expect(feed.limitReached).toBe(true);
  });

  it('a cache miss starts exactly one generation and shows a placeholder', async () => {
    generateJson.mockResolvedValue({ ok: true, data: goodArticle });
    const { inserted } = makeDb({ candidates: [cand()] });
    const feed = await getTodayFeed('u1');
    expect(feed.preparing).toBe(1);
    await drainBackgroundJobs();
    expect(generateJson).toHaveBeenCalledTimes(1);
    expect(inserted[0]).toMatchObject({
      topic_key: 'procrastination',
      status: 'approved',
      country: 'GLOBAL',
      discipline: 'psychology',
    });
  });

  it('concurrent misses for the same key still make exactly one Gemini call (lock)', async () => {
    generateJson.mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 20));
      return { ok: true, data: goodArticle };
    });
    const { inserted } = makeDb();
    const k = {
      topicKey: 'procrastination',
      ageGroupId: 'b1',
      lifeSituation: 'any',
      country: 'GLOBAL',
      language: 'en',
      lessonIndex: 1,
    };
    const results = await Promise.all(Array.from({ length: 10 }, () => generateArticle(k, { userId: 'u1' })));
    expect(generateJson).toHaveBeenCalledTimes(1);
    expect(inserted).toHaveLength(1);
    expect(results.filter((r) => r.status === 'created')).toHaveLength(1);
    // afterwards the key exists → no new call
    await generateArticle(k);
    expect(generateJson).toHaveBeenCalledTimes(1);
  });

  it('writes lesson N about planned title N (English keeps the title exactly)', async () => {
    generateJson.mockResolvedValue({ ok: true, data: goodArticle });
    const { inserted } = makeDb({ plan: ['What Was the Big Bang?', 'The Universe Is 13.8 Billion Years Old'] });
    const k = { topicKey: 'procrastination', ageGroupId: 'b1', lifeSituation: 'any', country: 'GLOBAL', language: 'en' };
    await generateArticle({ ...k, lessonIndex: 2 });
    const content = generateJson.mock.calls[0][0].userContent;
    expect(content).toContain('LESSON TITLE: The Universe Is 13.8 Billion Years Old');
    expect(content).toContain('PREVIOUS LESSONS: "What Was the Big Bang?"');
    expect(inserted[0].title).toBe('The Universe Is 13.8 Billion Years Old');

    // past the last planned title: nothing is generated
    expect((await generateArticle({ ...k, language: 'si', lessonIndex: 3 })).status).toBe('invalid');
    expect(generateJson).toHaveBeenCalledTimes(1);
  });

  it('never re-generates a key that already has a row (draft waiting for review)', async () => {
    makeDb({ candidates: [cand({ existing_status: 'draft' })] });
    const feed = await getTodayFeed('u1');
    await drainBackgroundJobs();
    expect(generateJson).not.toHaveBeenCalled();
    expect(feed.preparing).toBe(0);
  });

  it('sensitive topics are saved as drafts and get no placeholder', async () => {
    generateJson.mockResolvedValue({ ok: true, data: goodArticle });
    const { inserted } = makeDb({ candidates: [cand({ sensitive: true })] });
    topicRow.sensitive = true;
    const feed = await getTodayFeed('u1');
    await drainBackgroundJobs();
    topicRow.sensitive = false;
    expect(feed.preparing).toBe(0);
    expect(inserted[0].status).toBe('draft');
  });

  it('insufficient_theory output is discarded and not retried right away', async () => {
    generateJson.mockResolvedValue({ ok: true, data: { insufficient_theory: true } });
    const { inserted } = makeDb({ candidates: [cand()] });
    await getTodayFeed('u1');
    await drainBackgroundJobs();
    await getTodayFeed('u1');
    await drainBackgroundJobs();
    expect(inserted).toHaveLength(0);
    expect(generateJson).toHaveBeenCalledTimes(1);
  });

  it('stops starting generations when the per-user daily budget is used', async () => {
    countCallsToday.mockResolvedValueOnce(3);
    makeDb({ candidates: [cand()] });
    const feed = await getTodayFeed('u1');
    await drainBackgroundJobs();
    expect(generateJson).not.toHaveBeenCalled();
    expect(feed.preparing).toBe(0);
  });

  it('translates an approved master (inherits approval, copies theory, sources and quiz answers)', async () => {
    const master = {
      id: 'm1',
      status: 'approved',
      topic_key: 'procrastination',
      age_group_id: 'b1',
      life_situation: 'any',
      country: 'GLOBAL',
      lesson_index: 1,
      feed_type: 'weakness',
      title: 'T',
      summary: 'S',
      body_md: 'B',
      theory_name: 'Temporal Motivation Theory',
      discipline: 'psychology',
      source_refs: [{ title: 'The Procrastination Equation', author_or_org: 'Piers Steel' }],
      confidence: 'high',
      quiz: [{ q: 'Q', options: ['a', 'b'], answer_index: 1, explain: '' }],
      action_step: 'A',
      dimension_tags: ['attitude'],
      reviewed_by: 'admin1',
      reviewed_at: '2026-12-01',
      translated_from_id: null,
    };
    generateJson.mockResolvedValue({
      ok: true,
      data: {
        title: 'සිංහල මාතෘකාව',
        summary: 'සාරාංශය මෙහි ඇත',
        body_md: 'ය'.repeat(150),
        quiz: [{ q: 'ප්‍රශ්නය?', options: ['අ', 'ආ'], answer_index: 0, explain: '' }],
        action_step: 'කරන්න',
      },
    });
    const { inserted } = makeDb({ candidates: [cand({ master_id: 'm1' })], master });
    const { getUserById } = await import('../src/services/userService.js');
    getUserById.mockResolvedValueOnce({
      id: 'u1',
      age_group_id: 'b1',
      preferred_language: 'si',
      timezone: 'UTC',
    });
    const feed = await getTodayFeed('u1');
    await drainBackgroundJobs();
    expect(feed.preparing).toBe(1);
    expect(generateJson).toHaveBeenCalledTimes(1);
    expect(generateJson.mock.calls[0][0]).toMatchObject({ purpose: 'translation', model: 'chat-model' });
    expect(inserted[0]).toMatchObject({
      language: 'si',
      status: 'approved',
      machine_translated: true,
      translated_from_id: 'm1',
      theory_name: 'Temporal Motivation Theory',
      source_refs: master.source_refs,
      reviewed_by: 'admin1',
    });
    expect(inserted[0].quiz[0].answer_index).toBe(1); // from the master, not the model
  });
});
