// Content studio (admin): bulk article generation jobs with progress and cost, the AI content assistant,
// and importing new categories / topics. Every bulk article is saved as a DRAFT and needs a human review.
import { z } from 'zod';
import { db } from '../../db.js';
import { getConfig } from '../../config.js';
import { logger } from '../../logger.js';
import { AppError, unwrap } from '../../utils/errors.js';
import { selectAll } from '../../utils/selectAll.js';
import { logAudit } from '../auditService.js';
import { estimateCost } from '../aiUsageService.js';
import { AiUnavailableError, generateJson } from '../geminiService.js';
import { generateArticle, translateArticle } from '../articleGeneratorService.js';
import { getAgeGroups, getLanguages, clearLookupCache } from '../lookupService.js';
import { clearTaxonomyCache } from '../growthKeyService.js';
import { getSetting } from '../settingsService.js';
import { SENSITIVE_DISCIPLINES } from '../schemas/article.js';
import * as studio from '../prompts/contentStudio.v1.js';

const uuid = z.string().uuid();
const lang = z.string().regex(/^[a-z]{2,3}$/);
const KEY = /^[a-z][a-z0-9_]{1,59}$/;
export const MAX_STEPS = 600; // one job = at most this many Gemini calls (split bigger plans)
// Highest lesson number a job can ask for (title-catalog topics have up to ~70 planned lessons).
export const MAX_LESSON = 100;

export const jobParamsSchema = z
  .object({
    categoryIds: z.array(uuid).min(1).max(30),
    topicKeys: z.array(z.string().regex(KEY)).max(500).optional(),
    ageGroupIds: z.array(uuid).min(1).max(20),
    country: z
      .string()
      .regex(/^([A-Z]{2}|GLOBAL)$/)
      .default('GLOBAL'),
    language: lang.default('en'),
    translateTo: z.array(lang).max(19).default([]),
    lessonFrom: z.number().int().min(1).max(MAX_LESSON).default(1),
    lessonTo: z.number().int().min(1).max(MAX_LESSON).default(1),
    wordsMin: z.number().int().min(80).max(800).default(150),
    wordsMax: z.number().int().min(80).max(800).default(300),
  })
  .strict()
  .refine((p) => p.lessonTo >= p.lessonFrom, { message: 'lessonTo must be ≥ lessonFrom', path: ['lessonTo'] })
  .refine((p) => p.wordsMax >= p.wordsMin + 20, {
    message: 'Word range must be at least 20 words wide',
    path: ['wordsMax'],
  });

const keyOf = (topic, band, country, language, lesson) => `${topic}|${band}|${country}|${language}|${lesson}`;

/**
 * Plan a job from the database: the steps still missing (generations of masters, translations).
 * Topics depending on a country's laws are generated for the chosen country only (skipped for GLOBAL);
 * every other topic is generated once as GLOBAL content and reused in every country (Section 2C).
 */
export async function planJob(input) {
  const p = jobParamsSchema.parse(input);
  const [bandsAll, languages] = await Promise.all([getAgeGroups(), getLanguages()]);
  const codes = new Set(languages.map((l) => l.code));
  if (!codes.has(p.language)) throw new AppError(400, 'BAD_LANGUAGE', 'Unknown or inactive language');
  const translateTo = [...new Set(p.translateTo.filter((l) => l !== p.language))];
  if (translateTo.some((l) => !codes.has(l)))
    throw new AppError(400, 'BAD_LANGUAGE', 'Unknown or inactive language');
  if (p.country !== 'GLOBAL') {
    const c = unwrap(await db().from('countries').select('code').eq('code', p.country).maybeSingle());
    if (!c) throw new AppError(400, 'BAD_COUNTRY', 'Unknown country');
  }
  const bands = bandsAll.filter((b) => p.ageGroupIds.includes(b.id));
  if (!bands.length) throw new AppError(400, 'BAD_AGE_GROUP', 'Pick at least one active age band');

  const links = await selectAll(() =>
    db()
      .from('category_topics')
      .select(
        'category_id, sort_order, taxonomy_topics!inner(topic_key, labels, active, country_sensitive, min_age, planned_lessons)',
      )
      .in('category_id', p.categoryIds)
      .eq('active', true)
      .order('sort_order')
      .order('category_id')
      .order('topic_key'),
  );
  const topics = [];
  const seen = new Set();
  for (const l of links) {
    const t = l.taxonomy_topics;
    if (!t.active || seen.has(t.topic_key)) continue;
    if (p.topicKeys?.length && !p.topicKeys.includes(t.topic_key)) continue;
    seen.add(t.topic_key);
    topics.push(t);
  }

  const languagesNeeded = [p.language, ...translateTo];
  const countries = p.country === 'GLOBAL' ? ['GLOBAL'] : ['GLOBAL', p.country];
  const existing = topics.length
    ? await selectAll(() =>
        db()
          .from('articles_library')
          .select('id, topic_key, age_group_id, country, language, lesson_index, status')
          .in(
            'topic_key',
            topics.map((t) => t.topic_key),
          )
          .in(
            'age_group_id',
            bands.map((b) => b.id),
          )
          .in('country', countries)
          .in('language', languagesNeeded)
          .eq('life_situation', 'any')
          .gte('lesson_index', p.lessonFrom)
          .lte('lesson_index', p.lessonTo)
          .is('deleted_at', null)
          .order('id'),
      )
    : [];
  const have = new Map(
    existing.map((e) => [keyOf(e.topic_key, e.age_group_id, e.country, e.language, e.lesson_index), e]),
  );

  const steps = [];
  let existingCount = 0;
  let countryOnly = 0;
  let beyondPlan = 0;
  // Order: topic → band → lesson, so lesson N+1 is written after lesson N (it builds on the earlier titles).
  for (const t of topics) {
    for (const b of bands) {
      if (t.min_age > (b.max_age ?? 150)) continue;
      for (let lesson = p.lessonFrom; lesson <= p.lessonTo; lesson++) {
        // A topic from the title catalog has exactly planned_lessons lessons (one per planned title).
        if (t.planned_lessons && lesson > t.planned_lessons) {
          beyondPlan++;
          continue;
        }
        const country = t.country_sensitive ? (p.country === 'GLOBAL' ? null : p.country) : 'GLOBAL';
        if (!country) {
          countryOnly++;
          continue;
        }
        const label = `${t.labels?.en ?? t.topic_key} · ${b.key} · lesson ${lesson}`;
        const base = { topicKey: t.topic_key, ageGroupId: b.id, country, lesson, label };
        const master = have.get(keyOf(t.topic_key, b.id, country, p.language, lesson));
        if (master) existingCount++;
        else steps.push({ ...base, type: 'generate', language: p.language });
        if (master?.status === 'rejected') continue; // no translations of a rejected lesson
        for (const tl of translateTo) {
          if (have.has(keyOf(t.topic_key, b.id, country, tl, lesson))) existingCount++;
          else steps.push({ ...base, type: 'translate', language: tl, masterLanguage: p.language });
        }
      }
    }
  }

  const est = await estimateJob(steps, p);
  const pace = Number(await getSetting('generation_pace_seconds', 4)) || 0;
  return {
    params: { ...p, translateTo },
    topics: topics.length,
    steps,
    counts: {
      generations: steps.filter((s) => s.type === 'generate').length,
      translations: steps.filter((s) => s.type === 'translate').length,
      existing: existingCount,
      countryOnlySkipped: countryOnly,
      beyondPlanSkipped: beyondPlan,
    },
    estimatedUsd: est,
    // Rough: pace between calls + ~6 s per generation, ~3 s per translation.
    estimatedMinutes: Math.ceil(steps.reduce((m, s) => m + pace + (s.type === 'generate' ? 6 : 3), 0) / 60),
  };
}

/** Cost estimate from ai_model_pricing; null when a model has no price set. */
async function estimateJob(steps, p) {
  const cfg = getConfig();
  // ~1.8 tokens per word (more for non-Latin scripts) + JSON, quiz and sources overhead.
  const out = Math.round(p.wordsMax * 1.8 + 450);
  const gen = await estimateCost(cfg.GEMINI_MODEL_ARTICLE, 750, out);
  const tr = await estimateCost(cfg.GEMINI_MODEL_CHAT, out + 400, Math.round(out * 1.3));
  if (gen == null || tr == null) return null;
  const n = steps.filter((s) => s.type === 'generate').length;
  return Number((n * gen + (steps.length - n) * tr).toFixed(4));
}

/** Plan preview for the admin page (no Gemini call, nothing saved). */
export async function previewJob(input) {
  const plan = await planJob(input);
  return {
    ...plan,
    steps: undefined,
    sample: plan.steps.slice(0, 30).map((s) => ({ type: s.type, label: s.label, language: s.language })),
    maxSteps: MAX_STEPS,
  };
}

export async function createJob(actor, body) {
  const { budgetUsd, ...params } = z
    .object({ budgetUsd: z.number().positive().max(10000).nullable().optional() })
    .passthrough()
    .parse(body ?? {});
  const plan = await planJob(params);
  if (!plan.steps.length)
    throw new AppError(400, 'NOTHING_TO_DO', 'Every article in this plan already exists.');
  if (plan.steps.length > MAX_STEPS) {
    throw new AppError(
      400,
      'PLAN_TOO_BIG',
      `At most ${MAX_STEPS} steps per job. Pick fewer topics, bands or lessons.`,
    );
  }
  const job = await insertJob(actor, plan, budgetUsd, 'studio.job_create');
  kickRunner();
  return job;
}

async function insertJob(actor, plan, budgetUsd, action, meta = {}) {
  // DECISION: every job has a spending cap (default: estimate + 50%), so a wrong estimate can never run up the bill.
  const budget =
    budgetUsd ??
    (plan.estimatedUsd != null ? Math.max(0.01, Number((plan.estimatedUsd * 1.5).toFixed(4))) : null);
  const job = unwrap(
    await db()
      .from('generation_jobs')
      .insert({
        created_by: actor.id,
        params: plan.params,
        total: plan.steps.length,
        est_cost_usd: plan.estimatedUsd,
        budget_usd: budget,
      })
      .select('*')
      .single(),
  );
  await logAudit(actor.id, action, 'generation_job', job.id, {
    ...plan.counts,
    estimatedUsd: plan.estimatedUsd,
    budgetUsd: budget,
    ...meta,
  });
  return job;
}

// ---------------------------------------------------------------------------
// JSON batch: a list of generation requests (pasted or uploaded as a .json file) that become jobs,
// run one after another in the order given. Uses readable keys (category keys, band keys, language codes).
// ---------------------------------------------------------------------------
export const MAX_BATCH_REQUESTS = 50;
export const MAX_BATCH_STEPS = 5000;

const intRange = (lo, hi) =>
  z.union([
    z.number().int().min(lo).max(hi),
    z.tuple([z.number().int().min(lo).max(hi), z.number().int().min(lo).max(hi)]),
  ]);
const keyList = z.array(z.string().trim().min(1).max(60)).max(200);
const batchRequestSchema = z
  .object({
    note: z.string().max(300).optional(),
    category: z.string().trim().min(1).max(60).optional(),
    categories: keyList.optional(),
    topics: keyList.optional(),
    ageBands: z.union([z.literal('all'), keyList]).optional(),
    country: z.string().trim().min(2).max(6).optional(),
    language: z.string().trim().min(2).max(3).optional(),
    translateTo: z.union([z.literal('none'), z.array(z.string().trim().min(2).max(3)).max(19)]).optional(),
    lessons: intRange(1, MAX_LESSON).optional(),
    words: z.tuple([z.number().int().min(80).max(800), z.number().int().min(80).max(800)]).optional(),
    budgetUsd: z.number().positive().max(10000).optional(),
  })
  .strict();
const batchSpecSchema = z.preprocess(
  (v) =>
    Array.isArray(v)
      ? { requests: v }
      : v && typeof v === 'object' && !('requests' in v)
        ? { requests: [v] }
        : v,
  z
    .object({
      defaults: batchRequestSchema.optional(),
      requests: z.array(batchRequestSchema).min(1).max(MAX_BATCH_REQUESTS),
    })
    .strict(),
);

const zodIssues = (err) =>
  err instanceof z.ZodError
    ? err.issues.map((i) => `${i.path.join('.') || 'value'}: ${i.message}`)
    : [String(err.message ?? err)];

/** Resolve and plan every request of a batch. Nothing is saved; no Gemini call. */
export async function resolveBatch(spec) {
  let parsed;
  try {
    parsed = batchSpecSchema.parse(spec);
  } catch (err) {
    throw new AppError(400, 'BAD_BATCH', 'The JSON does not match the batch format.', {
      details: err.issues,
    });
  }
  const [cats, bands] = await Promise.all([
    db().from('life_categories').select('id, key').eq('active', true).is('deleted_at', null).then(unwrap),
    getAgeGroups(),
  ]);
  const catByKey = new Map(cats.map((c) => [c.key, c.id]));
  const bandByKey = new Map(bands.map((b) => [b.key, b.id]));
  const links = await selectAll(() =>
    db()
      .from('category_topics')
      .select('category_id, topic_key')
      .eq('active', true)
      .order('category_id')
      .order('topic_key'),
  );

  const seen = new Set();
  const out = [];
  for (const [index, raw] of parsed.requests.entries()) {
    const r = { ...parsed.defaults, ...raw };
    const errors = [];
    const warnings = [];
    const catKeys = [...new Set([...(r.category ? [r.category] : []), ...(r.categories ?? [])])];
    if (!catKeys.length) errors.push('category: give "category" or "categories"');
    const unknownCats = catKeys.filter((k) => !catByKey.has(k));
    if (unknownCats.length) errors.push(`Unknown category: ${unknownCats.join(', ')}`);
    const categoryIds = catKeys.filter((k) => catByKey.has(k)).map((k) => catByKey.get(k));
    let ageGroupIds = bands.map((b) => b.id);
    if (Array.isArray(r.ageBands)) {
      const unknown = r.ageBands.filter((k) => !bandByKey.has(k));
      if (unknown.length)
        errors.push(
          `Unknown or inactive age band: ${unknown.join(', ')} (use ${[...bandByKey.keys()].join(', ')})`,
        );
      ageGroupIds = r.ageBands.filter((k) => bandByKey.has(k)).map((k) => bandByKey.get(k));
    }
    if (r.topics?.length) {
      const inCats = new Set(
        links.filter((l) => categoryIds.includes(l.category_id)).map((l) => l.topic_key),
      );
      const outside = r.topics.filter((t) => !inCats.has(t));
      if (outside.length) errors.push(`Topic not in these categories: ${outside.join(', ')}`);
    }
    const [lessonFrom, lessonTo] = Array.isArray(r.lessons) ? r.lessons : [r.lessons ?? 1, r.lessons ?? 1];
    const [wordsMin, wordsMax] = r.words ?? [150, 300];
    const params = {
      categoryIds,
      ...(r.topics?.length ? { topicKeys: r.topics } : {}),
      ageGroupIds,
      country: (r.country ?? 'GLOBAL').toUpperCase(),
      language: (r.language ?? 'en').toLowerCase(),
      translateTo:
        r.translateTo === 'none' || !r.translateTo ? [] : r.translateTo.map((l) => l.toLowerCase()),
      lessonFrom,
      lessonTo,
      wordsMin,
      wordsMax,
    };
    const label =
      r.note ||
      `${catKeys.join(', ') || '?'}${r.topics?.length ? ` · ${r.topics.length} topics` : ''} · L${lessonFrom}–${lessonTo}`;
    let plan = null;
    if (!errors.length) {
      try {
        plan = await planJob(params);
      } catch (err) {
        errors.push(...zodIssues(err));
      }
    }
    let steps = [];
    if (plan) {
      // A step planned by an earlier request of this batch is not counted twice (it will exist by then).
      steps = plan.steps.filter((st) => {
        const k = `${st.type}|${st.topicKey}|${st.ageGroupId}|${st.country}|${st.language}|${st.lesson}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
      if (steps.length > MAX_STEPS)
        errors.push(`${steps.length} steps: at most ${MAX_STEPS} per request. Split it.`);
      if (!steps.length) warnings.push('Nothing to do: these articles already exist.');
      if (plan.counts.countryOnlySkipped)
        warnings.push(
          `${plan.counts.countryOnlySkipped} country-law lessons skipped (set "country" to generate them).`,
        );
      if (plan.counts.beyondPlanSkipped)
        warnings.push(
          `${plan.counts.beyondPlanSkipped} lessons skipped: past the last planned title of their topic.`,
        );
    }
    const generations = steps.filter((st) => st.type === 'generate').length;
    out.push({
      index,
      label,
      errors,
      warnings,
      budgetUsd: r.budgetUsd ?? null,
      counts: plan
        ? { generations, translations: steps.length - generations, existing: plan.counts.existing }
        : null,
      estimatedUsd: plan ? await estimateJob(steps, plan.params) : null,
      plan: plan ? { ...plan, steps } : null,
    });
  }
  const totalSteps = out.reduce(
    (n, r) => n + (r.counts ? r.counts.generations + r.counts.translations : 0),
    0,
  );
  const priced = out.every((r) => !r.plan || r.estimatedUsd != null);
  return {
    requests: out,
    totals: {
      requests: out.length,
      steps: totalSteps,
      estimatedUsd: priced ? Number(out.reduce((n, r) => n + (r.estimatedUsd ?? 0), 0).toFixed(4)) : null,
      errors: out.reduce((n, r) => n + r.errors.length, 0),
      maxSteps: MAX_BATCH_STEPS,
    },
  };
}

const publicBatch = (b) => ({
  ...b,
  requests: b.requests.map(({ plan: _plan, ...r }) => r),
});

export async function previewBatch(body) {
  return publicBatch(await resolveBatch(z.object({ spec: z.unknown() }).parse(body ?? {}).spec));
}

/** Create one job per request, queued in the order given (the runner takes the oldest first). */
export async function createBatch(actor, body) {
  const { spec } = z.object({ spec: z.unknown() }).parse(body ?? {});
  const b = await resolveBatch(spec);
  if (b.totals.errors) {
    throw new AppError(400, 'BATCH_INVALID', 'Fix the errors in the batch first.', publicBatch(b));
  }
  if (b.totals.steps > MAX_BATCH_STEPS) {
    throw new AppError(400, 'BATCH_TOO_BIG', `At most ${MAX_BATCH_STEPS} steps per batch. Split the file.`);
  }
  const todo = b.requests.filter((r) => r.plan.steps.length);
  if (!todo.length) throw new AppError(400, 'NOTHING_TO_DO', 'Every article in this batch already exists.');
  const jobs = [];
  for (const r of todo) {
    jobs.push(
      await insertJob(
        actor,
        { ...r.plan, estimatedUsd: r.estimatedUsd },
        r.budgetUsd,
        'studio.batch_job_create',
        {
          batchIndex: r.index,
        },
      ),
    );
  }
  kickRunner();
  return { jobs: jobs.map((j) => j.id), ...publicBatch(b) };
}

const JOB_COLS =
  'id, status, params, total, done, created_count, translated_count, skipped_count, failed_count, current_item, ' +
  'est_cost_usd, budget_usd, cost_usd, cancel_requested, error, started_at, finished_at, created_at, ' +
  'creator:users!generation_jobs_created_by_fkey(pi_username)';

export async function listJobs() {
  return {
    jobs: unwrap(
      await db()
        .from('generation_jobs')
        .select(JOB_COLS)
        .eq('type', 'legacy') // v2 (title) jobs have their own list (studioV2Service)
        .order('created_at', { ascending: false })
        .limit(30),
    ),
  };
}

export async function getJob(id) {
  const j = unwrap(
    await db()
      .from('generation_jobs')
      .select(JOB_COLS)
      .eq('id', uuid.parse(id))
      .eq('type', 'legacy')
      .maybeSingle(),
  );
  if (!j) throw new AppError(404, 'NOT_FOUND', 'Job not found');
  return j;
}

export async function cancelJob(actor, id) {
  const j = await getJob(id);
  if (!['queued', 'running'].includes(j.status)) return j;
  const patch =
    j.status === 'queued'
      ? { status: 'cancelled', cancel_requested: true, finished_at: new Date().toISOString() }
      : { cancel_requested: true };
  unwrap(await db().from('generation_jobs').update(patch).eq('id', j.id));
  await logAudit(actor.id, 'studio.job_cancel', 'generation_job', j.id, null);
  return getJob(id);
}

// ---------------------------------------------------------------------------
// Runner: one job at a time, in-process. A job interrupted by a restart is queued again and re-planned
// (whatever was saved is skipped).
// ---------------------------------------------------------------------------
let running = false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let sleeper = sleep;
/** Tests replace the pause between calls. */
export const setStudioSleep = (fn) => {
  sleeper = fn;
};

export function kickRunner() {
  if (running) return;
  running = true;
  runLoop()
    .catch((err) => logger.error({ err }, 'content studio runner stopped'))
    .finally(() => {
      running = false;
    });
}

export async function resumeJobs() {
  try {
    unwrap(
      await db()
        .from('generation_jobs')
        .update({ status: 'queued' })
        .eq('status', 'running')
        .eq('type', 'legacy'),
    );
    kickRunner();
  } catch (err) {
    logger.warn({ err: err.message }, 'content studio: could not resume jobs (migration 0011 not applied?)');
  }
}

async function runLoop() {
  for (;;) {
    const next = unwrap(
      await db()
        .from('generation_jobs')
        .select('*')
        .eq('status', 'queued')
        .eq('type', 'legacy') // v2 jobs run in studioWorker.js
        .order('created_at')
        .limit(1)
        .maybeSingle(),
    );
    if (!next) return;
    await runJob(next);
  }
}

const update = (id, patch) => db().from('generation_jobs').update(patch).eq('id', id).then(unwrap);
const jobCost = async (id) => {
  const { data, error } = await db().rpc('generation_job_cost', { p_job: id });
  if (error) throw error;
  return Number(data ?? 0);
};

export async function runJob(job) {
  await update(job.id, {
    status: 'running',
    started_at: job.started_at ?? new Date().toISOString(),
    error: null,
  });
  let plan;
  try {
    plan = await planJob(job.params);
  } catch (err) {
    await update(job.id, {
      status: 'failed',
      error: String(err.message).slice(0, 300),
      finished_at: new Date().toISOString(),
    });
    return;
  }
  const c = {
    done: job.done,
    created_count: job.created_count,
    translated_count: job.translated_count,
    skipped_count: job.skipped_count,
    failed_count: job.failed_count,
  };
  await update(job.id, { total: job.done + plan.steps.length });
  const paceMs = (Number(await getSetting('generation_pace_seconds', 4)) || 0) * 1000;
  const words = { min: plan.params.wordsMin, max: plan.params.wordsMax };

  for (const step of plan.steps) {
    const fresh = unwrap(
      await db().from('generation_jobs').select('cancel_requested, budget_usd').eq('id', job.id).single(),
    );
    const cost = await jobCost(job.id);
    if (fresh.cancel_requested) {
      await update(job.id, {
        status: 'cancelled',
        cost_usd: cost,
        current_item: null,
        finished_at: new Date().toISOString(),
      });
      return;
    }
    if (fresh.budget_usd != null && cost >= Number(fresh.budget_usd)) {
      await update(job.id, {
        status: 'cancelled',
        error: 'BUDGET_REACHED',
        cost_usd: cost,
        current_item: null,
        finished_at: new Date().toISOString(),
      });
      return;
    }
    await update(job.id, { current_item: `${step.label} · ${step.language}`, cost_usd: cost });

    let r;
    try {
      r = await runStep(job.id, step, words);
    } catch (err) {
      if (err instanceof AiUnavailableError) {
        // Kill switch or a daily cap: stop, the admin can start a new job later.
        await update(job.id, {
          status: 'failed',
          error: `AI unavailable: ${err.reason ?? err.message}`.slice(0, 300),
          cost_usd: await jobCost(job.id),
          current_item: null,
          finished_at: new Date().toISOString(),
        });
        return;
      }
      logger.warn({ err: err.message, step: step.label }, 'content studio step failed');
      r = { status: 'failed' };
    }
    c.done++;
    if (r.status === 'created') c[step.type === 'generate' ? 'created_count' : 'translated_count']++;
    else if (['failed', 'invalid'].includes(r.status)) c.failed_count++;
    else c.skipped_count++;
    await update(job.id, c);
    if (r.called) await sleeper(paceMs);
  }
  await update(job.id, {
    ...c,
    status: 'done',
    cost_usd: await jobCost(job.id),
    current_item: null,
    finished_at: new Date().toISOString(),
  });
}

async function runStep(jobId, step, words) {
  if (step.type === 'generate') {
    const r = await generateArticle(
      {
        topicKey: step.topicKey,
        ageGroupId: step.ageGroupId,
        lifeSituation: 'any',
        country: step.country,
        language: step.language,
        lessonIndex: step.lesson,
      },
      { jobId, words, forceDraft: true },
    );
    return { status: r.status, called: ['created', 'failed', 'insufficient_theory'].includes(r.status) };
  }
  const master = unwrap(
    await db()
      .from('articles_library')
      .select('id, status')
      .eq('topic_key', step.topicKey)
      .eq('age_group_id', step.ageGroupId)
      .eq('life_situation', 'any')
      .eq('country', step.country)
      .eq('language', step.masterLanguage)
      .eq('lesson_index', step.lesson)
      .is('deleted_at', null)
      .maybeSingle(),
  );
  if (!master || master.status === 'rejected') return { status: 'skipped', called: false };
  const r = await translateArticle(master.id, step.language, { jobId, allowDraft: true });
  return { status: r.status, called: ['created', 'failed'].includes(r.status) };
}

// ---------------------------------------------------------------------------
// Bill summary (Section 13.1): estimated Gemini cost from ai_call_log × ai_model_pricing.
// ---------------------------------------------------------------------------
export async function costSummary() {
  const { data, error } = await db().rpc('ai_cost_summary');
  if (error) throw error;
  return data;
}

// ---------------------------------------------------------------------------
// AI content assistant
// ---------------------------------------------------------------------------
const chatSchema = z.object({
  messages: z
    .array(z.object({ role: z.enum(['admin', 'assistant']), text: z.string().trim().min(1).max(4000) }))
    .min(1)
    .max(30),
});

const suggestionZod = z.object({
  reply: z.string().max(6000),
  suggestions: z
    .array(
      z.object({
        key: z.string(),
        label_en: z.string(),
        description: z.string().optional().catch(undefined),
        topics: z
          .array(
            z.object({
              topic_key: z.string(),
              label_en: z.string(),
              feed_type: z.string(),
              discipline: z.string(),
              country_sensitive: z.boolean().optional().catch(false),
              situation_sensitive: z.boolean().optional().catch(false),
              min_age: z.number().int().optional().catch(18),
            }),
          )
          .catch([]),
      }),
    )
    .optional()
    .catch([]),
});

const snake = (s) =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);

export async function studioChat(actor, body) {
  const { messages } = chatSchema.parse(body);
  const [cats, topics] = await Promise.all([
    db()
      .from('life_categories')
      .select('key, labels')
      .is('deleted_at', null)
      .order('sort_order')
      .then(unwrap),
    selectAll(() => db().from('taxonomy_topics').select('topic_key').order('topic_key')),
  ]);
  const existingTopics = new Set(topics.map((t) => t.topic_key));
  const existingCats = new Set(cats.map((c) => c.key));
  const result = await generateJson({
    purpose: 'studio_chat',
    model: getConfig().GEMINI_MODEL_CHAT,
    systemPrompt: studio.SYSTEM_PROMPT,
    userContent: studio.buildUserContent({
      categories: cats.map((c) => ({ key: c.key, label: c.labels?.en ?? c.key })),
      topicKeys: [...existingTopics],
      messages: messages.slice(-16),
    }),
    responseSchema: studio.responseSchema,
    zodSchema: suggestionZod,
    timeoutMs: 45_000,
    userId: actor.id,
    promptVersion: studio.PROMPT_VERSION,
  });
  if (!result.ok) throw new AppError(502, 'AI_FAILED', 'Gemini could not answer. Please try again.');
  // Clean the proposals: valid keys, known enums, mark what already exists.
  const suggestions = (result.data.suggestions ?? [])
    .map((c) => {
      const key = snake(c.key || c.label_en);
      return {
        key,
        label_en: c.label_en.trim().slice(0, 80),
        description: c.description?.trim().slice(0, 300) || '',
        exists: existingCats.has(key),
        topics: c.topics
          .map((t) => {
            const topicKey = snake(t.topic_key || t.label_en);
            const discipline = studio.DISCIPLINES.includes(t.discipline) ? t.discipline : 'skills';
            return {
              topic_key: topicKey,
              label_en: t.label_en.trim().slice(0, 80),
              feed_type: studio.FEED_TYPES.includes(t.feed_type) ? t.feed_type : 'hobby',
              discipline,
              sensitive: SENSITIVE_DISCIPLINES.includes(discipline),
              country_sensitive: Boolean(t.country_sensitive),
              situation_sensitive: Boolean(t.situation_sensitive),
              min_age: Math.min(100, Math.max(18, t.min_age ?? 18)),
              exists: existingTopics.has(topicKey),
            };
          })
          .filter((t) => KEY.test(t.topic_key) && t.label_en),
      };
    })
    .filter((c) => KEY.test(c.key) && c.label_en);
  return { reply: result.data.reply, suggestions };
}

// ---------------------------------------------------------------------------
// Import categories + topics (from the assistant's cards or pasted text). Existing rows are kept as they
// are; new topics are linked to their category. The admin reviewed every row before sending it.
// ---------------------------------------------------------------------------
const labelsSchema = z
  .object({ en: z.string().trim().min(1).max(80) })
  .catchall(z.string().trim().max(80))
  .refine(
    (l) => Object.keys(l).every((k) => /^[a-z]{2,3}$/.test(k)),
    'Label languages must be language codes',
  );

const importSchema = z.object({
  categories: z
    .array(
      z
        .object({
          key: z.string().regex(KEY),
          labels: labelsSchema,
          description: z.string().trim().max(300).optional(),
          icon: z
            .string()
            .regex(/^[a-z0-9-]{1,40}$/)
            .optional(),
          topics: z
            .array(
              z
                .object({
                  topic_key: z.string().regex(KEY),
                  labels: labelsSchema,
                  feed_type: z.enum(studio.FEED_TYPES),
                  discipline: z.enum(studio.DISCIPLINES),
                  sensitive: z.boolean().optional(),
                  country_sensitive: z.boolean().default(false),
                  situation_sensitive: z.boolean().default(false),
                  min_age: z.number().int().min(18).max(100).default(18),
                })
                .strict(),
            )
            .max(60)
            .default([]),
        })
        .strict(),
    )
    .min(1)
    .max(20),
});

export async function importCatalog(actor, body) {
  const { categories } = importSchema.parse(body);
  const out = { categoriesCreated: 0, topicsCreated: 0, linked: 0, categoryIds: [] };
  const maxSort = unwrap(
    await db()
      .from('life_categories')
      .select('sort_order')
      .order('sort_order', { ascending: false })
      .limit(1),
  )[0]?.sort_order;
  let sort = (maxSort ?? 0) + 1;
  for (const c of categories) {
    let cat = unwrap(await db().from('life_categories').select('id').eq('key', c.key).maybeSingle());
    if (!cat) {
      cat = unwrap(
        await db()
          .from('life_categories')
          .insert({
            key: c.key,
            labels: c.labels,
            descriptions: c.description ? { en: c.description } : null,
            icon: c.icon ?? null,
            sort_order: sort++,
          })
          .select('id')
          .single(),
      );
      out.categoriesCreated++;
    }
    out.categoryIds.push(cat.id);
    const links = unwrap(
      await db().from('category_topics').select('topic_key, sort_order').eq('category_id', cat.id),
    );
    let topicSort = Math.max(0, ...links.map((l) => l.sort_order)) + 1;
    const linked = new Set(links.map((l) => l.topic_key));
    for (const t of c.topics) {
      const exists = unwrap(
        await db().from('taxonomy_topics').select('topic_key').eq('topic_key', t.topic_key).maybeSingle(),
      );
      if (!exists) {
        unwrap(
          await db()
            .from('taxonomy_topics')
            .insert({
              topic_key: t.topic_key,
              feed_type: t.feed_type,
              discipline: t.discipline,
              // DECISION: sensitive disciplines are always marked sensitive (forces review), whatever was sent.
              sensitive: Boolean(t.sensitive) || SENSITIVE_DISCIPLINES.includes(t.discipline),
              country_sensitive: t.country_sensitive,
              situation_sensitive: t.situation_sensitive,
              min_age: t.min_age,
              labels: t.labels,
            }),
        );
        out.topicsCreated++;
      }
      if (!linked.has(t.topic_key)) {
        unwrap(
          await db()
            .from('category_topics')
            .insert({ category_id: cat.id, topic_key: t.topic_key, sort_order: topicSort++ }),
        );
        linked.add(t.topic_key);
        out.linked++;
      }
    }
  }
  clearLookupCache();
  clearTaxonomyCache();
  await logAudit(actor.id, 'studio.import', 'catalog', null, {
    categories: categories.map((c) => c.key),
    categoriesCreated: out.categoriesCreated,
    topicsCreated: out.topicsCreated,
  });
  return out;
}
