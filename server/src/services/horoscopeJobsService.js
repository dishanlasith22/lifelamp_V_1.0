// My Stars, job matching (admin decision, Dec 2026). Rules only (astro/jobMatch.js), free.
// Reads what is already saved: the chart traits, the career guess and the chat-learned real-life traits.
// Gap lessons: the chosen job's gaps (job_gap_lessons_target) + the best jobs' gaps (job_gap_lessons_auto) become
// growth keys with source 'job', for users who accepted the current My Stars terms.
import { z } from 'zod';
import { db } from '../db.js';
import { AppError, fromDbError, unwrap } from '../utils/errors.js';
import { getSetting } from './settingsService.js';
import { requireAccess, syncTraits, TERMS_VERSION } from './horoscopeService.js';
import { getMyCareer } from './horoscopeCareerService.js';
import { DEFAULT_TRAIT_TOPICS, TRAIT_KEYS, TRAITS_VERSION } from './astro/traits.js';
import { gapTopics, matchJob, rankJobs } from './astro/jobMatch.js';
import { JOB_MATCH, JOB_MATCH_VERSION } from './astro/jobMatchConfig.js';

const jobKey = z.string().regex(/^[a-z][a-z0-9_]{1,59}$/);

async function activeJobs() {
  return (
    unwrap(
      await db()
        .from('job_profiles')
        .select('key, labels, traits, fields, work_styles, sort_order')
        .eq('status', 'active')
        .order('sort_order'),
    ) ?? []
  );
}

/** Everything the matcher needs, or null when there is no chart. */
async function loadMe(userId) {
  const chart = unwrap(
    await db().from('horoscope_charts').select('chart, terms_version').eq('user_id', userId).maybeSingle(),
  );
  if (!chart) return null;
  const feed = chart.terms_version === TERMS_VERSION;
  let traits =
    unwrap(await db().from('horoscope_traits').select('trait, rating, rules_version').eq('user_id', userId)) ?? [];
  if (traits.length !== TRAIT_KEYS.length || traits.some((t) => t.rules_version !== TRAITS_VERSION)) {
    traits = (await syncTraits(userId, chart.chart, feed)).traits.map((t) => ({ trait: t.key, rating: t.rating }));
  }
  const [{ career }, life, target] = await Promise.all([
    getMyCareer(userId),
    db().from('user_life_traits').select('trait, value').eq('user_id', userId).eq('muted', false),
    db().from('user_job_targets').select('job_key').eq('user_id', userId).maybeSingle(),
  ]);
  return {
    feed,
    ratings: new Map(traits.map((t) => [t.trait, t.rating])),
    career,
    life: new Map((unwrap(life) ?? []).map((r) => [r.trait, { value: r.value }])),
    target: unwrap(target)?.job_key ?? null,
  };
}

const num = async (key, dflt) => {
  const n = Number(await getSetting(key, dflt));
  return Number.isFinite(n) && n >= 0 ? Math.min(n, 6) : dflt;
};

/** Make the 'job' growth keys match the gaps; returns the lessons now fed by jobs. */
async function syncJobKeys(userId, me, ranked, limits) {
  if (me.feed) {
    const saved = await getSetting('horoscope_trait_topics', DEFAULT_TRAIT_TOPICS);
    const map = { ...DEFAULT_TRAIT_TOPICS, ...(saved && typeof saved === 'object' ? saved : {}) };
    const wanted = [...new Set(Object.values(map).flat())];
    const [active, other] = await Promise.all([
      db().from('taxonomy_topics').select('topic_key').in('topic_key', wanted).eq('active', true),
      // Topics the user already gets from chat or the chart, or muted: not fed again by jobs.
      db()
        .from('user_growth_keys')
        .select('topic_key, source, muted, deleted_at')
        .eq('user_id', userId),
    ]);
    const taken = new Set(
      (unwrap(other) ?? [])
        .filter((k) => k.muted || (k.source !== 'job' && !k.deleted_at))
        .map((k) => k.topic_key),
    );
    const usable = new Set((unwrap(active) ?? []).map((r) => r.topic_key).filter((k) => !taken.has(k)));
    const targetMatch = me.target ? ranked.find((m) => m.key === me.target) : null;
    const fromTarget = targetMatch
      ? gapTopics([targetMatch], map, usable, limits.target)
      : [];
    const rest = new Set([...usable].filter((k) => !fromTarget.includes(k)));
    const top = ranked.filter((m) => m.total !== null).slice(0, JOB_MATCH.autoTopJobs);
    const fromTop = gapTopics(top, map, rest, limits.auto);
    const { error } = await db().rpc('save_job_growth_keys', {
      p_user: userId,
      p_topics: [...fromTarget, ...fromTop],
    });
    if (error) throw fromDbError(error);
  }
  const keys =
    unwrap(
      await db()
        .from('user_growth_keys')
        .select('topic_key')
        .eq('user_id', userId)
        .eq('source', 'job')
        .eq('muted', false)
        .is('deleted_at', null),
    ) ?? [];
  if (!keys.length) return [];
  const labels =
    unwrap(
      await db()
        .from('taxonomy_topics')
        .select('topic_key, labels')
        .in(
          'topic_key',
          keys.map((k) => k.topic_key),
        ),
    ) ?? [];
  return labels.map((l) => ({ topicKey: l.topic_key, labels: l.labels }));
}

const brief = (m) => ({
  key: m.key,
  total: m.total,
  parts: {
    traits: m.parts.traits.score,
    methods: m.parts.methods.score,
    life: m.parts.life.score,
  },
});

/** GET /horoscope/jobs: best jobs, every job for the dropdown, the chosen job and the lessons jobs feed. */
export async function getMyJobs(userId) {
  await requireAccess(userId);
  const me = await loadMe(userId);
  if (!me) return { jobs: null };
  const jobs = await activeJobs();
  const ranked = rankJobs(jobs, me);
  const limits = {
    target: await num('job_gap_lessons_target', 3),
    auto: await num('job_gap_lessons_auto', 2),
  };
  const lessons = await syncJobKeys(userId, me, ranked, limits);
  const labels = new Map(jobs.map((j) => [j.key, j.labels]));
  return {
    jobs: {
      version: JOB_MATCH_VERSION,
      weights: JOB_MATCH.weights,
      top: ranked.slice(0, JOB_MATCH.topList).map((m) => ({ ...brief(m), labels: labels.get(m.key) })),
      all: jobs.map((j) => ({ key: j.key, labels: j.labels })),
      target: me.target && labels.has(me.target) ? me.target : null,
      lifeTraits: me.life.size,
      feed: me.feed,
      limits,
      lessons,
    },
  };
}

/** GET /horoscope/jobs/:key: the three parts of one job in detail. */
export async function getJobMatch(userId, key) {
  await requireAccess(userId);
  const k = jobKey.parse(key);
  const me = await loadMe(userId);
  if (!me) throw new AppError(404, 'NO_CHART', 'Save your chart first.');
  const job = (await activeJobs()).find((j) => j.key === k);
  if (!job) throw new AppError(404, 'NOT_FOUND', 'Job not found');
  const m = matchJob(job, me);
  return {
    match: {
      ...m,
      labels: job.labels,
      fields: job.fields,
      workStyles: job.work_styles,
      weights: JOB_MATCH.weights,
      target: me.target === job.key,
    },
  };
}

/** PUT /horoscope/jobs/target { jobKey | null }: prepare for this job (its gaps feed lessons) or stop. */
export async function setJobTarget(userId, body) {
  await requireAccess(userId);
  const { jobKey: k } = z.object({ jobKey: jobKey.nullable() }).strict().parse(body);
  const chart = unwrap(await db().from('horoscope_charts').select('user_id').eq('user_id', userId).maybeSingle());
  if (!chart) throw new AppError(404, 'NO_CHART', 'Save your chart first.');
  if (k === null) {
    unwrap(await db().from('user_job_targets').delete().eq('user_id', userId));
  } else {
    const job = unwrap(
      await db().from('job_profiles').select('key').eq('key', k).eq('status', 'active').maybeSingle(),
    );
    if (!job) throw new AppError(404, 'NOT_FOUND', 'Job not found');
    unwrap(
      await db()
        .from('user_job_targets')
        .upsert({ user_id: userId, job_key: k, created_at: new Date().toISOString() }, { onConflict: 'user_id' }),
    );
  }
  return getMyJobs(userId);
}
