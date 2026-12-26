// Content studio v2 worker: runs title-generation and translation jobs in the API process.
// DECISION: an in-process worker (like the other jobs in this app) rather than an Edge Function: the stack is
// Express on one Render instance, the Gemini key already lives here, and every step is stored in Postgres
// (generation_job_items), so a restart, a closed browser or a pause loses nothing: the next run continues with
// the items still pending. One job runs at a time with `concurrency` parallel lanes. Items are claimed with
// `for update skip locked`, so even two API instances would never write the same title twice.
import { db } from '../../db.js';
import { logger } from '../../logger.js';
import { unwrap } from '../../utils/errors.js';
import { AiUnavailableError, assertAiAllowed } from '../geminiService.js';
import {
  buildGenerateRequest,
  buildTranslateRequest,
  generateCatalogArticle,
  saveGeneratedArticle,
  saveTranslation,
  translateCatalogArticle,
} from '../catalogArticleService.js';
import {
  BATCH_PRICE_FACTOR,
  buildClaudeParams,
  cancelClaudeBatch,
  claudeBatchResults,
  createClaudeBatch,
  getClaudeBatch,
  readClaudeMessage,
} from '../claudeClient.js';
import { logAiCall } from '../aiUsageService.js';
import { catalogArticleZod, translationZod } from '../schemas/article.js';
import * as gen from '../prompts/articleGenerate.v2.js';
import * as tr from '../prompts/articleTranslate.v2.js';

export const MAX_ATTEMPTS = 4; // first try + 3 retries with backoff
const STATUS_CHECK_MS = 1500;

let sleeper = (ms) => new Promise((r) => setTimeout(r, ms));
/** Tests replace the backoff wait. */
export const setWorkerSleep = (fn) => {
  sleeper = fn;
};
// How often an open Claude batch is checked (Anthropic: most batches end within 1 hour).
let batchPollMs = 60_000;
/** Tests shorten the batch polling interval. */
export const setBatchPollMs = (ms) => {
  batchPollMs = ms;
};

let running = false;
let current = Promise.resolve();
/** Tests wait for the worker to go idle. */
export const waitForStudioWorker = () => current;

export function kickStudioWorker() {
  if (running) return;
  running = true;
  current = loop()
    .catch((err) => logger.error({ err }, 'studio worker stopped'))
    .finally(() => {
      running = false;
    });
}

/** At start-up: items left running by a crash go back to pending, then the worker continues. */
export async function recoverStudioJobs() {
  try {
    const { data, error } = await db().rpc('studio_recover');
    if (error) throw error;
    if (data) logger.info({ items: data }, 'studio worker: items re-queued after restart');
    // Items of a job cancelled just before the restart must not wait in a queue nobody works on.
    const left =
      unwrap(
        await db()
          .from('generation_job_items')
          .select('job_id, job:generation_jobs!inner(status)')
          .eq('status', 'pending')
          .eq('job.status', 'cancelled')
          .limit(1000),
      ) ?? [];
    for (const id of new Set(left.map((i) => i.job_id))) await dropIfCancelled(id);
    kickStudioWorker();
  } catch (err) {
    logger.warn({ err: err.message }, 'studio worker: could not recover (migration 0016 not applied?)');
  }
}

const update = (id, patch) => db().from('generation_jobs').update(patch).eq('id', id).then(unwrap);

/**
 * Give unfinished items back. A cancelled job has no queue any more: `studio_cancel_job` could not see items the
 * worker was holding at that moment, so they are dropped here and their titles can be picked again.
 */
async function releaseItems(jobId, items, error = null) {
  for (let i = 0; i < items.length; i += 20)
    await Promise.all(
      items
        .slice(i, i + 20)
        .map((item) => db().rpc('studio_release_item', { p_item: item.id, p_error: error }).then(unwrap)),
    );
  await dropIfCancelled(jobId);
}

async function dropIfCancelled(jobId) {
  const j = unwrap(await db().from('generation_jobs').select('status').eq('id', jobId).maybeSingle());
  if (j?.status !== 'cancelled') return;
  for (;;) {
    const items =
      unwrap(
        await db()
          .from('generation_job_items')
          .select('id, title_id')
          .eq('job_id', jobId)
          .eq('status', 'pending')
          .limit(100),
      ) ?? [];
    if (!items.length) return;
    const titles = items.map((i) => i.title_id).filter(Boolean);
    if (titles.length) {
      // Same rule as studio_cancel_job: a title that had failed before is "failed" again, others "pending".
      const reset = (status) =>
        db().from('article_titles').update({ status }).in('id', titles).eq('status', 'queued');
      await reset('failed').not('error', 'is', null).then(unwrap);
      await reset('pending').then(unwrap);
    }
    await db()
      .from('generation_job_items')
      .update({ status: 'cancelled', finished_at: new Date().toISOString() })
      .in(
        'id',
        items.map((i) => i.id),
      )
      .eq('status', 'pending')
      .then(unwrap);
  }
}

async function loop() {
  for (;;) {
    // Running jobs first (interrupted by a restart), then the oldest queued one.
    const job = unwrap(
      await db()
        .from('generation_jobs')
        .select('*')
        .in('type', ['generate', 'translate'])
        .in('status', ['running', 'queued'])
        .order('status', { ascending: false })
        .order('created_at')
        .limit(1)
        .maybeSingle(),
    );
    if (!job) return;
    await runJob(job);
  }
}

export async function runJob(job) {
  const now = new Date().toISOString();
  await update(job.id, {
    status: 'running',
    started_at: job.started_at ?? now,
    run_started_at: now,
    run_base_done: job.done,
    paused_reason: null,
    error: null,
  });
  const ctl = { stop: null, reason: null, checkedAt: 0 };
  if (job.batch) {
    await runBatchJob(job, ctl);
  } else {
    const lanes = Math.max(1, Math.min(10, job.concurrency ?? 1));
    await Promise.all(Array.from({ length: lanes }, (_, i) => lane(job, ctl, i)));
  }

  if (ctl.stop === 'pause') {
    // Stopped by the worker itself (rate limit, AI switched off / daily cap): the admin resumes later.
    await db()
      .from('generation_jobs')
      .update({ status: 'paused', paused_reason: ctl.reason, current_item: null })
      .eq('id', job.id)
      .eq('status', 'running')
      .then(unwrap);
    return;
  }
  if (ctl.stop) return; // paused or cancelled by an admin
  const { count } = await db()
    .from('generation_job_items')
    .select('id', { count: 'exact', head: true })
    .eq('job_id', job.id)
    .in('status', ['pending', 'running']);
  if (!count) {
    await db()
      .from('generation_jobs')
      .update({ status: 'completed', current_item: null, finished_at: new Date().toISOString() })
      .eq('id', job.id)
      .eq('status', 'running')
      .then(unwrap);
  }
}

/** Has the job been paused / cancelled (by an admin) or stopped by the worker? Checked at most every 1.5 s. */
async function shouldStop(jobId, ctl) {
  if (ctl.stop) return true;
  if (Date.now() - ctl.checkedAt > STATUS_CHECK_MS) {
    ctl.checkedAt = Date.now();
    const j = unwrap(await db().from('generation_jobs').select('status').eq('id', jobId).maybeSingle());
    if (j?.status !== 'running') ctl.stop = 'external';
  }
  return Boolean(ctl.stop);
}

async function lane(job, ctl, index) {
  if (index) await sleeper(index * 250); // stagger the first calls a little
  for (;;) {
    if (await shouldStop(job.id, ctl)) return;
    const items = unwrap(await db().rpc('studio_claim_items', { p_job: job.id, p_n: 1 })) ?? [];
    if (!items.length) return;
    try {
      await processItem(job, items[0], ctl);
    } catch (err) {
      // A database error: give the item back so it is not stuck as "running", and stop this lane.
      logger.error({ err, item: items[0].id }, 'studio worker: item crashed');
      await releaseItems(job.id, [items[0]], 'worker error');
      return;
    }
  }
}

const backoffMs = (attempt, rateLimited) =>
  Math.min(rateLimited ? 90_000 : 30_000, (rateLimited ? 15_000 : 2_000) * 2 ** (attempt - 1)) +
  Math.floor(Math.random() * 1000);

const providerName = (model) => (/^claude-/.test(String(model ?? '')) ? 'Claude' : 'Gemini');

const describe = (r, model) => {
  const p = providerName(model);
  if (r.reason === 'error') return r.errorStatus ? `${p} error ${r.errorStatus}` : `${p} error`;
  if (r.reason === 'invalid_json') return 'The model did not return valid JSON';
  if (r.reason === 'safety_block') return `Blocked by ${p} safety filters`;
  if (r.reason === 'insufficient_theory') return 'No established theory or source (the model declined)';
  if (r.reason === 'quiz_mismatch') return 'Translated quiz did not match the original';
  if (r.status === 'locked') return 'Being written by another request';
  return r.reason ?? r.status;
};

async function itemLabel(job, item) {
  if (job.type === 'generate') {
    const t = unwrap(await db().from('article_titles').select('title').eq('id', item.title_id).maybeSingle());
    return t?.title ?? '';
  }
  const a = unwrap(await db().from('articles').select('title').eq('id', item.article_id).maybeSingle());
  return `${a?.title ?? ''} → ${job.lang_code}`;
}

const finish = (item, status, error, resultId, u) =>
  db()
    .rpc('studio_finish_item', {
      p_item: item.id,
      p_status: status,
      p_error: error,
      p_result: resultId ?? null,
      p_in: u.input,
      p_out: u.output,
      p_cost: Number(u.cost.toFixed(6)),
    })
    .then(unwrap);

async function processItem(job, item, ctl) {
  await update(job.id, { current_item: (await itemLabel(job, item)).slice(0, 200) });
  const words = job.words_min && job.words_max ? { min: job.words_min, max: job.words_max } : null;
  const usage = { input: 0, output: 0, cost: 0 };

  for (let attempt = 1; ; attempt++) {
    let r;
    try {
      r =
        job.type === 'generate'
          ? await generateCatalogArticle(item.title_id, { jobId: job.id, model: job.model, words })
          : await translateCatalogArticle(item.article_id, job.lang_code, {
              jobId: job.id,
              model: job.model,
            });
    } catch (err) {
      if (err instanceof AiUnavailableError) {
        // Kill switch or daily cap: keep the item for later and pause the whole job.
        await releaseItems(job.id, [item]);
        ctl.stop = 'pause';
        ctl.reason = `AI unavailable: ${err.reason}`;
        return;
      }
      throw err;
    }
    usage.input += r.usage?.input ?? 0;
    usage.output += r.usage?.output ?? 0;
    usage.cost += r.usage?.cost ?? 0;

    if (r.status === 'created') return finish(item, 'done', null, r.articleId ?? r.translationId, usage);
    if (r.status === 'exists')
      return finish(item, 'skipped', 'Already exists', r.articleId ?? r.translationId, usage);

    // 429 (quota), 503 (Gemini "high demand") and 529 (Claude overloaded) need a long wait, not a quick retry.
    const overloaded = [429, 503, 529].includes(r.errorStatus);
    // A refusal is sometimes random (temperature): one more try, then it fails.
    const refusal = r.reason === 'insufficient_theory';
    const retryable =
      overloaded ||
      r.status === 'locked' ||
      ['error', 'invalid_json', 'quiz_mismatch'].includes(r.reason ?? '') ||
      (refusal && attempt < 2);
    if (!retryable || attempt >= MAX_ATTEMPTS) {
      if (overloaded) {
        // DECISION: a busy or rate-limited model is not the title's fault: the item goes back to the queue
        // (never marked failed) and the job pauses; "Resume" continues later.
        await releaseItems(job.id, [item], describe(r, job.model));
        ctl.stop = 'pause';
        const p = providerName(job.model);
        ctl.reason =
          r.errorStatus === 429
            ? `${p} rate limit (429): paused, nothing was lost. Press Resume later or use fewer parallel calls.`
            : `${p} is busy (${r.errorStatus} overloaded): paused, nothing was lost. Press Resume later, or pick another model.`;
        return;
      }
      await finish(item, 'failed', describe(r, job.model), null, usage);
      return;
    }
    const rateLimited = overloaded;
    // Wait, in short steps so a pause or cancel takes effect quickly.
    let left = backoffMs(attempt, rateLimited);
    while (left > 0) {
      const step = Math.min(2000, left);
      await sleeper(step);
      left -= step;
      if (await shouldStop(job.id, ctl)) {
        await releaseItems(job.id, [item], describe(r, job.model));
        return;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Claude batch jobs (migration 0022): all pending items go to Anthropic as ONE Message Batch (50% price).
// DECISION: batch items are not retried automatically (each retry would be another batch and another wait);
// failed items stay failed and "Retry failed" sends them in a new batch.
// ---------------------------------------------------------------------------
const CLAIM_CHUNK = 500;

async function runBatchJob(job, ctl) {
  let batchId = job.batch_id;
  if (!batchId) {
    batchId = await submitBatch(job, ctl);
    if (!batchId) return; // nothing to send, or paused (ctl says why)
  }
  // Wait for Anthropic to finish, checking every batchPollMs; a pause or cancel stops waiting at once.
  for (;;) {
    let b;
    try {
      b = await getClaudeBatch(batchId);
    } catch (err) {
      ctl.stop = 'pause';
      ctl.reason = `Could not reach Claude to check the batch (${err?.status ?? err?.name ?? 'error'}). Nothing was lost: press Resume later.`;
      return;
    }
    const c = b.request_counts ?? {};
    const finished = (c.succeeded ?? 0) + (c.errored ?? 0) + (c.canceled ?? 0) + (c.expired ?? 0);
    const total = finished + (c.processing ?? 0);
    await update(job.id, {
      batch_status: b.processing_status,
      current_item: `Batch at Claude: ${finished} of ${total} written (results within 24 h, usually under 1 h)`,
    });
    if (b.processing_status === 'ended') break;
    let left = batchPollMs;
    while (left > 0) {
      const step = Math.min(2000, left);
      await sleeper(step);
      left -= step;
      if (await shouldStop(job.id, ctl)) return; // the batch keeps running at Anthropic; Resume collects it
    }
  }
  await collectBatch(job, batchId);
}

/** Claim every pending item, build the prompts and send them as one batch. Returns the batch id. */
async function submitBatch(job, ctl) {
  try {
    await assertAiAllowed(null);
  } catch (err) {
    if (!(err instanceof AiUnavailableError)) throw err;
    ctl.stop = 'pause';
    ctl.reason = `AI unavailable: ${err.reason}`;
    return null;
  }
  const words = job.words_min && job.words_max ? { min: job.words_min, max: job.words_max } : null;
  const requests = [];
  const claimed = [];
  for (;;) {
    const items = unwrap(await db().rpc('studio_claim_items', { p_job: job.id, p_n: CLAIM_CHUNK })) ?? [];
    if (!items.length) break;
    for (const [i, item] of items.entries()) {
      // Building hundreds of prompts takes minutes: a pause or cancel meanwhile must not send (and pay) the batch.
      if (await shouldStop(job.id, ctl)) {
        await releaseItems(job.id, [...claimed, ...items.slice(i)]);
        return null;
      }
      const req =
        job.type === 'generate'
          ? await buildGenerateRequest(item.title_id, { words })
          : await buildTranslateRequest(item.article_id, job.lang_code);
      if (req.status === 'exists') {
        await finish(item, 'skipped', 'Already exists', req.articleId ?? req.translationId, zero());
        continue;
      }
      if (req.status !== 'ready') {
        await finish(item, 'failed', req.reason ?? 'invalid', null, zero());
        continue;
      }
      claimed.push(item);
      requests.push({
        custom_id: String(item.id),
        params: buildClaudeParams({
          model: job.model,
          systemPrompt: req.systemPrompt,
          contents: [{ role: 'user', parts: [{ text: req.userContent }] }],
          responseSchema: req.responseSchema,
          noThinking: job.type === 'generate',
        }),
      });
    }
  }
  if (!requests.length) return null;
  ctl.checkedAt = 0; // look again right before paying
  if (await shouldStop(job.id, ctl)) {
    await releaseItems(job.id, claimed);
    return null;
  }
  let batch;
  try {
    batch = await createClaudeBatch(requests);
  } catch (err) {
    // Not sent: every item goes back to the queue and the job pauses.
    await releaseItems(job.id, claimed);
    ctl.stop = 'pause';
    ctl.reason = `Claude did not accept the batch (${err?.status ?? err?.name ?? 'error'}): paused, nothing was lost. Press Resume later.`;
    logger.warn(
      { status: err?.status, detail: String(err?.message ?? '').slice(0, 300) },
      'batch create failed',
    );
    return null;
  }
  await update(job.id, {
    batch_id: batch.id,
    batch_status: batch.processing_status,
    batch_submitted_at: new Date().toISOString(),
    current_item: `Batch sent to Claude: ${requests.length} items`,
  });
  logger.info({ job: job.id, batch: batch.id, items: requests.length }, 'studio batch submitted');
  const now = unwrap(await db().from('generation_jobs').select('status').eq('id', job.id).maybeSingle());
  if (now?.status === 'cancelled') {
    // Cancelled in the moment the batch was being sent: stop it at Anthropic too.
    ctl.stop = 'external';
    try {
      await cancelClaudeBatch(batch.id);
    } catch (err) {
      logger.warn({ status: err?.status, batch: batch.id }, 'could not cancel the Claude batch');
    }
    await update(job.id, { batch_id: null, current_item: null });
    await releaseItems(job.id, claimed);
    return null;
  }
  return batch.id;
}

const zero = () => ({ input: 0, output: 0, cost: 0 });

const parseJson = (text) =>
  JSON.parse(
    String(text)
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/```$/, ''),
  );

/** Save every result of an ended batch, then clear batch_id so leftover pending items get a new batch. */
async function collectBatch(job, batchId) {
  const running = unwrap(
    await db().from('generation_job_items').select('*').eq('job_id', job.id).eq('status', 'running'),
  );
  const byId = new Map(running.map((i) => [String(i.id), i]));
  const words = job.words_min && job.words_max ? { min: job.words_min, max: job.words_max } : null;
  const purpose = job.type === 'generate' ? 'article' : 'translation';
  const promptVersion = job.type === 'generate' ? gen.PROMPT_VERSION : tr.PROMPT_VERSION;

  for await (const r of await claudeBatchResults(batchId)) {
    const item = byId.get(r.custom_id);
    if (!item) continue;
    byId.delete(r.custom_id);
    try {
      await saveBatchResult(job, item, r.result, { words, purpose, promptVersion });
    } catch (err) {
      logger.error({ err, item: item.id }, 'studio batch: saving a result failed');
      await finish(item, 'failed', 'worker error while saving', null, zero());
    }
  }
  // An item with no result at all (should not happen) fails, so the job can finish.
  for (const item of byId.values()) await finish(item, 'failed', 'No result in the batch', null, zero());
  await update(job.id, { batch_id: null, batch_status: 'ended', current_item: null });
}

async function saveBatchResult(job, item, result, { words, purpose, promptVersion }) {
  if (result.type !== 'succeeded') {
    const why =
      result.type === 'errored'
        ? `Claude error: ${result.error?.error?.type ?? 'error'}`
        : `Batch request ${result.type}`; // canceled | expired
    return finish(item, 'failed', why, null, zero());
  }
  const msg = readClaudeMessage(result.message);
  const cost =
    (await logAiCall({
      user_id: null,
      purpose,
      ai_role: null,
      prompt_version: promptVersion,
      job_id: job.id,
      model: job.model,
      input_tokens: msg.usage.input,
      output_tokens: msg.usage.output,
      total_tokens: (msg.usage.input ?? 0) + (msg.usage.output ?? 0),
      latency_ms: null,
      success: !msg.blocked,
      error_code: msg.blocked ? 'safety_block' : null,
      cost_factor: BATCH_PRICE_FACTOR,
    })) ?? 0;
  const usage = { input: msg.usage.input ?? 0, output: msg.usage.output ?? 0, cost };
  if (msg.blocked)
    return finish(item, 'failed', describe({ reason: 'safety_block' }, job.model), null, usage);

  let data;
  try {
    data = (job.type === 'generate' ? catalogArticleZod : translationZod).parse(parseJson(msg.text));
  } catch {
    return finish(item, 'failed', describe({ reason: 'invalid_json' }, job.model), null, usage);
  }
  const meta = {
    model: job.model,
    input_tokens: usage.input,
    output_tokens: usage.output,
    cost_usd: usage.cost,
    generation_job_id: job.id,
  };
  const req =
    job.type === 'generate'
      ? await buildGenerateRequest(item.title_id, { words, lookUp: false })
      : await buildTranslateRequest(item.article_id, job.lang_code);
  if (req.status === 'exists')
    return finish(item, 'skipped', 'Already exists', req.articleId ?? req.translationId, usage);
  if (req.status !== 'ready') return finish(item, 'failed', req.reason ?? 'invalid', null, usage);
  const out =
    job.type === 'generate'
      ? await saveGeneratedArticle(req.ctx, data, meta)
      : await saveTranslation(req.ctx, data, meta);
  if (out.status === 'created') return finish(item, 'done', null, out.articleId ?? out.translationId, usage);
  if (out.status === 'exists') return finish(item, 'skipped', 'Already exists', null, usage);
  return finish(item, 'failed', describe(out, job.model), null, usage);
}
