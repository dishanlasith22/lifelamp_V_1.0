// Photo studio (admin, CLAUDE.md "Photo studio"): AI photos for catalog articles with RunPod, one category at a time.
// Jobs are worked by photoWorker.js. Every change is audited.
import { z } from 'zod';
import { db } from '../../db.js';
import { AppError, unwrap } from '../../utils/errors.js';
import { logAudit } from '../auditService.js';
import { getSetting } from '../settingsService.js';
import { imageEndpoints, priceFor, runpodConfigured, ENDPOINT_RE, MODELS } from '../runpodClient.js';
import {
  POD_ENDPOINT,
  STARTUP_MINUTES,
  cheapestHourly,
  isPodEndpoint,
  podAccess,
  podConfigured,
} from '../runpodPodClient.js';
import { secondsPerImage } from './photoPodSession.js';
import { updateSetting } from './settingsAdmin.js';
import { kickPhotoWorker, loadGrowthLesson, promptModel, removeAiPhoto } from './photoWorker.js';
import { PHOTO_STYLES, styleOf } from '../prompts/imagePrompt.v4.js';

export const MAX_PHOTO_JOB_ITEMS = 2000;
const UUID = z.string().uuid();
// The studio's "category" for Personal growth lessons (migration 0037, photo_growth_id()).
export const GROWTH_CATEGORY_ID = '00000000-0000-4000-8000-00000000a001';
const FILTERS = ['no_ai', 'no_photo', 'ai', 'no_prompt', 'all'];
const dim = z.coerce
  .number()
  .int()
  .min(256)
  .max(1536)
  .refine((n) => n % 64 === 0, 'must be a multiple of 64');

async function rpc(name, args) {
  const { data, error } = await db().rpc(name, args);
  if (error) {
    const m = error.message ?? '';
    if (m.includes('NOTHING_TO_DO'))
      throw new AppError(
        409,
        'NOTHING_TO_DO',
        'No articles to do: they already have photos or are in another job.',
      );
    if (m.includes('TOO_MANY'))
      throw new AppError(400, 'TOO_MANY', `At most ${MAX_PHOTO_JOB_ITEMS} articles per job.`);
    throw error;
  }
  return data;
}

/** The admin's saved defaults (Settings → Photo studio). */
export async function photoDefaults() {
  const size = await getSetting('photo_image_size', null);
  const w = Number(size?.width);
  const h = Number(size?.height);
  const okDim = (n) => Number.isInteger(n) && n >= 256 && n <= 1536 && n % 64 === 0;
  return {
    commonPrompt: String((await getSetting('photo_common_prompt', '')) ?? ''),
    negativePrompt: String((await getSetting('photo_negative_prompt', '')) ?? ''),
    width: okDim(w) ? w : 1024, // 4:3, the shape of a one-photo feed card (admin decision)
    height: okDim(h) ? h : 768,
    steps: Number(await getSetting('photo_steps', 4)) || 4,
    guidance: 3.5,
    style: styleOf(await getSetting('photo_style', null)),
    endpoint: imageEndpoints()[0] ?? (podConfigured() ? POD_ENDPOINT : null),
  };
}

/** Every model the studio may use: the serverless endpoints, then the rented GPU (when its key is set). */
const allEndpoints = () => [
  ...(runpodConfigured() ? imageEndpoints() : []),
  ...(podConfigured() ? [POD_ENDPOINT] : []),
];

/** Rented GPU price picture: the cheapest 48 GB GPU now, seconds per image, start-up minutes. */
async function podPricing() {
  const [h, secs] = await Promise.all([cheapestHourly(), secondsPerImage()]);
  return {
    hourlyUsd: h.usd,
    gpu: h.gpu,
    secondsPerImage: Math.round(secs * 10) / 10,
    startupMinutes: STARTUP_MINUTES,
    perImageUsd: Math.round(((h.usd * secs) / 3600) * 1e6) / 1e6,
    startupUsd: Math.round(((h.usd * STARTUP_MINUTES) / 60) * 1e4) / 1e4,
  };
}

export async function options() {
  const [categories, defaults, summary] = await Promise.all([
    rpc('photo_studio_categories', {}),
    photoDefaults(),
    rpc('photo_studio_summary', {}),
  ]);
  return {
    configured: runpodConfigured() || podConfigured(),
    endpoints: await Promise.all(
      allEndpoints().map(async (id) =>
        isPodEndpoint(id)
          ? {
              id,
              label: 'Rented GPU · Flux Schnell (paid by the hour; for big jobs)',
              pod: true,
              // false = the key cannot manage pods yet (its permissions in the RunPod console)
              podReady: (await podAccess()).ok,
              pricePerImage: (await podPricing()).perImageUsd,
            }
          : {
              id,
              label: MODELS[id]?.label ?? id,
              pricePerImage: priceFor(id, defaults.width, defaults.height),
            },
      ),
    ),
    promptModel: promptModel(),
    styles: PHOTO_STYLES,
    defaults,
    categories,
    summary,
    maxItems: MAX_PHOTO_JOB_ITEMS,
  };
}

export const summary = async () => ({
  configured: runpodConfigured() || podConfigured(),
  ...(await rpc('photo_studio_summary', {})),
});

const listQuery = z.object({
  categoryId: UUID,
  subId: UUID.optional(),
  filter: z.enum(FILTERS).default('no_ai'),
  search: z
    .string()
    .trim()
    .max(80)
    .transform((s) => s.replace(/[%_\\]/g, ' '))
    .optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});

export async function listArticles(query) {
  const q = listQuery.parse(query);
  const [rows, subs] = await Promise.all([
    rpc('photo_studio_articles', {
      p_category: q.categoryId,
      p_sub: q.subId ?? null,
      p_filter: q.filter,
      p_search: q.search ?? null,
      p_limit: q.limit,
      p_offset: q.offset,
    }),
    // Personal growth lessons have no sub categories (the topic is shown in their place).
    q.categoryId === GROWTH_CATEGORY_ID
      ? []
      : db()
          .from('subcategories')
          .select('id, code, name_en, sort_order')
          .eq('category_id', q.categoryId)
          .order('sort_order')
          .then(unwrap),
  ]);
  return {
    total: Number(rows?.[0]?.total ?? 0),
    articles: (rows ?? []).map(({ total: _t, ...r }) => r),
    subcategories: subs ?? [],
  };
}

const estimateBody = z.object({
  endpoint: z.string().regex(ENDPOINT_RE),
  width: dim,
  height: dim,
  count: z.coerce.number().int().min(0).max(100_000),
});

/** Expected cost: the endpoint's known price, else the average of recent images. */
export async function estimate(body) {
  const p = estimateBody.parse(body);
  if (isPodEndpoint(p.endpoint)) {
    // Hourly: the images' GPU time + one start-up (pull, install, ~34 GB model download), so big jobs are cheap
    // per image and small ones are not.
    const pp = await podPricing();
    const total = p.count > 0 ? pp.startupUsd + pp.perImageUsd * p.count : 0;
    return {
      perImageUsd: pp.perImageUsd,
      totalUsd: Math.round(total * 1e4) / 1e4,
      basis: 'pod',
      pod: {
        ...pp,
        minutes: Math.round(pp.startupMinutes + (pp.secondsPerImage * p.count) / 60),
      },
    };
  }
  let perImage = priceFor(p.endpoint, p.width, p.height);
  let basis = 'price';
  if (perImage == null) {
    const s = await rpc('photo_studio_summary', {});
    perImage = s?.avg_image_cost != null ? Number(s.avg_image_cost) : null;
    basis = perImage == null ? 'unknown' : 'recent_average';
  }
  return {
    perImageUsd: perImage,
    totalUsd: perImage == null ? null : Math.round(perImage * p.count * 1e4) / 1e4,
    basis,
  };
}

const jobBody = z
  .object({
    categoryId: UUID,
    articleIds: z.array(UUID).min(1).max(MAX_PHOTO_JOB_ITEMS).optional(),
    filter: z.enum(FILTERS).default('no_ai'),
    endpoint: z.string().regex(ENDPOINT_RE).optional(),
    commonPrompt: z.string().trim().max(1500).default(''),
    negativePrompt: z.string().trim().max(1000).default(''),
    width: dim.default(1024),
    height: dim.default(768),
    steps: z.coerce.number().int().min(1).max(50).default(4),
    guidance: z.coerce.number().min(0).max(20).default(3.5),
    concurrency: z.coerce.number().int().min(1).max(6).default(2),
    replaceStock: z.boolean().default(true),
    overwriteAi: z.boolean().optional(),
    style: z.enum(PHOTO_STYLES).optional(),
    rewritePrompts: z.boolean().default(false),
    budgetUsd: z.coerce.number().positive().max(10_000).nullable().optional(),
    saveDefaults: z.boolean().default(false),
  })
  .strict();

function assertReady(endpoint) {
  if (isPodEndpoint(endpoint)) {
    if (!podConfigured())
      throw new AppError(503, 'RUNPOD_NOT_CONFIGURED', 'Set RUNPOD_API_KEY in server/.env to rent a GPU.');
    return;
  }
  if (!runpodConfigured())
    throw new AppError(503, 'RUNPOD_NOT_CONFIGURED', 'Set RUNPOD_API_KEY in server/.env to make photos.');
  if (!imageEndpoints().includes(endpoint))
    throw new AppError(400, 'BAD_ENDPOINT', 'This RunPod endpoint is not in RUNPOD_IMAGE_ENDPOINTS.');
}

async function insertJob(actorId, categoryId, ids, filter, p) {
  // Per image (the function multiplies by the number of articles); a rented GPU's start-up is not in it.
  const est = await estimate({ endpoint: p.endpoint, width: p.width, height: p.height, count: 1 });
  if (isPodEndpoint(p.endpoint)) est.perImageUsd = est.pod.perImageUsd;
  return rpc('photo_create_job', {
    p_actor: actorId,
    p_category: categoryId,
    p_ids: ids,
    p_filter: filter,
    p_max: MAX_PHOTO_JOB_ITEMS,
    p_params: {
      endpoint: p.endpoint,
      common_prompt: p.commonPrompt,
      negative_prompt: p.negativePrompt,
      width: p.width,
      height: p.height,
      steps: p.steps,
      guidance: p.guidance,
      concurrency: p.concurrency,
      replace_stock: p.replaceStock,
      ...(p.overwriteAi != null ? { overwrite_ai: p.overwriteAi } : {}),
      est_cost_usd: est.perImageUsd, // per image; the function multiplies by the number of articles
      budget_usd: p.budgetUsd ?? null,
      extra: p.extra ?? {},
    },
  });
}

export async function createJob(actor, body) {
  const p = jobBody.parse(body);
  const endpoint = p.endpoint ?? imageEndpoints()[0];
  const style = p.style ?? (await photoDefaults()).style;
  assertReady(endpoint);
  if (isPodEndpoint(endpoint) && !(await podAccess()).ok)
    throw new AppError(
      400,
      'POD_NO_PERMISSION',
      'The RunPod key cannot rent GPUs yet: give it the permissions pods:read, pods:write and catalog:read in the RunPod console (Settings → API Keys).',
    );
  if (p.saveDefaults) {
    await updateSetting(actor, 'photo_common_prompt', p.commonPrompt);
    await updateSetting(actor, 'photo_negative_prompt', p.negativePrompt);
    await updateSetting(actor, 'photo_image_size', { width: p.width, height: p.height });
    await updateSetting(actor, 'photo_steps', p.steps);
    await updateSetting(actor, 'photo_style', style);
  }
  const job = await insertJob(actor.id, p.categoryId, p.articleIds ?? null, p.filter, {
    ...p,
    endpoint,
    extra: { style, ...(p.rewritePrompts ? { rewrite_prompts: true } : {}) },
  });
  await logAudit(actor.id, 'photo.job_create', 'photo_job', job.id, {
    category_id: p.categoryId,
    items: job.total,
    endpoint,
    style,
    size: `${p.width}x${p.height}`,
    selection: p.articleIds ? 'picked' : p.filter,
  });
  kickPhotoWorker();
  return { jobId: job.id, total: job.total, estUsd: job.est_cost_usd };
}

/** A job with the saved defaults, for given articles (one-article "make again", or automatic new-article photos). */
export async function createJobFromIds(actor, { articleIds, auto = false }) {
  const d = await photoDefaults();
  assertReady(d.endpoint);
  const ids = z.array(UUID).min(1).max(MAX_PHOTO_JOB_ITEMS).parse(articleIds);
  const job = await insertJob(actor?.id ?? null, null, ids, 'all', {
    ...d,
    concurrency: 2,
    replaceStock: true,
    overwriteAi: !auto,
    extra: { style: d.style, ...(auto ? { auto: 'photo_auto_new' } : { single: ids.length === 1 }) },
  });
  if (actor)
    await logAudit(actor.id, 'photo.job_create', 'photo_job', job.id, { items: job.total, articles: ids });
  kickPhotoWorker();
  return { jobId: job.id, total: job.total };
}

export async function listJobs() {
  const jobs = unwrap(
    await db()
      .from('photo_jobs')
      .select(
        'id, status, source, endpoint, width, height, steps, concurrency, replace_stock, overwrite_ai, total, done, saved, failed, skipped, cost_usd, est_cost_usd, budget_usd, paused_reason, error, common_prompt, params, created_at, started_at, finished_at, category:categories(code, name_en), creator:users!photo_jobs_created_by_fkey(pi_username)',
      )
      .order('created_at', { ascending: false })
      .limit(50),
  );
  return { jobs };
}

export async function getJob(id) {
  const job = unwrap(
    await db()
      .from('photo_jobs')
      .select('*, category:categories(code, name_en), creator:users!photo_jobs_created_by_fkey(pi_username)')
      .eq('id', UUID.parse(id))
      .maybeSingle(),
  );
  if (!job) throw new AppError(404, 'NOT_FOUND', 'Job not found.');
  const items = unwrap(
    await db()
      .from('photo_job_items')
      .select(
        'id, article_id, position, status, attempts, prompt, cost_usd, image_url, error, finished_at, article:articles_library(title)',
      )
      .eq('job_id', job.id)
      .order('position')
      .limit(500),
  );
  return { job, items };
}

async function setStatus(actor, id, from, to, extra = {}) {
  const row = unwrap(
    await db()
      .from('photo_jobs')
      .update({ status: to, ...extra })
      .eq('id', UUID.parse(id))
      .in('status', from)
      .select('id, status')
      .maybeSingle(),
  );
  if (!row) throw new AppError(409, 'BAD_STATE', 'The job cannot do that now.');
  await logAudit(
    actor.id,
    `photo.job_${to === 'queued' ? 'resume' : to === 'paused' ? 'pause' : 'cancel'}`,
    'photo_job',
    id,
  );
  return row;
}

export const pauseJob = (actor, id) =>
  setStatus(actor, id, ['queued', 'running'], 'paused', { paused_reason: 'Paused by an admin' });

export async function resumeJob(actor, id, body = {}) {
  const { budgetUsd } = z
    .object({ budgetUsd: z.coerce.number().positive().max(10_000).nullable().optional() })
    .parse(body ?? {});
  const row = await setStatus(actor, id, ['paused'], 'queued', {
    paused_reason: null,
    ...(budgetUsd !== undefined ? { budget_usd: budgetUsd } : {}),
  });
  kickPhotoWorker();
  return row;
}

export async function cancelJob(actor, id) {
  const row = await setStatus(actor, id, ['queued', 'running', 'paused'], 'cancelled', {
    finished_at: new Date().toISOString(),
  });
  unwrap(
    await db()
      .from('photo_job_items')
      .update({ status: 'skipped', error: 'cancelled', finished_at: new Date().toISOString() })
      .eq('job_id', row.id)
      .eq('status', 'pending'),
  );
  await rpc('photo_job_refresh', { p_job: row.id });
  return row;
}

export async function retryFailed(actor, id) {
  const job = unwrap(
    await db().from('photo_jobs').select('id, status').eq('id', UUID.parse(id)).maybeSingle(),
  );
  if (!job) throw new AppError(404, 'NOT_FOUND', 'Job not found.');
  if (job.status === 'running') throw new AppError(409, 'BAD_STATE', 'Pause the job first.');
  const rows = unwrap(
    await db()
      .from('photo_job_items')
      .update({ status: 'pending', attempts: 0, error: null, finished_at: null })
      .eq('job_id', job.id)
      .eq('status', 'failed')
      .select('id'),
  );
  if (!rows?.length) throw new AppError(409, 'NOTHING_TO_DO', 'No failed articles in this job.');
  unwrap(
    await db()
      .from('photo_jobs')
      .update({ status: 'queued', paused_reason: null, finished_at: null, error: null })
      .eq('id', job.id),
  );
  await rpc('photo_job_refresh', { p_job: job.id });
  await logAudit(actor.id, 'photo.job_retry_failed', 'photo_job', job.id, { items: rows.length });
  kickPhotoWorker();
  return { retried: rows.length };
}

/** A catalog article, else a Personal growth lesson (0037; `table` says where its description is saved). */
async function catalogArticle(id) {
  const a = unwrap(
    await db().from('articles').select('id, title, image_prompt').eq('id', UUID.parse(id)).maybeSingle(),
  );
  if (a) return { ...a, table: 'articles' };
  const g = await loadGrowthLesson(UUID.parse(id));
  if (!g) throw new AppError(404, 'NOT_FOUND', 'Article not found.');
  return { id: g.id, title: g.title, image_prompt: g.image_prompt, table: 'articles_library' };
}

/** Edit (or clear: null = written again by AI next time) the photo description of an article. */
export async function setArticlePrompt(actor, id, body) {
  const { imagePrompt } = z
    .object({ imagePrompt: z.string().trim().min(20).max(1200).nullable() })
    .strict()
    .parse(body);
  const a = await catalogArticle(id);
  // A typed description is kept for every style ('manual'); cleared = written again by AI for the job's style.
  let up = await db()
    .from(a.table)
    .update({ image_prompt: imagePrompt, image_prompt_style: imagePrompt ? 'manual' : null })
    .eq('id', a.id);
  if (/image_prompt_style/.test(up.error?.message ?? ''))
    up = await db().from(a.table).update({ image_prompt: imagePrompt }).eq('id', a.id); // before 0035
  unwrap(up);
  await logAudit(actor.id, 'photo.prompt_update', 'article', a.id, {
    before: a.image_prompt,
    after: imagePrompt,
  });
  return { id: a.id, imagePrompt };
}

export async function regenerateArticle(actor, id) {
  const a = await catalogArticle(id);
  return createJobFromIds(actor, { articleIds: [a.id] });
}

export async function removeArticleAiPhoto(actor, id) {
  const a = await catalogArticle(id);
  const n = await removeAiPhoto(a.id);
  if (n) await logAudit(actor.id, 'photo.remove', 'article', a.id);
  return { removed: n };
}
