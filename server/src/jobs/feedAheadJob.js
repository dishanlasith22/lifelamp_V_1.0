import { db } from '../db.js';
import { logger } from '../logger.js';
import { unwrap } from '../utils/errors.js';
import { getSetting } from '../services/settingsService.js';
import { defaultWordRange } from '../services/catalogArticleService.js';
import { isClaudeModel } from '../services/claudeClient.js';
import { PAUSED_BY_ADMIN, defaultModel, estimate, studioModels } from '../services/admin/studioV2Service.js';
import { kickStudioWorker } from '../services/admin/studioWorker.js';

// Articles made ahead of readers (admin decision, 0030): the feed never calls AI, so every followed topic is
// kept `feed_ahead_articles` (20) articles ahead of its furthest reader in every language in use. The plan
// comes from the database (feed_ahead_plan); the writing is done by the Content studio worker as ordinary
// jobs (Claude: one half-price batch). One run at a time: nothing new is queued while an earlier automatic
// job is still queued or running. Admin switch `feed_ahead_enabled`; at most `feed_ahead_max_per_run`
// items per run.
export const AUTO_TAG = 'feed_ahead';

/**
 * Why no new job may be queued now, or null. An automatic job the worker paused by itself (no Claude credit, model
 * busy, daily cap) is put back in the queue, so it goes on by itself once the cause is gone; one paused by an admin
 * stays paused. After a job in which every article failed, nothing new is queued for a day.
 */
async function autoJobBlock() {
  const jobs = () =>
    db().from('generation_jobs').select('id, status, paused_reason, done, failed, finished_at');
  const open = unwrap(
    await jobs().in('status', ['queued', 'running', 'paused']).eq('params->>auto', AUTO_TAG).limit(50),
  );
  if (open.length) {
    const paused = open.filter((j) => j.status === 'paused' && j.paused_reason !== PAUSED_BY_ADMIN);
    if (!paused.length || paused.length < open.length) return { skipped: 'job_open' };
    unwrap(
      await db()
        .from('generation_jobs')
        .update({ status: 'queued', paused_reason: null })
        .in(
          'id',
          paused.map((j) => j.id),
        )
        .eq('status', 'paused'),
    );
    kickStudioWorker();
    return { resumed: paused.length };
  }
  const [last] = unwrap(
    await jobs()
      .eq('status', 'completed')
      .eq('params->>auto', AUTO_TAG)
      .order('finished_at', { ascending: false })
      .limit(1),
  );
  if (last?.failed > 0 && !last.done && Date.now() - new Date(last.finished_at) < 24 * 3_600_000)
    return { skipped: 'last_job_failed' };
  return null;
}

async function createJob(type, ids, lang) {
  const model = defaultModel(type);
  if (!model || !studioModels().includes(model)) return null;
  const batch = isClaudeModel(model);
  const est = await estimate({ type, model, count: ids.length, batch });
  const words = await defaultWordRange();
  const args =
    type === 'generate'
      ? {
          p_actor: null,
          p_title_ids: ids,
          p_model: model,
          p_concurrency: 2,
          p_words_min: words.min,
          p_words_max: words.max,
          p_est: est.totalUsd,
          p_batch: batch,
        }
      : {
          p_actor: null,
          p_lang: lang,
          p_article_ids: ids,
          p_model: model,
          p_concurrency: 2,
          p_est: est.totalUsd,
          p_batch: batch,
        };
  const r = unwrap(
    await db().rpc(type === 'generate' ? 'studio_create_generate_job' : 'studio_create_translate_job', args),
  );
  if (!r?.job_id) return null;
  const job = unwrap(await db().from('generation_jobs').select('params').eq('id', r.job_id).single());
  await db()
    .from('generation_jobs')
    .update({ params: { ...(job?.params ?? {}), auto: AUTO_TAG } })
    .eq('id', r.job_id)
    .then(unwrap);
  return { jobId: r.job_id, total: r.total, type, lang: lang ?? 'en', model };
}

/** One run: plan from the database, then queue at most one generate job and one translate job per language. */
export async function runFeedAhead() {
  const [enabled, kill, buffer, max] = await Promise.all([
    getSetting('feed_ahead_enabled', true),
    getSetting('ai_kill_switch', false),
    getSetting('feed_ahead_articles', 20),
    getSetting('feed_ahead_max_per_run', 100),
  ]);
  if (enabled === false) return { skipped: 'off' };
  if (kill === true) return { skipped: 'kill_switch' };
  const block = await autoJobBlock();
  if (block) return block;
  const plan =
    unwrap(await db().rpc('feed_ahead_plan', { p_buffer: Number(buffer) || 0, p_max: Number(max) || 0 })) ??
    [];
  if (!plan.length) return { jobs: [] };
  const titles = plan.filter((p) => p.kind === 'generate').map((p) => p.item_id);
  const byLang = new Map();
  for (const p of plan.filter((x) => x.kind === 'translate')) {
    if (!byLang.has(p.lang)) byLang.set(p.lang, []);
    byLang.get(p.lang).push(p.item_id);
  }
  const jobs = [];
  if (titles.length) jobs.push(await createJob('generate', titles));
  for (const [lang, ids] of byLang) jobs.push(await createJob('translate', ids, lang));
  const made = jobs.filter(Boolean);
  if (made.length) {
    logger.info({ jobs: made }, 'feed ahead: articles queued');
    kickStudioWorker();
  }
  return { jobs: made };
}

export function startFeedAheadJob() {
  const tick = () =>
    runFeedAhead().catch((err) =>
      logger.error({ err: err.cause?.message ?? err.message ?? err }, 'feed ahead job failed'),
    );
  setTimeout(tick, 90_000).unref();
  setInterval(tick, 60 * 60_000).unref();
}
