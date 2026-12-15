import { db } from '../db.js';
import { logger } from '../logger.js';
import { AppError, unwrap } from '../utils/errors.js';
import { localDateString } from '../utils/time.js';
import { countCallsToday } from './aiUsageService.js';
import { AiUnavailableError } from './geminiService.js';
import {
  generateArticle,
  isNegativeCached,
  cacheKeyOf,
  needsReview,
  translateArticle,
} from './articleGeneratorService.js';
import { generateCatalogArticle, isSensitive, translateCatalogArticle } from './catalogArticleService.js';
import { getSetting } from './settingsService.js';
import { getUserById } from './userService.js';

// At most this many cache misses are started per feed request (cost + latency control).
const MAX_MISSES_PER_REQUEST = 2;

const ARTICLE_COLS =
  'id, topic_key, feed_type, lesson_index, language, title, summary, body_md, theory_name, discipline, ' +
  'source_refs, confidence, quiz, action_step, dimension_tags, machine_translated';

// Background generations started by feed requests. Exposed so tests can wait for them.
const background = new Set();
export const drainBackgroundJobs = () => Promise.allSettled([...background]);
function runInBackground(fn) {
  const p = fn()
    .catch((err) => {
      if (!(err instanceof AiUnavailableError)) logger.error({ err }, 'background article job failed');
    })
    .finally(() => background.delete(p));
  background.add(p);
}

async function todaysCards(userId, day) {
  const rows = unwrap(
    await db()
      .from('user_delivered_articles')
      .select(`article_id, feedback, articles_library (${ARTICLE_COLS})`)
      .eq('user_id', userId)
      .eq('delivered_on', day),
  );
  const ids = rows.map((r) => r.article_id);
  const [progress, topics] = await Promise.all([
    ids.length
      ? db()
          .from('user_article_progress')
          .select('article_id, quiz_score, action_done')
          .eq('user_id', userId)
          .in('article_id', ids)
          .then(unwrap)
      : [],
    ids.length
      ? db()
          .from('taxonomy_topics')
          .select('topic_key, labels')
          .in('topic_key', [...new Set(rows.map((r) => r.articles_library?.topic_key).filter(Boolean))])
          .then(unwrap)
      : [],
  ]);
  const prog = new Map(progress.map((p) => [p.article_id, p]));
  const labels = new Map(topics.map((t) => [t.topic_key, t.labels]));
  return rows
    .filter((r) => r.articles_library)
    .map((r) => ({
      ...r.articles_library,
      topic_labels: labels.get(r.articles_library.topic_key) ?? null,
      feedback: r.feedback,
      progress: prog.has(r.article_id)
        ? { quizScore: prog.get(r.article_id).quiz_score, actionDone: prog.get(r.article_id).action_done }
        : null,
    }));
}

/**
 * Today's feed (Objective 1, DB-first). Cards already delivered today are returned as-is (stable
 * through the day); free slots up to daily_feed_limit are filled from approved, matching articles.
 * Cache misses never block the request: up to 2 are generated/translated in the background and
 * shown as "being prepared" placeholders when they will be publishable without review.
 */
export async function getTodayFeed(userId) {
  const user = await getUserById(userId);
  if (!user?.age_group_id) throw new AppError(409, 'ONBOARDING_REQUIRED', 'Finish onboarding first');
  const day = localDateString(user.timezone);
  const limit = Number(await getSetting('daily_feed_limit', 5)) || 5;

  let cards = await todaysCards(userId, day);
  let preparing = 0;
  const remaining = limit - cards.length;

  if (remaining > 0) {
    const candidates = unwrap(await db().rpc('feed_candidates', { p_user_id: userId, p_day: day })) ?? [];
    const hits = [];
    const misses = [];
    for (const c of candidates) {
      if (hits.length + misses.length >= remaining) break;
      if (c.article_id) hits.push(c.article_id);
      else if (!c.existing_status && misses.length < MAX_MISSES_PER_REQUEST) misses.push(c);
    }
    if (hits.length) {
      unwrap(await db().rpc('deliver_feed_articles', { p_user_id: userId, p_article_ids: hits, p_day: day }));
      cards = await todaysCards(userId, day);
    }
    preparing = await startMisses(user, misses);
  }

  return {
    date: day,
    limit,
    cards,
    preparing,
    limitReached: cards.length >= limit,
  };
}

/**
 * For the (at most 2) misses of a request: which masters are catalog articles (migration 0016: translate them into
 * article_translations) and which lessons have a planned catalog title (generate the article for that title).
 */
async function catalogFacts(misses) {
  const masterIds = misses.map((c) => c.master_id).filter(Boolean);
  const topics = [...new Set(misses.filter((c) => !c.master_id).map((c) => c.topic_key))];
  const [masters, plans] = await Promise.all([
    masterIds.length
      ? db().from('articles_library').select('id, catalog_mirror').in('id', masterIds).then(unwrap)
      : [],
    topics.length
      ? db()
          .from('topic_lesson_titles')
          .select('topic_key, lesson_index, article_title_id')
          .in('topic_key', topics)
          .in(
            'lesson_index',
            misses.map((c) => c.lesson_index),
          )
          .then(unwrap)
      : [],
  ]);
  return {
    catalogMasters: new Set(masters.filter((m) => m.catalog_mirror).map((m) => m.id)),
    planTitles: new Map(
      plans
        .filter((p) => p.article_title_id)
        .map((p) => [`${p.topic_key}|${p.lesson_index}`, p.article_title_id]),
    ),
  };
}

/** Start background generation/translation for cache misses, within the user's daily budget. */
async function startMisses(user, misses) {
  if (!misses.length) return 0;
  const budget = Number(await getSetting('free_daily_article_generations', 3));
  // Only successful calls use the budget: an overloaded model must not cost the user their lessons.
  const used = await countCallsToday(user.id, ['article', 'translation'], { successOnly: true });
  let left = Math.max(0, budget - used);
  let visible = 0;
  const { catalogMasters, planTitles } = await catalogFacts(misses);
  for (const c of misses) {
    c.master_catalog = catalogMasters.has(c.master_id);
    c.plan_title_id = planTitles.get(`${c.topic_key}|${c.lesson_index}`) ?? null;
    if (left <= 0) break;
    const k = {
      topicKey: c.topic_key,
      ageGroupId: user.age_group_id,
      lifeSituation: c.gen_situation,
      country: c.gen_country,
      language: user.preferred_language,
      lessonIndex: c.lesson_index,
    };
    if (isNegativeCached(cacheKeyOf(k))) continue;
    left -= 1;
    if (c.master_id) {
      visible += 1; // translations of approved masters are approved immediately
      // Catalog articles (one per title, every band) are translated into article_translations (0016).
      runInBackground(() =>
        c.master_catalog
          ? translateCatalogArticle(c.master_id, user.preferred_language, { userId: user.id })
          : translateArticle(c.master_id, user.preferred_language, { userId: user.id }),
      );
    } else if (c.plan_title_id) {
      // A planned catalog lesson: write the English article for its title once (served to every band).
      // Other languages are translated from it on a later refresh.
      const publishable = !isSensitive({ topic: { sensitive: c.sensitive }, discipline: c.discipline });
      if (publishable && user.preferred_language === 'en') visible += 1;
      runInBackground(() => generateCatalogArticle(c.plan_title_id, { userId: user.id }));
    } else {
      if (!(await needsReview({ sensitive: c.sensitive, discipline: c.discipline }))) visible += 1;
      runInBackground(() => generateArticle(k, { userId: user.id }));
    }
  }
  return visible;
}

export async function recordProgress(userId, articleId, { quizScore = null, actionDone = false }) {
  const res = unwrap(
    await db().rpc('record_article_progress', {
      p_user_id: userId,
      p_article_id: articleId,
      p_quiz_score: quizScore,
      p_action_done: actionDone,
    }),
  );
  return { pointsAwarded: res?.points_awarded ?? 0 };
}

export async function setFeedback(userId, articleId, feedback) {
  const rows = unwrap(
    await db()
      .from('user_delivered_articles')
      .update({ feedback })
      .eq('user_id', userId)
      .eq('article_id', articleId)
      .select('article_id'),
  );
  if (!rows.length) throw new AppError(404, 'NOT_DELIVERED', 'This lesson is not in your feed.');
}

export async function reportArticle(userId, articleId, reason, details) {
  const r = unwrap(
    await db().rpc('report_article', {
      p_user_id: userId,
      p_article_id: articleId,
      p_reason: reason,
      p_details: details ?? null,
    }),
  );
  return { reports: r?.reports ?? 1, backToReview: Boolean(r?.back_to_review) };
}
