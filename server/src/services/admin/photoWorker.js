// Photo studio worker (CLAUDE.md "Photo studio"): in-process, one photo job at a time, `concurrency` lanes.
// Per article: 1. the saved image prompt (or write it once with a small AI call and save it), 2. RunPod makes the
// image (prompt = article prompt + the job's common prompt), 3. the image is re-encoded (no metadata) and copied into
// the public bucket `article-images` (RunPod links expire), 4. it becomes the card's first photo (stock photos
// removed or kept behind it, as the job says). Every RunPod call is written to ai_call_log (purpose 'image').
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { db } from '../../db.js';
import { getConfig } from '../../config.js';
import { logger } from '../../logger.js';
import { unwrap } from '../../utils/errors.js';
import { AiUnavailableError, assertAiAllowed, generateJson } from '../geminiService.js';
import { imagePromptZod } from '../schemas/article.js';
import { z } from 'zod';
import * as ip from '../prompts/imagePrompt.v4.js';
import { RunpodError, downloadImage, generateImage, runpodConfigured } from '../runpodClient.js';
import { PodError, isPodEndpoint, podConfigured, podGenerate } from '../runpodPodClient.js';
import {
  activePod,
  chargePodTime,
  podAlive,
  podReason,
  startPodForJob,
  stopPod,
  sweepPods,
} from './photoPodSession.js';
import { getSetting } from '../settingsService.js';

export const PHOTO_BUCKET = 'article-images';
const bucket = () => db().storage.from(PHOTO_BUCKET);
const MAX_ATTEMPTS = 3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const promptZod = z.object({ image_prompt: imagePromptZod.pipe(z.string()) });

/** The model that writes missing image prompts: the cheap Gemini chat model, else the article model. */
export const promptModel = () => {
  const c = getConfig();
  return c.GEMINI_API_KEY && c.GEMINI_MODEL_CHAT ? c.GEMINI_MODEL_CHAT : c.articleModel;
};

/**
 * Article prompt first (what to show), then the admin's common prompt (how every photo should look), then the
 * style's own short reminder (e.g. 'blend': one seamless composition).
 */
export function buildFinalPrompt(articlePrompt, commonPrompt, style = null) {
  const a = ip.forImageModel(articlePrompt).replace(/[.\s]+$/, '');
  const parts = [`${a}.`, String(commonPrompt ?? '').trim(), style ? (ip.STYLE_SUFFIX[style] ?? '') : ''];
  return parts.filter(Boolean).join(' ').slice(0, 3000);
}

/**
 * The article's photo description for this style: the saved one when it was written for the same style (or typed by
 * an admin: 'manual'), else written now with a small AI call and saved with its style. `rewrite` (job option "write
 * the photo descriptions again") always writes a new one.
 */
export async function ensureImagePrompt(article, { style = ip.DEFAULT_PHOTO_STYLE, rewrite = false } = {}) {
  const st = ip.styleOf(style);
  const saved = article.image_prompt_style;
  if (
    article.image_prompt &&
    !rewrite &&
    (saved === 'manual' || (saved === st && ip.isCurrent(st, article.image_prompt)))
  )
    return { prompt: article.image_prompt, cost: 0 };
  let cost = 0;
  const r = await generateJson({
    purpose: 'image_prompt',
    model: promptModel(),
    systemPrompt: ip.systemPrompt(st),
    userContent: ip.buildUserContent({
      title: article.title,
      category: article.categories?.name_en,
      subcategory: article.subcategories?.name_en,
      summary: article.summary,
      body_md: article.body_md,
    }),
    responseSchema: ip.RESPONSE_SCHEMA,
    zodSchema: promptZod,
    timeoutMs: 30_000,
    promptVersion: ip.PROMPT_VERSION,
    onUsage: (u) => (cost += u.cost ?? 0),
  });
  if (!r.ok) {
    const err = new Error(`image prompt: ${r.reason}`);
    err.aiStatus = r.status ?? null;
    err.cost = cost;
    throw err;
  }
  const prompt = ip.withMustShow(st, r.data.image_prompt, article.title);
  const table = article.source === 'growth' ? 'articles_library' : 'articles';
  let up = await db()
    .from(table)
    .update({ image_prompt: prompt, image_prompt_style: st })
    .eq('id', article.id);
  if (noStyleColumn(up.error))
    up = await db().from(table).update({ image_prompt: prompt }).eq('id', article.id);
  unwrap(up);
  return { prompt, cost };
}

/** One image on the job's rented GPU pod (rented-GPU mode). Same result shape as the endpoint path below. */
async function podImage(job, finalPrompt) {
  const s = activePod();
  if (!s || s.jobId !== job.id) throw new PodError('the rented GPU is not running', { gone: true });
  const r = await podGenerate(s.podId, s.token, {
    prompt: finalPrompt,
    width: job.width,
    height: job.height,
    steps: job.steps,
  });
  return { raw: r.jpeg, cost: chargePodTime() };
}

const anyRunpod = () => runpodConfigured() || podConfigured();

async function logImageCall({ endpoint, ok, cost, ms, error }) {
  const { error: e } = await db()
    .from('ai_call_log')
    .insert({
      user_id: null,
      purpose: 'image',
      model: `runpod:${endpoint}`,
      prompt_version: ip.PROMPT_VERSION,
      input_tokens: 0,
      output_tokens: 0,
      total_tokens: 0,
      est_cost_usd: cost,
      latency_ms: ms,
      success: ok,
      error_code: error ? String(error).slice(0, 60) : null,
    });
  if (e) logger.warn({ err: e.message }, 'ai_call_log insert failed (image)');
}

/**
 * Re-encoded JPEG (rotation applied, all metadata dropped), at most 1280 px wide. With a target size the image is
 * centre-cropped to that shape first (models such as Flux Schnell return squares whatever size is asked).
 */
export async function toFeedJpeg(buffer, target = null) {
  let img = sharp(buffer).rotate();
  if (target?.width && target?.height) {
    const meta = await sharp(buffer).rotate().metadata();
    const want = target.width / target.height;
    const have = (meta.width ?? 1) / (meta.height ?? 1);
    if (meta.width && meta.height && Math.abs(Math.log(have / want)) > 0.01) {
      const w = have > want ? Math.round(meta.height * want) : meta.width;
      const h = have > want ? meta.height : Math.round(meta.width / want);
      img = img.resize(w, h, { fit: 'cover', position: 'centre' });
    }
  }
  img = sharp(await img.toBuffer()).resize({ width: 1280, withoutEnlargement: true });
  const { data, info } = await img.jpeg({ quality: 82, mozjpeg: true }).toBuffer({ resolveWithObject: true });
  return { jpeg: data, width: info.width, height: info.height };
}

const ourPath = (url) => {
  const m = String(url ?? '').match(new RegExp(`/storage/v1/object/public/${PHOTO_BUCKET}/(.+)$`));
  return m ? decodeURIComponent(m[1]) : null;
};

/** Put the AI photo first on the article; stock photos are removed or kept behind it. */
export async function attachAiPhoto(articleId, { url, path, width, height, alt, replaceStock }) {
  const existing =
    unwrap(
      await db()
        .from('article_photos')
        .select(
          'position, provider, provider_photo_id, url, width, height, alt, photographer, photographer_url, source_url, query, storage_path',
        )
        .eq('article_id', articleId)
        .order('position'),
    ) ?? [];
  const oldAi = existing.filter((p) => p.provider === 'ai');
  const keep = replaceStock ? [] : existing.filter((p) => p.provider !== 'ai').slice(0, 3);
  unwrap(await db().from('article_photos').delete().eq('article_id', articleId));
  unwrap(
    await db()
      .from('article_photos')
      .insert([
        {
          article_id: articleId,
          position: 1,
          provider: 'ai',
          provider_photo_id: path,
          url,
          width,
          height,
          alt: alt ? String(alt).slice(0, 300) : null,
          photographer: 'LifeLamp AI',
          photographer_url: null,
          source_url: null,
          query: null,
          storage_path: path,
        },
        ...keep.map((p, i) => ({ ...p, article_id: articleId, position: i + 2 })),
      ]),
  );
  await db()
    .from('article_photo_state')
    .upsert({
      article_id: articleId,
      status: 'done',
      error: null,
      tried_at: new Date().toISOString(),
      attempts: 1,
    })
    .then(unwrap);
  const stale = oldAi.map((p) => p.storage_path ?? ourPath(p.url)).filter(Boolean);
  if (stale.length)
    await bucket()
      .remove(stale)
      .catch(() => {});
}

/** Remove an article's AI photo (and its file). */
export async function removeAiPhoto(articleId) {
  const rows =
    unwrap(
      await db()
        .from('article_photos')
        .select('position, url, storage_path')
        .eq('article_id', articleId)
        .eq('provider', 'ai'),
    ) ?? [];
  if (!rows.length) return 0;
  unwrap(await db().from('article_photos').delete().eq('article_id', articleId).eq('provider', 'ai'));
  // Close the gap so the remaining stock photos start at position 1.
  const rest =
    unwrap(await db().from('article_photos').select('*').eq('article_id', articleId).order('position')) ?? [];
  if (rest.length && rest[0].position !== 1) {
    unwrap(await db().from('article_photos').delete().eq('article_id', articleId));
    unwrap(
      await db()
        .from('article_photos')
        .insert(rest.map((p, i) => ({ ...p, position: i + 1 }))),
    );
  }
  if (!rest.length) await db().from('article_photo_state').delete().eq('article_id', articleId);
  const paths = rows.map((p) => p.storage_path ?? ourPath(p.url)).filter(Boolean);
  if (paths.length)
    await bucket()
      .remove(paths)
      .catch(() => {});
  return rows.length;
}

const ARTICLE_COLS =
  'id, title, summary, body_md, image_prompt, status, categories(name_en), subcategories(name_en)';
// Before migration 0035 there is no image_prompt_style column: read and save without it (the description is then
// treated as written for another style, so it is written again for the job's style).
const noStyleColumn = (e) => /image_prompt_style/.test(e?.message ?? '');

/**
 * A Personal growth lesson (0037): written from chat straight into articles_library, no catalog row. Shaped like a
 * catalog article for the prompt: category "Personal growth", the topic as the sub category, approved = published.
 */
export async function loadGrowthLesson(id) {
  const l = unwrap(
    await db()
      .from('articles_library')
      .select(
        'id, title, summary, body_md, image_prompt, image_prompt_style, status, topic_key, catalog_mirror, translated_from_id, deleted_at',
      )
      .eq('id', id)
      .maybeSingle(),
  );
  if (!l || l.catalog_mirror || l.translated_from_id || l.deleted_at) return null;
  const topic = unwrap(
    await db().from('taxonomy_topics').select('labels').eq('topic_key', l.topic_key).maybeSingle(),
  );
  return {
    id: l.id,
    title: l.title,
    summary: l.summary,
    body_md: l.body_md,
    image_prompt: l.image_prompt,
    image_prompt_style: l.image_prompt_style,
    status: l.status === 'approved' ? 'published' : l.status,
    categories: { name_en: 'Personal growth' },
    subcategories: { name_en: topic?.labels?.en ?? l.topic_key },
    source: 'growth',
  };
}

async function loadArticle(id) {
  let r = await db()
    .from('articles')
    .select(`${ARTICLE_COLS}, image_prompt_style`)
    .eq('id', id)
    .maybeSingle();
  if (noStyleColumn(r.error)) r = await db().from('articles').select(ARTICLE_COLS).eq('id', id).maybeSingle();
  return unwrap(r) ?? loadGrowthLesson(id);
}

const hasAiPhoto = async (id) =>
  (
    unwrap(
      await db().from('article_photos').select('position').eq('article_id', id).eq('provider', 'ai').limit(1),
    ) ?? []
  ).length > 0;

/**
 * Make the photo for one job item. Returns how the item ended; never throws for an item-level problem.
 * @returns {Promise<{ status: 'done'|'failed'|'skipped'|'retry'|'pause', cost: number, prompt?: string,
 *   url?: string, error?: string, pauseReason?: string }>}
 */
export async function processItem(job, item) {
  let cost = 0;
  const article = await loadArticle(item.article_id);
  if (!article || !['published', 'draft'].includes(article.status))
    return { status: 'skipped', cost, error: 'article not found or not shown' };
  if (!job.overwrite_ai && (await hasAiPhoto(article.id)))
    return { status: 'skipped', cost, error: 'already has an AI photo' };

  let prompt;
  try {
    const p = await ensureImagePrompt(article, {
      style: job.params?.style,
      rewrite: Boolean(job.params?.rewrite_prompts),
    });
    prompt = p.prompt;
    cost += p.cost;
  } catch (err) {
    if (err instanceof AiUnavailableError)
      return { status: 'pause', cost, pauseReason: `AI unavailable: ${err.reason}` };
    cost += err.cost ?? 0;
    if (err.aiStatus === 429 || err.aiStatus === 503) return { status: 'retry', cost, error: err.message };
    return { status: 'failed', cost, error: err.message };
  }

  try {
    await assertAiAllowed(null); // kill switch and the global daily cap apply to images too
  } catch (err) {
    return { status: 'pause', cost, pauseReason: `AI unavailable: ${err.reason ?? err.message}` };
  }

  const finalPrompt = buildFinalPrompt(prompt, job.common_prompt, ip.styleOf(job.params?.style));
  const started = Date.now();
  const pod = isPodEndpoint(job.endpoint);
  let raw = null;
  let out;
  try {
    if (pod) {
      const r = await podImage(job, finalPrompt);
      raw = r.raw;
      out = { cost: r.cost };
    } else {
      out = await generateImage({
        endpoint: job.endpoint,
        prompt: finalPrompt,
        negativePrompt: job.negative_prompt,
        width: job.width,
        height: job.height,
        steps: job.steps,
        guidance: Number(job.guidance),
      });
    }
  } catch (err) {
    await logImageCall({
      endpoint: job.endpoint,
      ok: false,
      cost: 0,
      ms: Date.now() - started,
      error: err.message,
    });
    if (err instanceof PodError) {
      // A pod that is gone (time limit, idle exit, stopped at RunPod) pauses the job: Resume rents a new one.
      if (err.gone || !(await podAlive()))
        return {
          status: 'pause',
          cost,
          prompt: finalPrompt,
          pauseReason: 'Rented GPU stopped (time limit or a RunPod problem): Resume rents a new one',
        };
      if (err.retryable) return { status: 'retry', cost, prompt: finalPrompt, error: err.message };
      return { status: 'failed', cost, prompt: finalPrompt, error: `Rented GPU: ${err.message}` };
    }
    if (err instanceof RunpodError && err.rateLimited)
      return {
        status: 'pause',
        cost,
        prompt: finalPrompt,
        pauseReason: 'RunPod rate limit (429): resume later',
      };
    if (err instanceof RunpodError && err.status === 401)
      return { status: 'pause', cost, prompt: finalPrompt, pauseReason: 'RunPod refused the API key (401)' };
    if (err instanceof RunpodError && err.retryable)
      return { status: 'retry', cost, prompt: finalPrompt, error: err.message };
    return { status: 'failed', cost, prompt: finalPrompt, error: `RunPod: ${err.message}` };
  }
  const imageCost = out.cost ?? 0;
  cost += imageCost;
  await logImageCall({ endpoint: job.endpoint, ok: true, cost: imageCost, ms: Date.now() - started });

  let saved;
  try {
    if (!raw)
      raw = 'url' in out.image ? await downloadImage(out.image.url) : Buffer.from(out.image.base64, 'base64');
    const { jpeg, width, height } = await toFeedJpeg(raw, { width: job.width, height: job.height });
    const path = `${article.id}/${randomUUID()}.jpg`;
    const { error } = await bucket().upload(path, jpeg, {
      contentType: 'image/jpeg',
      upsert: false,
      cacheControl: '31536000',
    });
    if (error) throw new Error(`storage: ${error.message}`);
    const url = bucket().getPublicUrl(path).data.publicUrl;
    await attachAiPhoto(article.id, {
      url,
      path,
      width,
      height,
      alt: prompt,
      replaceStock: job.replace_stock,
    });
    saved = url;
  } catch (err) {
    // The image was paid for; a retry would pay again, so the admin decides (Retry failed).
    return { status: 'failed', cost, prompt: finalPrompt, error: String(err.message ?? err).slice(0, 200) };
  }
  return { status: 'done', cost, prompt: finalPrompt, url: saved };
}

// ---------------------------------------------------------------------------
// Job loop
// ---------------------------------------------------------------------------
let busy = false;
let timer = null;

async function jobStatus(id) {
  return unwrap(await db().from('photo_jobs').select('*').eq('id', id).maybeSingle());
}

async function pauseJob(id, reason) {
  await db()
    .from('photo_jobs')
    .update({ status: 'paused', paused_reason: String(reason).slice(0, 200) })
    .eq('id', id)
    .eq('status', 'running')
    .then(unwrap);
  logger.warn({ jobId: id, reason }, 'photo job paused');
}

async function lane(jobId) {
  for (;;) {
    const job = await jobStatus(jobId);
    if (!job || job.status !== 'running') return;
    if (job.budget_usd != null && Number(job.cost_usd) >= Number(job.budget_usd)) {
      await pauseJob(jobId, 'BUDGET_REACHED');
      return;
    }
    const [item] = unwrap(await db().rpc('photo_claim_items', { p_job: jobId, p_n: 1 })) ?? [];
    if (!item) return;
    let r;
    try {
      r = await processItem(job, item);
    } catch (err) {
      logger.error({ err: err.message, itemId: item.id }, 'photo item crashed');
      // Show the database's own message to the admin (e.g. a migration that is not applied yet).
      const detail = err.cause?.message ? `${err.message}: ${err.cause.message}` : (err.message ?? err);
      r = { status: 'failed', cost: 0, error: String(detail).slice(0, 200) };
    }
    if (r.status === 'pause') {
      // Back in the queue (any cost already spent on it stays counted).
      unwrap(
        await db().rpc('photo_finish_item', {
          p_item: item.id,
          p_status: 'pending',
          p_cost: r.cost,
          p_prompt: r.prompt ?? null,
          p_url: null,
          p_error: null,
        }),
      );
      await pauseJob(jobId, r.pauseReason);
      return;
    }
    if (r.status === 'retry') {
      if (item.attempts < MAX_ATTEMPTS) {
        await db().rpc('photo_finish_item', {
          p_item: item.id,
          p_status: 'pending',
          p_cost: r.cost,
          p_prompt: r.prompt ?? null,
          p_url: null,
          p_error: r.error ?? null,
        });
        await sleep(Math.min(60_000, 5_000 * 2 ** (item.attempts - 1)));
        continue;
      }
      r = { ...r, status: 'failed', error: `${r.error} (after ${item.attempts} tries)` };
    }
    unwrap(
      await db().rpc('photo_finish_item', {
        p_item: item.id,
        p_status: r.status,
        p_cost: r.cost,
        p_prompt: r.prompt ?? null,
        p_url: r.url ?? null,
        p_error: r.error ?? null,
      }),
    );
  }
}

async function runJob(job) {
  if (isPodEndpoint(job.endpoint)) return runPodJob(job);
  const n = Math.max(1, Math.min(6, job.concurrency ?? 2));
  await Promise.all(Array.from({ length: n }, () => lane(job.id)));
  unwrap(await db().rpc('photo_job_refresh', { p_job: job.id }));
}

/**
 * Rented-GPU job: rent the pod, wait for its model, run two lanes (one image on the GPU while the other is saved),
 * and ALWAYS terminate the pod afterwards (done, paused, cancelled, budget, error). A resumed job rents a new pod.
 */
async function runPodJob(job) {
  const { count } = await db()
    .from('photo_job_items')
    .select('id', { count: 'exact', head: true })
    .eq('job_id', job.id)
    .eq('status', 'pending');
  if (!count) {
    unwrap(await db().rpc('photo_job_refresh', { p_job: job.id }));
    return;
  }
  try {
    await startPodForJob(job, count);
  } catch (err) {
    logger.warn({ err: err.message, jobId: job.id }, 'photo pod did not start');
    await stopPod(`did not start: ${err.message}`);
    await pauseJob(job.id, podReason(err));
    return;
  }
  try {
    await Promise.all([lane(job.id), lane(job.id)]);
  } finally {
    const after = await jobStatus(job.id).catch(() => null);
    await stopPod(after?.status === 'running' ? 'job finished' : `job ${after?.status ?? 'stopped'}`);
    unwrap(await db().rpc('photo_job_refresh', { p_job: job.id }));
  }
}

/** One tick: continue a running job, else start the oldest queued one. */
export async function photoTick() {
  if (busy || !anyRunpod()) return;
  busy = true;
  try {
    let job = unwrap(
      await db()
        .from('photo_jobs')
        .select('*')
        .eq('status', 'running')
        .order('created_at')
        .limit(1)
        .maybeSingle(),
    );
    if (!job) {
      const next = unwrap(
        await db()
          .from('photo_jobs')
          .select('*')
          .eq('status', 'queued')
          .order('created_at')
          .limit(1)
          .maybeSingle(),
      );
      if (!next) return;
      job = unwrap(
        await db()
          .from('photo_jobs')
          .update({
            status: 'running',
            started_at: next.started_at ?? new Date().toISOString(),
            paused_reason: null,
          })
          .eq('id', next.id)
          .eq('status', 'queued')
          .select('*')
          .maybeSingle(),
      );
      if (!job) return;
    }
    await runJob(job);
  } catch (err) {
    logger.error({ err: err.message }, 'photo worker tick failed');
  } finally {
    busy = false;
  }
}

export function kickPhotoWorker() {
  setTimeout(() => photoTick().catch(() => {}), 50);
}

/** Automatic photos for new articles (setting photo_auto_new, off by default). */
export async function queueAutoPhotos() {
  if (!runpodConfigured() || (await getSetting('photo_auto_new', false)) !== true) return 0;
  const open = unwrap(
    await db()
      .from('photo_jobs')
      .select('id')
      .is('created_by', null)
      .in('status', ['queued', 'running', 'paused'])
      .limit(1),
  );
  if (open?.length) return 0;
  const max = Number(await getSetting('photo_auto_max_per_run', 50)) || 0;
  if (max <= 0) return 0;
  const ids = (unwrap(await db().rpc('photo_auto_candidates', { p_limit: max })) ?? []).map(
    (r) => r.article_id,
  );
  if (!ids.length) return 0;
  const { createJobFromIds } = await import('./photoStudioService.js');
  const job = await createJobFromIds(null, { articleIds: ids, auto: true });
  return job?.total ?? 0;
}

let sweepTimer = null;

export function startPhotoStudioWorker() {
  if (podConfigured()) {
    // Nothing runs yet after a restart: every photo pod left at RunPod is an orphan (it would bill by the hour).
    sweepPods().then((n) => n && logger.warn({ pods: n }, 'photo pods terminated at start-up'));
    sweepTimer = setInterval(() => sweepPods().catch(() => {}), 5 * 60_000);
    sweepTimer.unref();
  }
  if (!anyRunpod()) {
    logger.info('photo studio worker off (no RUNPOD_API_KEY)');
    return;
  }
  db()
    .rpc('photo_recover')
    .then(({ error }) => error && logger.warn({ err: error.message }, 'photo_recover failed'))
    .finally(() => kickPhotoWorker());
  timer = setInterval(() => photoTick().catch(() => {}), 10_000);
  timer.unref();
  const auto = setInterval(
    () => queueAutoPhotos().catch((err) => logger.warn({ err: err.message }, 'auto photos failed')),
    60 * 60_000,
  );
  auto.unref();
}
