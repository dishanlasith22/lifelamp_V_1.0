// Content studio v2 worker: runs title-generation and translation jobs in the API process.
// DECISION: an in-process worker (like the other jobs in this app) rather than an Edge Function: the stack is
// Express on one Render instance, the Gemini key already lives here, and every step is stored in Postgres
// (generation_job_items), so a restart, a closed browser or a pause loses nothing: the next run continues with
// the items still pending. One job runs at a time with `concurrency` parallel lanes. Items are claimed with
// `for update skip locked`, so even two API instances would never write the same title twice.
import { db } from '../../db.js';
import { logger } from '../../logger.js';
import { unwrap } from '../../utils/errors.js';
import { AiUnavailableError } from '../geminiService.js';
import { generateCatalogArticle, translateCatalogArticle } from '../catalogArticleService.js';

export const MAX_ATTEMPTS = 4; // first try + 3 retries with backoff
const STATUS_CHECK_MS = 1500;

let sleeper = (ms) => new Promise((r) => setTimeout(r, ms));
/** Tests replace the backoff wait. */
export const setWorkerSleep = (fn) => {
  sleeper = fn;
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
    kickStudioWorker();
  } catch (err) {
    logger.warn({ err: err.message }, 'studio worker: could not recover (migration 0016 not applied?)');
  }
}

const update = (id, patch) => db().from('generation_jobs').update(patch).eq('id', id).then(unwrap);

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
  const lanes = Math.max(1, Math.min(10, job.concurrency ?? 1));
  await Promise.all(Array.from({ length: lanes }, (_, i) => lane(job, ctl, i)));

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
      await db().rpc('studio_release_item', { p_item: items[0].id, p_error: 'worker error' });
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
        await db().rpc('studio_release_item', { p_item: item.id, p_error: null });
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
        await db().rpc('studio_release_item', { p_item: item.id, p_error: describe(r, job.model) });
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
        await db().rpc('studio_release_item', { p_item: item.id, p_error: describe(r, job.model) });
        return;
      }
    }
  }
}
