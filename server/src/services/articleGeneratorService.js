import { db } from '../db.js';
import { getConfig } from '../config.js';
import { logger } from '../logger.js';
import { unwrap } from '../utils/errors.js';
import { generateJson } from './geminiService.js';
import { getSetting } from './settingsService.js';
import { getAgeGroups, getLanguages, getLifeSituations } from './lookupService.js';
import {
  articleResponseSchema,
  articleZod,
  SENSITIVE_DISCIPLINES,
  translationResponseSchema,
  translationZod,
} from './schemas/article.js';
import * as gen from './prompts/articleGenerate.v1.js';
import * as tr from './prompts/articleTranslate.v1.js';

/** The cache key (Section 2, Objective 1). One article per key, generated once and reused. */
export const cacheKeyOf = (k) =>
  [k.topicKey, k.ageGroupId, k.lifeSituation, k.country, k.language, k.lessonIndex].join('|');

// Keys whose last attempt failed or had no established theory: don't retry for a while
// (avoids paying Gemini again on every feed refresh). In-memory is enough for one API instance.
const NEGATIVE_TTL_MS = 60 * 60_000;
const negative = new Map();
export const isNegativeCached = (key) => (negative.get(key) ?? 0) > Date.now();
const markNegative = (key) => negative.set(key, Date.now() + NEGATIVE_TTL_MS);
export const clearNegativeCache = () => negative.clear();

async function findExisting(k) {
  return unwrap(
    await db()
      .from('articles_library')
      .select('id, status')
      .eq('topic_key', k.topicKey)
      .eq('age_group_id', k.ageGroupId)
      .eq('life_situation', k.lifeSituation)
      .eq('country', k.country)
      .eq('language', k.language)
      .eq('lesson_index', k.lessonIndex)
      .is('deleted_at', null)
      .maybeSingle(),
  );
}

async function withLock(key, fn) {
  const { data: locked, error } = await db().rpc('try_generation_lock', { p_key: key });
  if (error) throw error;
  if (!locked) return { status: 'locked' };
  try {
    return await fn();
  } finally {
    await db().rpc('release_generation_lock', { p_key: key });
  }
}

async function insertArticle(row) {
  const { data, error } = await db().from('articles_library').insert(row).select('id, status').single();
  if (error?.code === '23505') return { status: 'exists' }; // someone else saved the same key first
  if (error) throw error;
  return { status: 'created', article: data };
}

/**
 * Planned title of lesson N of a topic (topic_lesson_titles, from the imported title catalog) and the
 * planned titles just before it (at most 12, so the prompt stays short). { title: null } when not planned.
 */
export async function getLessonPlan(topicKey, lessonIndex) {
  const rows = unwrap(
    await db()
      .from('topic_lesson_titles')
      .select('lesson_index, title')
      .eq('topic_key', topicKey)
      .lte('lesson_index', lessonIndex)
      .gte('lesson_index', lessonIndex - 12)
      .order('lesson_index'),
  ) ?? [];
  const current = rows.find((r) => r.lesson_index === lessonIndex);
  return {
    title: current?.title ?? null,
    previous: rows.filter((r) => r.lesson_index < lessonIndex).map((r) => r.title),
  };
}

/** Is this article publishable without a human review? */
export async function needsReview(topic) {
  if (topic.sensitive || SENSITIVE_DISCIPLINES.includes(topic.discipline)) return true;
  return (await getSetting('auto_approve_non_sensitive', false)) !== true;
}

/**
 * Generate ONE article for a cache key (cache miss only). Safe under concurrency: the DB lock lets
 * exactly one caller call Gemini; others get 'locked'. Output without a real theory is discarded.
 * @param {{ topicKey: string, ageGroupId: string, lifeSituation: string, country: string, language: string,
 *   lessonIndex: number }} k
 * @param {{ userId?: string|null, jobId?: string|null, words?: {min:number,max:number}|null, forceDraft?: boolean }} [opts]
 *   userId: who triggered it (AI usage accounting), null for admin jobs. Content-studio jobs pass their id,
 *   a word range, and forceDraft (every bulk article waits for a human review).
 */
export async function generateArticle(k, { userId = null, jobId = null, words = null, forceDraft = false } = {}) {
  const key = cacheKeyOf(k);
  if (isNegativeCached(key)) return { status: 'skipped' };
  return withLock(key, async () => {
    if (await findExisting(k)) return { status: 'exists' };

    const [topic, bands, situations, languages] = await Promise.all([
      db()
        .from('taxonomy_topics')
        .select('*')
        .eq('topic_key', k.topicKey)
        .eq('active', true)
        .maybeSingle()
        .then(unwrap),
      getAgeGroups(),
      getLifeSituations(),
      getLanguages(),
    ]);
    const band = bands.find((b) => b.id === k.ageGroupId);
    if (!topic || !band) return { status: 'invalid' };

    // The imported title catalog plans each lesson (0015). Without a plan, earlier articles are the context.
    const plan = await getLessonPlan(k.topicKey, k.lessonIndex);
    if (topic.planned_lessons && !plan.title) return { status: 'invalid' }; // beyond the planned lessons
    const previous = plan.title
      ? plan.previous
      : unwrap(
          await db()
            .from('articles_library')
            .select('title, lesson_index')
            .eq('topic_key', k.topicKey)
            .eq('age_group_id', k.ageGroupId)
            .eq('language', k.language)
            .lt('lesson_index', k.lessonIndex)
            .in('status', ['approved', 'draft'])
            .is('deleted_at', null)
            .order('lesson_index')
            .limit(11),
        ).map((p) => p.title);

    const model = getConfig().GEMINI_MODEL_ARTICLE;
    const result = await generateJson({
      purpose: 'article',
      model,
      systemPrompt: gen.SYSTEM_PROMPT,
      userContent: gen.buildUserContent({
        topicKey: k.topicKey,
        topicLabel: topic.labels?.en ?? k.topicKey,
        feedType: topic.feed_type,
        discipline: topic.discipline,
        ageBand: { label: band.key, min: band.min_age, max: band.max_age },
        lifeSituation:
          k.lifeSituation === 'any'
            ? 'any'
            : (situations.find((s) => s.key === k.lifeSituation)?.labels?.en ?? k.lifeSituation),
        country: k.country,
        languageName: languages.find((l) => l.code === k.language)?.english_name ?? 'English',
        lessonIndex: k.lessonIndex,
        previousTitles: previous,
        lessonTitle: plan.title ?? undefined,
        words: words ?? undefined,
      }),
      responseSchema: articleResponseSchema,
      zodSchema: articleZod,
      // Long-form generation runs in the background; give it room instead of timing out and paying twice.
      timeoutMs: 60_000,
      // DECISION: if the article model is overloaded or out of quota, fall back to the fast chat model
      // (tested: valid, theory-backed output) instead of leaving users without lessons.
      fallbackModel: getConfig().GEMINI_MODEL_CHAT,
      userId,
      jobId,
      promptVersion: gen.PROMPT_VERSION,
    });
    if (!result.ok) {
      markNegative(key);
      return { status: 'failed', reason: result.reason };
    }
    const a = result.data;
    if (a.insufficient_theory) {
      markNegative(key);
      return { status: 'insufficient_theory' };
    }
    const review = forceDraft || (await needsReview(topic));
    return insertArticle({
      topic_key: k.topicKey,
      feed_type: topic.feed_type,
      age_group_id: k.ageGroupId,
      life_situation: k.lifeSituation,
      country: k.country,
      language: k.language,
      lesson_index: k.lessonIndex,
      // DECISION: an English lesson keeps its planned title exactly; other languages use the model's translation.
      title: plan.title && k.language === 'en' ? plan.title : a.title,
      summary: a.summary,
      body_md: a.body_md,
      theory_name: a.theory_name,
      // DECISION: the taxonomy's discipline is authoritative (it drives the review rule), not the model's.
      discipline: topic.discipline,
      source_refs: a.source_refs,
      confidence: a.confidence,
      quiz: a.quiz,
      action_step: a.action_step,
      dimension_tags: [...new Set(a.dimension_tags)],
      status: review ? 'draft' : 'approved',
      generated_by_model: result.model ?? model,
      prompt_version: gen.PROMPT_VERSION,
      ...(jobId ? { generation_job_id: jobId } : {}),
    });
  });
}

/**
 * Translate an APPROVED master into another language (Section 2C): one cheaper call, inherits approval.
 * Theory name, sources, tags and quiz answers are copied from the master, so facts cannot drift.
 * Content-studio jobs may translate a DRAFT master (allowDraft): the translation is then a draft too, and
 * approving or rejecting the master applies to it (cascade_article_review).
 */
export async function translateArticle(masterId, language, { userId = null, jobId = null, allowDraft = false } = {}) {
  const master = unwrap(
    await db().from('articles_library').select('*').eq('id', masterId).is('deleted_at', null).maybeSingle(),
  );
  const okStatus = master?.status === 'approved' || (allowDraft && master?.status === 'draft');
  if (!master || !okStatus) return { status: 'invalid' };
  const k = {
    topicKey: master.topic_key,
    ageGroupId: master.age_group_id,
    lifeSituation: master.life_situation,
    country: master.country,
    language,
    lessonIndex: master.lesson_index,
  };
  const key = cacheKeyOf(k);
  if (isNegativeCached(key)) return { status: 'skipped' };
  return withLock(key, async () => {
    if (await findExisting(k)) return { status: 'exists' };
    const languageName = (await getLanguages()).find((l) => l.code === language)?.english_name;
    if (!languageName) return { status: 'invalid' };
    // DECISION: translation uses the fast chat model (cheaper); generation uses the article model.
    const model = getConfig().GEMINI_MODEL_CHAT;
    const result = await generateJson({
      purpose: 'translation',
      model,
      systemPrompt: tr.SYSTEM_PROMPT,
      userContent: tr.buildUserContent({ master, languageName }),
      responseSchema: translationResponseSchema,
      zodSchema: translationZod,
      timeoutMs: 45_000,
      userId,
      jobId,
      promptVersion: tr.PROMPT_VERSION,
    });
    const masterQuiz = master.quiz ?? [];
    const t = result.ok ? result.data : null;
    const quizOk =
      t &&
      t.quiz.length === masterQuiz.length &&
      t.quiz.every((q, i) => q.options.length === masterQuiz[i].options.length);
    if (!t || !quizOk) {
      markNegative(key);
      logger.warn({ masterId, language, reason: result.reason ?? 'quiz_mismatch' }, 'translation discarded');
      return { status: 'failed' };
    }
    return insertArticle({
      topic_key: master.topic_key,
      feed_type: master.feed_type,
      age_group_id: master.age_group_id,
      life_situation: master.life_situation,
      country: master.country,
      language,
      lesson_index: master.lesson_index,
      title: t.title,
      summary: t.summary,
      body_md: t.body_md,
      theory_name: master.theory_name,
      discipline: master.discipline,
      source_refs: master.source_refs,
      confidence: master.confidence,
      quiz: t.quiz.map((q, i) => ({ ...q, answer_index: masterQuiz[i].answer_index })),
      action_step: t.action_step || master.action_step,
      dimension_tags: master.dimension_tags,
      // A translation of an approved master inherits approval (Section 2C); of a draft, it waits with it.
      status: master.status === 'approved' ? 'approved' : 'draft',
      reviewed_by: master.reviewed_by,
      reviewed_at: master.reviewed_at,
      generated_by_model: model,
      prompt_version: tr.PROMPT_VERSION,
      translated_from_id: master.translated_from_id ?? master.id,
      machine_translated: true,
      ...(jobId ? { generation_job_id: jobId } : {}),
    });
  });
}
