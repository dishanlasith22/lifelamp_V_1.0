// Content studio v2 (admin): generate one English article per catalog title, translate them, and track it all.
// Jobs are stored in Postgres (generation_jobs + generation_job_items) and run by studioWorker.js.
import { z } from 'zod';
import { db } from '../../db.js';
import { logger } from '../../logger.js';
import { getConfig } from '../../config.js';
import { AppError, unwrap } from '../../utils/errors.js';
import { selectAll } from '../../utils/selectAll.js';
import { logAudit } from '../auditService.js';
import { estimateCost } from '../aiUsageService.js';
import { getLanguages } from '../lookupService.js';
import { kickStudioWorker } from './studioWorker.js';
import {
  clearCatalogNegativeCache,
  defaultWordRange,
  generateCatalogArticle,
  saveCatalogArticle,
} from '../catalogArticleService.js';
import { DIMENSIONS, quizItem } from '../schemas/article.js';
import * as gen from '../prompts/articleGenerate.v2.js';
import { BATCH_PRICE_FACTOR, cancelClaudeBatch, isClaudeModel } from '../claudeClient.js';
import * as tr from '../prompts/articleTranslate.v2.js';

const uuid = z.string().uuid();
const lang = z.string().regex(/^[a-z]{2,3}$/);
export const MAX_JOB_ITEMS = 2000;
const MAX_LIST = 5000;
const MAX_SUBS = 300;

const JOB_COLS =
  'id, type, status, lang_code, model, concurrency, words_min, words_max, total, done, created_count, ' +
  'skipped_count, failed_count, current_item, est_cost_usd, cost_usd, input_tokens, output_tokens, ' +
  'paused_reason, error, batch, batch_status, batch_submitted_at, started_at, run_started_at, run_base_done, finished_at, created_at, updated_at, ' +
  'creator:users!generation_jobs_created_by_fkey(pi_username)';

/**
 * Models the admin may pick: the Claude models (only when ANTHROPIC_API_KEY is set; Haiku first),
 * then GEMINI_STUDIO_MODELS, else the Gemini article + chat models.
 */
export function studioModels() {
  const c = getConfig();
  const gemini = c.GEMINI_STUDIO_MODELS?.length
    ? c.GEMINI_STUDIO_MODELS
    : [c.GEMINI_MODEL_ARTICLE, c.GEMINI_MODEL_CHAT];
  return [...new Set([...(c.claudeStudioModels ?? []), ...gemini].filter(Boolean))];
}
const MODEL_NAMES = {
  'claude-haiku-5-5': 'Claude Haiku 5.5',
  'claude-sonnet-5-5': 'Claude Sonnet 5.5',
};
/** "Claude Haiku 5.5 · claude-haiku-5-5" for the picker; other ids are shown as they are. */
const modelLabel = (m) => (MODEL_NAMES[m] ? `${MODEL_NAMES[m]} · ${m}` : m);
// DECISION: both writing and translating default to the article model (Claude Haiku 5.5 when set up);
// without Claude, translations keep the fast Gemini chat model as before.
export const defaultModel = (type) => {
  const c = getConfig();
  const list = studioModels();
  if (type === 'translate' && !c.claudeStudioModels?.length && list.includes(c.GEMINI_MODEL_CHAT))
    return c.GEMINI_MODEL_CHAT;
  return list.includes(c.articleModel) ? c.articleModel : list[0];
};

const rpc = async (name, args) => {
  const { data, error } = await db().rpc(name, args);
  if (error) {
    const m = /(BAD_LANGUAGE|JOB_NOT_ACTIVE|JOB_NOT_FOUND|JOB_ACTIVE)/.exec(error.message ?? '');
    if (m) {
      const status = m[1] === 'JOB_NOT_FOUND' ? 404 : m[1] === 'BAD_LANGUAGE' ? 400 : 409;
      throw new AppError(status, m[1], m[1].replace(/_/g, ' ').toLowerCase());
    }
    throw error;
  }
  return data;
};

// ---------------------------------------------------------------------------
// Options, counts and lists
// ---------------------------------------------------------------------------
export async function options() {
  const [languages, categories, pricing, words] = await Promise.all([
    getLanguages(),
    rpc('studio_category_counts', {}),
    db().from('ai_model_pricing').select('model').then(unwrap),
    defaultWordRange(),
  ]);
  const priced = new Set(pricing.map((p) => p.model));
  return {
    // batch: the model can run as a half-price Claude Message Batch (results within 24 h).
    models: studioModels().map((m) => ({
      id: m,
      label: modelLabel(m),
      priced: priced.has(m),
      batch: isClaudeModel(m),
    })),
    defaultModels: { generate: defaultModel('generate'), translate: defaultModel('translate') },
    languages: languages
      .filter((l) => l.code !== 'en')
      .map((l) => ({ code: l.code, name: l.english_name, native: l.native_name })),
    categories,
    maxJobItems: MAX_JOB_ITEMS,
    defaultWords: words, // admin setting article_word_range
  };
}

export async function subcategories(categoryId, language) {
  return {
    subcategories: await rpc('studio_subcategory_counts', {
      p_category: uuid.parse(categoryId),
      p_lang: language ? lang.parse(language) : null,
    }),
  };
}

const idList = (v) =>
  z
    .array(uuid)
    .min(1)
    .max(MAX_SUBS)
    .parse(
      String(v ?? '')
        .split(',')
        .filter(Boolean),
    );

const TITLE_FILTERS = {
  pending: ['pending'],
  failed: ['failed'],
  done: ['done'],
  queued: ['queued', 'generating'],
};

/** Titles of the chosen sub categories (default: not generated yet). */
export async function titles(query) {
  const subIds = idList(query.subcategoryIds);
  const status = z.enum(['pending', 'failed', 'done', 'queued', 'all']).catch('pending').parse(query.status);
  const [subs, rows] = await Promise.all([
    db().from('subcategories').select('id, code, sort_order').in('id', subIds).then(unwrap),
    selectAll(() => {
      let q = db()
        .from('article_titles')
        .select('id, subcategory_id, title, sort_order, key, format, status, error, article_id')
        .in('subcategory_id', subIds);
      if (status !== 'all') q = q.in('status', TITLE_FILTERS[status]);
      return q.order('subcategory_id').order('sort_order');
    }),
  ]);
  const subOrder = new Map(subs.map((s) => [s.id, s]));
  rows.sort(
    (a, b) =>
      subOrder.get(a.subcategory_id).sort_order - subOrder.get(b.subcategory_id).sort_order ||
      a.sort_order - b.sort_order,
  );
  return {
    titles: rows.slice(0, MAX_LIST).map((r) => ({ ...r, sub_code: subOrder.get(r.subcategory_id)?.code })),
    truncated: rows.length > MAX_LIST,
  };
}

/** English articles of the chosen sub categories and whether they exist in `lang` (default: missing only). */
export async function translatable(query) {
  const subIds = idList(query.subcategoryIds);
  const language = lang.parse(query.lang);
  const show = z.enum(['missing', 'translated', 'all']).catch('missing').parse(query.show);
  const [subs, articles] = await Promise.all([
    db().from('subcategories').select('id, code, sort_order').in('id', subIds).then(unwrap),
    selectAll(() =>
      db()
        .from('articles')
        .select(
          'id, subcategory_id, title, status, title_id, article_titles!articles_title_id_fkey(sort_order)',
        )
        .in('subcategory_id', subIds)
        .in('status', ['published', 'draft'])
        .order('id'),
    ),
  ]);
  const ids = articles.map((a) => a.id);
  const done = new Map();
  for (let i = 0; i < ids.length; i += 300) {
    const rows = unwrap(
      await db()
        .from('article_translations')
        .select('article_id, status')
        .eq('lang_code', language)
        .in('article_id', ids.slice(i, i + 300)),
    );
    for (const r of rows) done.set(r.article_id, r.status);
  }
  const subOrder = new Map(subs.map((s) => [s.id, s]));
  const list = articles
    .map((a) => ({
      id: a.id,
      subcategory_id: a.subcategory_id,
      sub_code: subOrder.get(a.subcategory_id)?.code,
      title: a.title,
      status: a.status,
      sort_order: a.article_titles?.sort_order ?? 0,
      translation: done.get(a.id) ?? null,
    }))
    .filter((a) => (show === 'all' ? true : show === 'missing' ? !a.translation : Boolean(a.translation)))
    .sort(
      (a, b) =>
        subOrder.get(a.subcategory_id).sort_order - subOrder.get(b.subcategory_id).sort_order ||
        a.sort_order - b.sort_order,
    );
  return { articles: list.slice(0, MAX_LIST), truncated: list.length > MAX_LIST };
}

// ---------------------------------------------------------------------------
// Cost estimate: average tokens of earlier v2 calls of the same kind (or a conservative default) × price.
// ---------------------------------------------------------------------------
const DEFAULT_TOKENS = { generate: { input: 1900, output: 1800 }, translate: { input: 2000, output: 2600 } };
const SECONDS_PER_ITEM = { generate: 12, translate: 10 };

export async function estimate({ type, model, count, batch = false }) {
  const purpose = type === 'generate' ? 'article' : 'translation';
  const version = type === 'generate' ? gen.PROMPT_VERSION : tr.PROMPT_VERSION;
  const rows = unwrap(
    await db()
      .from('ai_call_log')
      .select('input_tokens, output_tokens')
      .eq('purpose', purpose)
      .eq('prompt_version', version)
      .eq('success', true)
      .not('output_tokens', 'is', null)
      .order('created_at', { ascending: false })
      .limit(200),
  );
  const avg = rows.length
    ? {
        input: Math.round(rows.reduce((s, r) => s + (r.input_tokens ?? 0), 0) / rows.length),
        output: Math.round(rows.reduce((s, r) => s + (r.output_tokens ?? 0), 0) / rows.length),
      }
    : DEFAULT_TOKENS[type];
  const full = await estimateCost(model, avg.input, avg.output);
  const per = full == null ? null : batch ? full * BATCH_PRICE_FACTOR : full;
  return {
    perItemUsd: per,
    totalUsd: per == null ? null : Number((per * count).toFixed(4)),
    avgTokens: avg,
    fromHistory: rows.length,
  };
}

export async function estimateFor(body) {
  const p = z
    .object({
      type: z.enum(['generate', 'translate']),
      model: z.string().min(1).optional(),
      count: z.number().int().min(0).max(MAX_JOB_ITEMS),
      concurrency: z.number().int().min(1).max(10).default(2),
      batch: z.boolean().default(false),
    })
    .parse(body);
  const model = p.model ?? defaultModel(p.type);
  if (!studioModels().includes(model)) throw new AppError(400, 'BAD_MODEL', 'This model is not allowed');
  const batch = p.batch && isClaudeModel(model);
  const e = await estimate({ type: p.type, model, count: p.count, batch });
  return {
    ...e,
    model,
    count: p.count,
    batch,
    // A batch usually ends within 1 hour (at most 24 h), whatever its size.
    minutes: batch ? 60 : Math.ceil((p.count * SECONDS_PER_ITEM[p.type]) / p.concurrency / 60),
  };
}

// ---------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------
const jobBody = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('generate'),
      titleIds: z.array(uuid).min(1).max(MAX_JOB_ITEMS),
      model: z.string().min(1).optional(),
      concurrency: z.number().int().min(1).max(10).default(2),
      wordsMin: z.number().int().min(80).max(800).default(400),
      wordsMax: z.number().int().min(80).max(800).default(600),
      batch: z.boolean().default(false),
    })
    .strict()
    .refine((p) => p.wordsMax >= p.wordsMin + 20, {
      message: 'Word range must be at least 20 words wide',
      path: ['wordsMax'],
    }),
  z
    .object({
      type: z.literal('translate'),
      lang,
      articleIds: z.array(uuid).min(1).max(MAX_JOB_ITEMS),
      model: z.string().min(1).optional(),
      concurrency: z.number().int().min(1).max(10).default(2),
      batch: z.boolean().default(false),
    })
    .strict(),
]);

export async function createJob(actor, body) {
  const p = jobBody.parse(body);
  const model = p.model ?? defaultModel(p.type);
  if (!studioModels().includes(model)) throw new AppError(400, 'BAD_MODEL', 'This model is not allowed');
  if (p.batch && !isClaudeModel(model))
    throw new AppError(400, 'BATCH_NOT_SUPPORTED', 'Batch (half price) works only with Claude models');
  const ids = p.type === 'generate' ? p.titleIds : p.articleIds;
  const est = await estimate({ type: p.type, model, count: ids.length, batch: p.batch });
  const r =
    p.type === 'generate'
      ? await rpc('studio_create_generate_job', {
          p_actor: actor.id,
          p_title_ids: ids,
          p_model: model,
          p_concurrency: p.concurrency,
          p_words_min: p.wordsMin,
          p_words_max: p.wordsMax,
          p_est: est.totalUsd,
          p_batch: p.batch,
        })
      : await rpc('studio_create_translate_job', {
          p_actor: actor.id,
          p_lang: p.lang,
          p_article_ids: ids,
          p_model: model,
          p_concurrency: p.concurrency,
          p_est: est.totalUsd,
          p_batch: p.batch,
        });
  if (!r.job_id) {
    throw new AppError(409, 'NOTHING_TO_DO', 'All selected items are already done or queued in another job.');
  }
  // The estimate was for everything selected; store it for what was actually queued.
  if (est.perItemUsd != null)
    await db()
      .from('generation_jobs')
      .update({ est_cost_usd: Number((est.perItemUsd * r.total).toFixed(6)) })
      .eq('id', r.job_id)
      .then(unwrap);
  await logAudit(actor.id, `studio.${p.type}_job_create`, 'generation_job', r.job_id, {
    items: r.total,
    skipped: r.skipped,
    model,
    concurrency: p.concurrency,
    batch: p.batch,
    ...(p.type === 'translate' ? { lang: p.lang } : { words: [p.wordsMin, p.wordsMax] }),
  });
  kickStudioWorker();
  return { jobId: r.job_id, total: r.total, skipped: r.skipped };
}

export async function listJobs() {
  return {
    jobs: unwrap(
      await db()
        .from('generation_jobs')
        .select(JOB_COLS)
        .in('type', ['generate', 'translate'])
        .order('created_at', { ascending: false })
        .limit(30),
    ),
  };
}

async function loadJob(id) {
  const j = unwrap(
    await db()
      .from('generation_jobs')
      .select(JOB_COLS)
      .eq('id', uuid.parse(id))
      .in('type', ['generate', 'translate'])
      .maybeSingle(),
  );
  if (!j) throw new AppError(404, 'NOT_FOUND', 'Job not found');
  return j;
}

/** One job with its failed items and the latest saved ones (to preview). */
export async function getJob(id) {
  const job = await loadJob(id);
  const itemCols =
    'id, position, status, error, attempts, result_id, title_id, article_id, cost_usd, input_tokens, output_tokens, ' +
    'finished_at, article_titles(title, key), articles(title)';
  const [failed, recent] = await Promise.all([
    db()
      .from('generation_job_items')
      .select(itemCols)
      .eq('job_id', job.id)
      .eq('status', 'failed')
      .order('position')
      .limit(200)
      .then(unwrap),
    db()
      .from('generation_job_items')
      .select(itemCols)
      .eq('job_id', job.id)
      .eq('status', 'done')
      .order('finished_at', { ascending: false })
      .limit(20)
      .then(unwrap),
  ]);
  const label = (i) => i.article_titles?.title ?? i.articles?.title ?? '';
  const slim = (i) => ({
    id: i.id,
    position: i.position,
    status: i.status,
    error: i.error,
    attempts: i.attempts,
    resultId: i.result_id,
    title: label(i),
    key: i.article_titles?.key ?? null,
    costUsd: i.cost_usd,
    tokens: (i.input_tokens ?? 0) + (i.output_tokens ?? 0),
  });
  return { job, failed: failed.map(slim), recent: recent.map(slim) };
}

export const PAUSED_BY_ADMIN = 'Paused by an admin';

export async function pauseJob(actor, id) {
  const j = await loadJob(id);
  if (!['queued', 'running'].includes(j.status))
    throw new AppError(409, 'JOB_NOT_ACTIVE', 'Job is not running');
  unwrap(
    await db()
      .from('generation_jobs')
      .update({ status: 'paused', paused_reason: PAUSED_BY_ADMIN, current_item: null })
      .eq('id', j.id)
      .in('status', ['queued', 'running']),
  );
  await logAudit(actor.id, 'studio.job_pause', 'generation_job', j.id, null);
  return loadJob(id);
}

export async function resumeJob(actor, id) {
  const j = await loadJob(id);
  if (j.status !== 'paused') throw new AppError(409, 'JOB_NOT_PAUSED', 'Only a paused job can be resumed');
  unwrap(
    await db()
      .from('generation_jobs')
      .update({ status: 'queued', paused_reason: null })
      .eq('id', j.id)
      .eq('status', 'paused'),
  );
  await logAudit(actor.id, 'studio.job_resume', 'generation_job', j.id, null);
  kickStudioWorker();
  return loadJob(id);
}

export async function cancelJob(actor, id) {
  const j = await loadJob(id);
  const r = await rpc('studio_cancel_job', { p_job: j.id });
  if (r.batch_id) {
    // Stop the batch at Anthropic too; results already written are billed but not saved.
    try {
      await cancelClaudeBatch(r.batch_id);
    } catch (err) {
      logger.warn({ status: err?.status, batch: r.batch_id }, 'could not cancel the Claude batch');
    }
  }
  await logAudit(actor.id, 'studio.job_cancel', 'generation_job', j.id, r);
  return loadJob(id);
}

export async function retryFailed(actor, id) {
  const j = await loadJob(id);
  const r = await rpc('studio_retry_failed', { p_job: j.id });
  await logAudit(actor.id, 'studio.job_retry_failed', 'generation_job', j.id, r);
  if (r.retried) kickStudioWorker();
  return { ...r, job: await loadJob(id) };
}

/** Preview one catalog article and the languages it exists in. */
export async function getArticle(id) {
  const a = unwrap(await db().from('articles').select('*').eq('id', uuid.parse(id)).maybeSingle());
  if (!a) {
    const t = unwrap(
      await db().from('article_translations').select('*').eq('id', uuid.parse(id)).maybeSingle(),
    );
    if (!t) throw new AppError(404, 'NOT_FOUND', 'Article not found');
    return { translation: t, article: await getArticle(t.article_id).then((x) => x.article) };
  }
  const translations = unwrap(
    await db().from('article_translations').select('id, lang_code, status, title').eq('article_id', a.id),
  );
  return { article: a, translations };
}

export async function dashboard() {
  const [totals, categories, jobs] = await Promise.all([
    rpc('studio_totals', {}),
    rpc('studio_category_counts', {}),
    listJobs(),
  ]);
  return { totals, categories, jobs: jobs.jobs.slice(0, 15) };
}

// ---------------------------------------------------------------------------
// JSON plan import (article-plans/category-XX.json): adds or updates the category, its sub categories and
// titles, then returns the ids of the titles still to generate so the Generate tab can select them.
// ---------------------------------------------------------------------------
const planArticle = z
  .object({
    key: z.string().trim().max(40).optional(),
    index: z.number().int().min(1).max(10_000),
    title: z.string().trim().min(3).max(300),
    angle: z.string().trim().max(500).optional().nullable(),
    format: z.string().trim().max(40).optional().nullable(),
  })
  .passthrough();
const planSub = z
  .object({
    code: z
      .string()
      .trim()
      .regex(/^\d{1,3}\.\d{1,3}$/),
    slug: z.string().trim().max(120).optional(),
    name_en: z.string().trim().min(2).max(200),
    name_si: z.string().trim().max(200).optional().nullable(),
    description: z.string().trim().max(500).optional().nullable(),
    sensitive: z.boolean().optional(),
    articles: z.array(planArticle).max(500),
  })
  .passthrough();
export const planSchema = z
  .object({
    category: z
      .object({
        no: z.number().int().min(1).max(999),
        slug: z.string().trim().max(120).optional(),
        name_en: z.string().trim().min(2).max(200),
        name_si: z.string().trim().max(200).optional().nullable(),
      })
      .passthrough(),
    subcategories: z.array(planSub).min(1).max(200),
  })
  .passthrough();

export async function importPlan(actor, body) {
  const plan = planSchema.parse(body?.plan);
  const code = String(plan.category.no).padStart(2, '0');
  const prefix = `${plan.category.no}.`;
  const badSub = plan.subcategories.find((s) => !s.code.startsWith(prefix));
  if (badSub)
    throw new AppError(400, 'BAD_PLAN', `Sub category ${badSub.code} does not belong to category ${code}`);

  let cat = unwrap(await db().from('categories').select('id').eq('code', code).maybeSingle());
  let newRows = false;
  const catPatch = {
    slug: plan.category.slug ?? null,
    name_en: plan.category.name_en,
    ...(plan.category.name_si ? { name_si: plan.category.name_si } : {}),
  };
  if (cat) unwrap(await db().from('categories').update(catPatch).eq('id', cat.id));
  else {
    cat = unwrap(
      await db()
        .from('categories')
        .insert({ code, sort_order: plan.category.no, ...catPatch })
        .select('id')
        .single(),
    );
    newRows = true;
  }

  const existingSubs = unwrap(await db().from('subcategories').select('id, code').eq('category_id', cat.id));
  const subId = new Map(existingSubs.map((s) => [s.code, s.id]));
  for (const s of plan.subcategories) {
    const patch = {
      category_id: cat.id,
      slug: s.slug ?? null,
      name_en: s.name_en,
      ...(s.name_si ? { name_si: s.name_si } : {}),
      description: s.description ?? null,
      sensitive: Boolean(s.sensitive),
    };
    if (subId.has(s.code)) {
      unwrap(await db().from('subcategories').update(patch).eq('id', subId.get(s.code)));
    } else {
      const row = unwrap(
        await db()
          .from('subcategories')
          .insert({ code: s.code, sort_order: Number(s.code.split('.')[1]), ...patch })
          .select('id')
          .single(),
      );
      subId.set(s.code, row.id);
      newRows = true;
    }
  }

  const ids = [...subId.values()];
  const existing = await selectAll(() =>
    db()
      .from('article_titles')
      .select('id, subcategory_id, sort_order, title, key, format, angle, status, article_id')
      .in('subcategory_id', ids)
      .order('id'),
  );
  const byPos = new Map(existing.map((t) => [`${t.subcategory_id}|${t.sort_order}`, t]));
  const counts = { inserted: 0, updated: 0, unchanged: 0 };
  const conflicts = [];
  const inserts = [];
  let titlesChanged = false;
  for (const s of plan.subcategories) {
    const sid = subId.get(s.code);
    for (const a of s.articles) {
      const meta = { key: a.key ?? null, format: a.format || null, angle: a.angle || null };
      const cur = byPos.get(`${sid}|${a.index}`);
      if (!cur) {
        inserts.push({ subcategory_id: sid, sort_order: a.index, title: a.title, ...meta });
        continue;
      }
      const sameTitle = cur.title === a.title;
      const sameMeta = cur.key === meta.key && cur.format === meta.format && cur.angle === meta.angle;
      if (sameTitle && sameMeta) {
        counts.unchanged++;
        continue;
      }
      const locked = cur.article_id || ['done', 'queued', 'generating'].includes(cur.status);
      if (!sameTitle && locked) {
        // DECISION: a title that already has (or is getting) an article is never renamed by an import.
        conflicts.push({ key: a.key ?? `${s.code}-${a.index}`, current: cur.title, file: a.title });
        if (!sameMeta) unwrap(await db().from('article_titles').update(meta).eq('id', cur.id));
        continue;
      }
      unwrap(
        await db()
          .from('article_titles')
          .update({ title: a.title, ...meta })
          .eq('id', cur.id),
      );
      counts.updated++;
      if (!sameTitle) titlesChanged = true;
    }
  }
  for (let i = 0; i < inserts.length; i += 500) {
    unwrap(
      await db()
        .from('article_titles')
        .insert(inserts.slice(i, i + 500)),
    );
  }
  counts.inserted = inserts.length;

  // New sub categories / titles must reach the app catalog and the lesson plans (0014 / 0015).
  if (newRows) await rpc('sync_title_catalog', {});
  if (newRows || inserts.length || titlesChanged) await rpc('sync_topic_lesson_titles', {});

  const all = await selectAll(() =>
    db()
      .from('article_titles')
      .select('id, subcategory_id, sort_order, status')
      .in('subcategory_id', ids)
      .order('id'),
  );
  const inFile = new Set(
    plan.subcategories.flatMap((s) => s.articles.map((a) => `${subId.get(s.code)}|${a.index}`)),
  );
  const subOrder = new Map(plan.subcategories.map((s, i) => [subId.get(s.code), i]));
  const todo = all
    .filter(
      (t) => inFile.has(`${t.subcategory_id}|${t.sort_order}`) && ['pending', 'failed'].includes(t.status),
    )
    .sort(
      (a, b) =>
        subOrder.get(a.subcategory_id) - subOrder.get(b.subcategory_id) || a.sort_order - b.sort_order,
    );

  await logAudit(actor.id, 'studio.plan_import', 'category', cat.id, {
    code,
    ...counts,
    conflicts: conflicts.length,
  });
  return {
    categoryId: cat.id,
    code,
    subcategories: plan.subcategories.length,
    ...counts,
    conflicts: conflicts.slice(0, 50),
    conflictCount: conflicts.length,
    titleIds: todo.map((t) => t.id),
    subcategoryIds: [...new Set(todo.map((t) => t.subcategory_id))],
  };
}

const addTitlesSchema = z
  .object({
    titles: z.array(z.string().trim().min(3).max(200)).min(1).max(500),
    format: z
      .string()
      .trim()
      .max(40)
      .regex(/^[a-z0-9-]*$/)
      .optional(),
  })
  .strict();

/**
 * Add titles to a sub category by hand (one per line in the studio). New titles go to the end,
 * get keys like "1.26-007" and status pending; titles already in the sub category (same text,
 * case ignored) are skipped. The feed's lesson plan is refreshed afterwards.
 */
export async function addTitles(actor, subcategoryId, body) {
  if (!z.string().uuid().safeParse(subcategoryId).success) throw new AppError(404, 'NOT_FOUND', 'Not found');
  const p = addTitlesSchema.parse(body ?? {});
  const sub = unwrap(
    await db().from('subcategories').select('id, code, category_id').eq('id', subcategoryId).maybeSingle(),
  );
  if (!sub) throw new AppError(404, 'NOT_FOUND', 'Sub category not found');
  const existing = await selectAll(() =>
    db().from('article_titles').select('title, sort_order').eq('subcategory_id', sub.id).order('sort_order'),
  );
  const seen = new Set(existing.map((r) => r.title.trim().toLowerCase()));
  let next = existing.reduce((m, r) => Math.max(m, r.sort_order), 0);
  const rows = [];
  let skipped = 0;
  for (const raw of p.titles) {
    const title = raw.replace(/\s+/g, ' ');
    const k = title.toLowerCase();
    if (seen.has(k)) {
      skipped += 1;
      continue;
    }
    seen.add(k);
    next += 1;
    rows.push({
      subcategory_id: sub.id,
      title,
      sort_order: next,
      key: `${sub.code}-${String(next).padStart(3, '0')}`,
      format: p.format || null,
      status: 'pending',
    });
  }
  let ids = [];
  if (rows.length) {
    ids = unwrap(await db().from('article_titles').insert(rows).select('id')).map((r) => r.id);
    unwrap(await db().rpc('sync_topic_lesson_titles'));
  }
  await logAudit(actor.id, 'studio.titles_add', 'subcategory', sub.id, { added: rows.length, skipped });
  return { added: rows.length, skipped, titleIds: ids };
}

const manualArticle = z
  .object({
    summary: z.string().trim().min(10).max(400),
    body_md: z.string().trim().min(50).max(6000),
    theory_name: z.string().trim().min(3).max(160),
    source_refs: z
      .array(
        z
          .object({
            title: z.string().trim().min(2).max(200),
            author_or_org: z.string().trim().min(2).max(160),
            year: z.number().int().min(1500).max(2100).optional(),
            type: z.enum(['book', 'paper', 'guideline', 'law', 'textbook', 'other']).default('other'),
          })
          .strict(),
      )
      .min(1)
      .max(4),
    confidence: z.enum(['high', 'medium']).default('medium'),
    quiz: z.array(quizItem).max(3).default([]),
    action_step: z.string().trim().max(300).default(''),
    dimension_tags: z.array(z.enum(DIMENSIONS)).min(1).max(3),
    tags: z.array(z.string().trim().toLowerCase().min(2).max(40)).max(6).default([]),
    // Photo studio: optional English photo description; without one the photo worker writes it.
    image_prompt: z.string().trim().min(20).max(1200).optional(),
  })
  // Quiz and action step are optional: they are no longer shown under articles (admin decision, Dec 2026).
  .strict();

const createArticleSchema = z
  .object({
    categoryId: z.string().uuid(), // life_categories.id (Catalog tab)
    topicKey: z.string().min(1).max(80),
    title: z.string().trim().min(3).max(200),
    format: z
      .string()
      .trim()
      .max(40)
      .regex(/^[a-z0-9-]*$/)
      .optional(),
    mode: z.enum(['manual', 'ai']),
    article: z.unknown().optional(),
  })
  .strict();

/**
 * Catalog → Articles → Add article: one English article for a new (or not yet written) title of a
 * sub category. "manual": the admin wrote it (no Gemini call). "ai": Gemini writes it now, like the studio.
 * The title is added to the sub category, so the Content studio counts it; the feed gets it via the mirror.
 */
export async function createArticle(actor, body) {
  const p = createArticleSchema.parse(body ?? {});
  const manual = p.mode === 'manual' ? manualArticle.parse(p.article ?? {}) : null;
  const sub = unwrap(
    await db()
      .from('subcategories')
      .select('id, code, sensitive, category_id, topic_key, categories!inner(life_category_id)')
      .eq('topic_key', p.topicKey)
      .eq('categories.life_category_id', p.categoryId)
      .order('sort_order')
      .limit(1)
      .maybeSingle(),
  );
  if (!sub)
    throw new AppError(
      400,
      'NOT_IN_CATALOG',
      'This sub category is not in the title catalog. Add it with “+ New sub category” first.',
    );
  const title = p.title.replace(/\s+/g, ' ');
  const same = unwrap(
    await db()
      .from('article_titles')
      .select('id, title, key, sort_order, format, status, article_id')
      .eq('subcategory_id', sub.id)
      .ilike(
        'title',
        title.replace(/[%_\\]/g, (c) => `\\${c}`),
      )
      .limit(1)
      .maybeSingle(),
  );
  if (same?.article_id) throw new AppError(409, 'ARTICLE_EXISTS', 'This title already has an article.');
  if (same && ['queued', 'generating'].includes(same.status))
    throw new AppError(409, 'TITLE_BUSY', 'This title is being written by a studio job right now.');
  let titleId = same?.id;
  if (!titleId) {
    const added = await addTitles(actor, sub.id, {
      titles: [title],
      ...(p.format ? { format: p.format } : {}),
    });
    titleId = added.titleIds[0];
  }

  let r;
  if (manual) {
    const [t, topic] = await Promise.all([
      db()
        .from('article_titles')
        .select('id, title, key, sort_order, format')
        .eq('id', titleId)
        .single()
        .then(unwrap),
      db()
        .from('taxonomy_topics')
        .select('topic_key, discipline, sensitive')
        .eq('topic_key', sub.topic_key)
        .maybeSingle()
        .then(unwrap),
    ]);
    r = await saveCatalogArticle({
      title: t,
      sub,
      topic,
      discipline: topic?.discipline ?? 'general',
      article: manual,
      meta: { model: 'manual', prompt_version: 'manual' },
    });
  } else {
    clearCatalogNegativeCache(); // an admin asking again should get a fresh try
    r = await generateCatalogArticle(titleId, { userId: actor.id });
    if (r.status === 'insufficient_theory')
      throw new AppError(
        422,
        'AI_DECLINED',
        'The AI found no established source for this title. Write it by hand.',
      );
    if (r.status === 'locked')
      throw new AppError(409, 'TITLE_BUSY', 'This title is being written right now.');
    if (r.status === 'failed')
      throw new AppError(
        502,
        'AI_FAILED',
        r.errorStatus === 503 || r.errorStatus === 429
          ? 'Gemini is busy right now. The title was saved: try again later, or write the article by hand.'
          : 'The AI could not write this article. The title was saved: try again or write it by hand.',
      );
  }
  if (r.status === 'exists') throw new AppError(409, 'ARTICLE_EXISTS', 'This title already has an article.');
  if (r.status !== 'created') throw new AppError(500, 'NOT_SAVED', 'The article was not saved.');
  const saved = unwrap(await db().from('articles').select('id, status').eq('id', r.articleId).single());
  await logAudit(actor.id, 'catalog.article_create', 'article', saved.id, { mode: p.mode, titleId });
  return { articleId: saved.id, status: saved.status, titleId };
}
