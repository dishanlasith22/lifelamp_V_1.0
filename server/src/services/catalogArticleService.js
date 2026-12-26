// Catalog articles (content studio v2): ONE English article per article_titles row, and one translation per
// article + language. Used by the studio worker (bulk jobs) and by the feed (cache miss / translate on first read).
// The unique title_id / (article_id, lang_code) indexes plus a generation lock make sure Gemini writes each
// article or translation once. Rows are mirrored into articles_library by triggers (migration 0016).
import { db } from '../db.js';
import { getConfig } from '../config.js';
import { logger } from '../logger.js';
import { unwrap } from '../utils/errors.js';
import { generateJson } from './geminiService.js';
import { getLanguages } from './lookupService.js';
import { getSetting } from './settingsService.js';
import {
  catalogArticleResponseSchema,
  catalogArticleZod,
  SENSITIVE_DISCIPLINES,
  translationResponseSchema,
  translationZod,
} from './schemas/article.js';
import * as gen from './prompts/articleGenerate.v2.js';
import { findFacts } from './factsService.js';
import * as tr from './prompts/articleTranslate.v2.js';

const MAX_SIBLINGS = 80; // keeps the prompt short for the largest sub categories

// Feed-triggered attempts that failed are not retried for an hour (avoids paying again on every refresh).
// Studio jobs (jobId set) ignore this: the admin decides when to retry.
const NEGATIVE_TTL_MS = 60 * 60_000;
const negative = new Map();
const isNegative = (k) => (negative.get(k) ?? 0) > Date.now();
export const clearCatalogNegativeCache = () => negative.clear();

export const slugify = (s) =>
  String(s)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '');

/** Stable title key: the plan file's key ('1.1-001') or one made from the sub code and position. */
export const titleKeyOf = (t, subCode) => t.key || `${subCode}-${String(t.sort_order).padStart(3, '0')}`;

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

const newUsage = () => ({ input: 0, output: 0, cost: 0 });
const addUsage = (u) => (x) => {
  u.input += x.input;
  u.output += x.output;
  u.cost += x.cost;
};

/** Is a catalog article in a subject that must be reviewed before users see it? */
export const isSensitive = ({ subSensitive, topic, discipline }) =>
  Boolean(subSensitive || topic?.sensitive || SENSITIVE_DISCIPLINES.includes(discipline));

/** Admin setting `article_word_range` (migration 0019); 400-600 when unset or invalid. */
export async function defaultWordRange() {
  const v = await getSetting('article_word_range', null);
  const min = Number(v?.min);
  const max = Number(v?.max);
  return Number.isInteger(min) && Number.isInteger(max) && min >= 80 && max <= 800 && max >= min + 20
    ? { min, max }
    : { min: 400, max: 600 };
}

/**
 * Write the English article for one catalog title.
 * @param {string} titleId
 * @param {{ userId?: string|null, jobId?: string|null, model?: string|null, words?: {min:number,max:number}|null }} [opts]
 * @returns {Promise<{ status: 'created'|'exists'|'locked'|'invalid'|'failed'|'insufficient_theory'|'skipped',
 *   articleId?: string, usage: {input:number, output:number, cost:number}, reason?: string, errorStatus?: number|null }>}
 */
export async function generateCatalogArticle(
  titleId,
  { userId = null, jobId = null, model = null, words = null } = {},
) {
  const usage = newUsage();
  const negKey = `title|${titleId}`;
  if (!jobId && isNegative(negKey)) return { status: 'skipped', usage };
  const existing = unwrap(await db().from('articles').select('id').eq('title_id', titleId).maybeSingle());
  if (existing) return { status: 'exists', articleId: existing.id, usage };

  const out = await withLock(negKey, async () => {
    const req = await buildGenerateRequest(titleId, { words });
    if (req.status !== 'ready') return req;
    const useModel = model || getConfig().articleModel;
    const result = await generateJson({
      purpose: 'article',
      model: useModel,
      systemPrompt: req.systemPrompt,
      userContent: req.userContent,
      responseSchema: req.responseSchema,
      zodSchema: catalogArticleZod,
      noThinking: true,
      timeoutMs: 60_000, // long output; a timeout + retry would pay twice
      // Studio jobs retry with backoff themselves, so they don't switch model behind the admin's back.
      fallbackModel: jobId ? undefined : getConfig().GEMINI_MODEL_CHAT,
      userId,
      jobId,
      promptVersion: gen.PROMPT_VERSION,
      onUsage: addUsage(usage),
    });
    if (!result.ok) return { status: 'failed', reason: result.reason, errorStatus: result.status ?? null };
    return saveGeneratedArticle(req.ctx, result.data, {
      model: result.model ?? useModel,
      input_tokens: usage.input,
      output_tokens: usage.output,
      cost_usd: usage.cost,
      ...(jobId ? { generation_job_id: jobId } : {}),
    });
  });
  if (!jobId && ['failed', 'insufficient_theory'].includes(out.status))
    negative.set(negKey, Date.now() + NEGATIVE_TTL_MS);
  return { ...out, usage };
}

/**
 * The prompt for one catalog title (shared by the direct call and Claude batch jobs).
 * @returns {Promise<{status:'exists', articleId?:string}|{status:'invalid', reason:string}|
 *   {status:'ready', systemPrompt:string, userContent:string, responseSchema:object, ctx:object}>}
 */
export async function buildGenerateRequest(titleId, { words = null, lookUp = true } = {}) {
  const done = unwrap(await db().from('articles').select('id').eq('title_id', titleId).maybeSingle());
  if (done) return { status: 'exists', articleId: done.id };
  const t = unwrap(
    await db()
      .from('article_titles')
      .select(
        'id, title, sort_order, key, format, angle, subcategory_id, ' +
          'subcategories!inner(id, code, name_en, description, sensitive, topic_key, category_id, categories!inner(id, name_en))',
      )
      .eq('id', titleId)
      .maybeSingle(),
  );
  if (!t) return { status: 'invalid', reason: 'title_not_found' };
  const sub = t.subcategories;
  const [siblings, topic, facts] = await Promise.all([
    db()
      .from('article_titles')
      .select('title')
      .eq('subcategory_id', t.subcategory_id)
      .neq('id', t.id)
      .order('sort_order')
      .limit(MAX_SIBLINGS)
      .then(unwrap),
    sub.topic_key
      ? db()
          .from('taxonomy_topics')
          .select('topic_key, discipline, sensitive')
          .eq('topic_key', sub.topic_key)
          .maybeSingle()
          .then(unwrap)
      : null,
    lookUp ? findFacts({ title: t.title, subcategory: sub.name_en }) : null,
  ]);
  const discipline = topic?.discipline ?? 'general';
  return {
    status: 'ready',
    ctx: { t, sub, topic, discipline },
    systemPrompt: gen.SYSTEM_PROMPT,
    responseSchema: catalogArticleResponseSchema,
    userContent: gen.buildUserContent({
      title: t.title,
      category: sub.categories.name_en,
      subcategory: sub.name_en,
      description: sub.description,
      format: t.format,
      angle: t.angle,
      discipline,
      siblings: siblings.map((s) => s.title),
      words: words ?? (await defaultWordRange()),
      facts: facts?.text ?? null,
    }),
  };
}

/** Save a model's (already zod-checked) article for the title in ctx; a refusal saves nothing. */
export async function saveGeneratedArticle(ctx, a, meta) {
  if (a.insufficient_theory) return { status: 'insufficient_theory', reason: 'insufficient_theory' };
  return saveCatalogArticle({
    title: ctx.t,
    sub: ctx.sub,
    topic: ctx.topic,
    discipline: ctx.discipline,
    article: a,
    meta: { prompt_version: gen.PROMPT_VERSION, ...meta },
  });
}

/**
 * Save the English article of one catalog title (written by Gemini or by an admin) and mark the title done.
 * The `articles` trigger mirrors it into articles_library for the feed (needs the title in topic_lesson_titles).
 * @returns {Promise<{ status: 'created'|'exists', articleId?: string }>}
 */
export async function saveCatalogArticle({ title: t, sub, topic, discipline, article: a, meta }) {
  // DECISION (Dec 2026, admin choice 1-a): catalog articles in sensitive subjects (health, mental health, law,
  // safety, finance, or a sub category marked sensitive) wait in the review queue as drafts; all other catalog
  // articles are published at once (44,722 titles cannot all be reviewed by hand).
  const review = isSensitive({ subSensitive: sub.sensitive, topic, discipline });
  const row = {
    title_id: t.id,
    category_id: sub.category_id,
    subcategory_id: sub.id,
    slug: `${slugify(t.title) || 'article'}-${slugify(titleKeyOf(t, sub.code))}`,
    title: t.title, // the planned title, exactly
    summary: a.summary,
    body_md: a.body_md,
    tags: [
      ...new Set((a.tags ?? []).map((x) => String(x).trim().toLowerCase()).filter((x) => x.length > 1)),
    ].slice(0, 6),
    format: t.format ?? null,
    theory_name: a.theory_name,
    // DECISION: the taxonomy's discipline is authoritative (it drives the review rule), not the model's.
    discipline,
    source_refs: a.source_refs,
    confidence: a.confidence,
    quiz: a.quiz?.length ? a.quiz : null, // none since prompt v2.4 (no quiz / action under articles)
    action_step: a.action_step || null,
    dimension_tags: [...new Set(a.dimension_tags)],
    // Photo studio (0033): the photo description written with the article; null = written later by the photo worker.
    image_prompt: a.image_prompt || null,
    // 0035: the photo style the description was written for (AI: the default 'blend'; typed by an admin: 'manual').
    ...(a.image_prompt ? { image_prompt_style: meta?.model === 'manual' ? 'manual' : 'blend' } : {}),
    status: review ? 'draft' : 'published',
    ...meta,
  };
  let { data, error } = await db().from('articles').insert(row).select('id').single();
  if (error && /image_prompt_style/.test(error.message ?? '')) {
    // Migration 0035 not applied yet: save the article without the style (the photo worker writes it again later).
    delete row.image_prompt_style;
    ({ data, error } = await db().from('articles').insert(row).select('id').single());
  }
  if (error?.code === '23505' && /slug/.test(error.message ?? '')) {
    ({ data, error } = await db()
      .from('articles')
      .insert({ ...row, slug: `${row.slug}-${t.id.slice(0, 8)}` })
      .select('id')
      .single());
  }
  if (error?.code === '23505') return { status: 'exists' };
  if (error) throw error;
  await db()
    .from('article_titles')
    .update({ status: 'done', article_id: data.id, error: null })
    .eq('id', t.id)
    .then(unwrap);
  return { status: 'created', articleId: data.id };
}

/**
 * Translate one catalog article into a language (published or draft master; the translation gets the master's
 * status and follows its review). Theory name and sources stay on the master; quiz answers are copied from it.
 */
export async function translateCatalogArticle(
  articleId,
  lang,
  { userId = null, jobId = null, model = null } = {},
) {
  const usage = newUsage();
  const negKey = `tr|${articleId}|${lang}`;
  if (!jobId && isNegative(negKey)) return { status: 'skipped', usage };
  const out = await withLock(negKey, async () => {
    const req = await buildTranslateRequest(articleId, lang);
    if (req.status !== 'ready') return req;
    // DECISION: translation uses the fast chat model unless the admin picked another one for the job.
    const useModel = model || getConfig().GEMINI_MODEL_CHAT;
    const result = await generateJson({
      purpose: 'translation',
      model: useModel,
      systemPrompt: req.systemPrompt,
      userContent: req.userContent,
      responseSchema: req.responseSchema,
      zodSchema: translationZod,
      timeoutMs: 45_000,
      userId,
      jobId,
      promptVersion: tr.PROMPT_VERSION,
      onUsage: addUsage(usage),
    });
    if (!result.ok) return { status: 'failed', reason: result.reason, errorStatus: result.status ?? null };
    return saveTranslation(req.ctx, result.data, {
      model: result.model ?? useModel,
      input_tokens: usage.input,
      output_tokens: usage.output,
      cost_usd: usage.cost,
      ...(jobId ? { generation_job_id: jobId } : {}),
    });
  });
  if (!jobId && out.status === 'failed') negative.set(negKey, Date.now() + NEGATIVE_TTL_MS);
  return { ...out, usage };
}

/** The translation prompt for one article + language (shared by the direct call and Claude batch jobs). */
export async function buildTranslateRequest(articleId, lang) {
  const [article, existing, languages] = await Promise.all([
    db()
      .from('articles')
      .select('id, title, summary, body_md, quiz, action_step, status')
      .eq('id', articleId)
      .maybeSingle()
      .then(unwrap),
    db()
      .from('article_translations')
      .select('id')
      .eq('article_id', articleId)
      .eq('lang_code', lang)
      .maybeSingle()
      .then(unwrap),
    getLanguages(),
  ]);
  if (existing) return { status: 'exists', translationId: existing.id };
  if (!article || !['published', 'draft'].includes(article.status))
    return { status: 'invalid', reason: 'article_not_found' };
  const languageName = languages.find((l) => l.code === lang && l.code !== 'en')?.english_name;
  if (!languageName) return { status: 'invalid', reason: 'bad_language' };
  return {
    status: 'ready',
    ctx: { article, lang },
    systemPrompt: tr.SYSTEM_PROMPT,
    userContent: tr.buildUserContent({ article, languageName }),
    responseSchema: translationResponseSchema,
  };
}

/** Save a model's (already zod-checked) translation; the quiz must keep the master's shape. */
export async function saveTranslation({ article, lang }, t, meta) {
  const masterQuiz = article.quiz ?? [];
  const quizOk =
    t.quiz.length === masterQuiz.length &&
    t.quiz.every((q, i) => q.options.length === masterQuiz[i].options.length);
  if (!quizOk) {
    logger.warn({ articleId: article.id, lang }, 'catalog translation discarded: quiz shape differs');
    return { status: 'failed', reason: 'quiz_mismatch' };
  }
  const { data, error } = await db()
    .from('article_translations')
    .insert({
      article_id: article.id,
      lang_code: lang,
      title: t.title,
      summary: t.summary,
      body_md: t.body_md,
      quiz: t.quiz.map((q, i) => ({ ...q, answer_index: masterQuiz[i].answer_index })),
      action_step: t.action_step || article.action_step,
      // A translation of a published master is published (Section 2C); of a draft, it waits with it.
      status: article.status,
      machine_translated: true,
      prompt_version: tr.PROMPT_VERSION,
      ...meta,
    })
    .select('id')
    .single();
  if (error?.code === '23505') return { status: 'exists' };
  if (error) throw error;
  return { status: 'created', translationId: data.id };
}
