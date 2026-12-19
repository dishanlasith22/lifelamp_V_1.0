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
import { photosFor, queuePhotoFill, unsearched } from './photoService.js';
import { feedAds } from './adsService.js';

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

/**
 * Card extras (feed cards look like social posts): the main category as the "profile picture", the sub
 * category name, photos (from the master article), the user's W / M setting, progress and feedback.
 */
async function enrich(userId, rows) {
  const arts = rows.filter((r) => r.articles_library);
  if (!arts.length) return [];
  const ids = arts.map((r) => r.article_id);
  const topicKeys = [...new Set(arts.map((r) => r.articles_library.topic_key))];
  const masterOf = (a) => a.translated_from_id ?? a.id;
  const [progress, topics, cats, repeats, photos] = await Promise.all([
    db()
      .from('user_article_progress')
      .select('article_id, quiz_score, action_done, read_at')
      .eq('user_id', userId)
      .in('article_id', ids)
      .then(unwrap),
    db().from('taxonomy_topics').select('topic_key, labels').in('topic_key', topicKeys).then(unwrap),
    db().rpc('feed_card_categories', { p_user_id: userId, p_topic_keys: topicKeys }).then(unwrap),
    db()
      .from('user_article_repeats')
      .select('article_id, every')
      .eq('user_id', userId)
      .in('article_id', ids)
      .then(unwrap),
    photosFor(arts.map((r) => masterOf(r.articles_library))),
  ]);
  const prog = new Map((progress ?? []).map((p) => [p.article_id, p]));
  const labels = new Map((topics ?? []).map((t) => [t.topic_key, t.labels]));
  const catBy = new Map((cats ?? []).map((c) => [c.topic_key, c]));
  const rep = new Map((repeats ?? []).map((r) => [r.article_id, r.every]));
  return arts.map((r) => {
    const { translated_from_id: from, ...a } = r.articles_library;
    const c = catBy.get(a.topic_key);
    return {
      ...a,
      topic_labels: labels.get(a.topic_key) ?? null,
      category: c ? { key: c.key, labels: c.labels, icon: c.icon, imageUrl: c.image_url } : null,
      photos: photos.get(from ?? a.id) ?? [],
      master_id: from ?? a.id,
      repeat: rep.get(r.article_id) ?? null,
      repeatShown: r.repeatShown ?? null,
      feedback: r.feedback,
      progress: prog.has(r.article_id)
        ? {
            quizScore: prog.get(r.article_id).quiz_score,
            actionDone: prog.get(r.article_id).action_done,
            readAt: prog.get(r.article_id).read_at ?? null,
          }
        : null,
    };
  });
}

async function todaysCards(userId, day) {
  const rows = unwrap(
    await db()
      .from('user_delivered_articles')
      .select(`article_id, feedback, articles_library (${ARTICLE_COLS}, translated_from_id)`)
      .eq('user_id', userId)
      .eq('delivered_on', day),
  );
  return enrich(userId, rows);
}

// Fields that differ between an article and its translation (the rest, e.g. sources and tags, are shared).
const LANG_FIELDS = ['title', 'summary', 'body_md', 'quiz', 'action_step', 'language', 'machine_translated'];

/**
 * After a language change, cards already delivered today (and repeats) are shown in the user's current
 * language: the approved translation of the same master replaces the text, the card keeps its id (so
 * progress, feedback and W / M still apply). Missing translations are started in the background (at most
 * 2 per request, same daily budget as the feed); the client checks again while `translating` > 0.
 */
async function inUserLanguage(user, cards) {
  const lang = user.preferred_language;
  const other = cards.filter((c) => c.language && c.language !== lang);
  if (!other.length) return { cards, translating: 0 };
  const masters = [...new Set(other.map((c) => c.master_id))];
  const list = masters.join(',');
  const [rows, masterRows] = await Promise.all([
    db()
      .from('articles_library')
      .select(`${ARTICLE_COLS}, translated_from_id`)
      .eq('language', lang)
      .eq('status', 'approved')
      .is('deleted_at', null)
      .or(`id.in.(${list}),translated_from_id.in.(${list})`)
      .then(unwrap),
    db().from('articles_library').select('id, status, catalog_mirror').in('id', masters).then(unwrap),
  ]);
  const byMaster = new Map((rows ?? []).map((r) => [r.translated_from_id ?? r.id, r]));
  const out = cards.map((c) => {
    const tr = c.language !== lang ? byMaster.get(c.master_id) : null;
    if (!tr) return c;
    return { ...c, ...Object.fromEntries(LANG_FIELDS.map((f) => [f, tr[f]])) };
  });

  const missing = (masterRows ?? []).filter((m) => m.status === 'approved' && !byMaster.has(m.id));
  if (!missing.length) return { cards: out, translating: 0 };
  const budget = Number(await getSetting('free_daily_article_generations', 3));
  const used = await countCallsToday(user.id, ['article', 'translation'], { successOnly: true });
  const take = missing.slice(0, Math.max(0, Math.min(MAX_MISSES_PER_REQUEST, budget - used)));
  for (const m of take) {
    runInBackground(() =>
      m.catalog_mirror
        ? translateCatalogArticle(m.id, lang, { userId: user.id })
        : translateArticle(m.id, lang, { userId: user.id }),
    );
  }
  return { cards: out, translating: take.length };
}

/** Today's W / M repeats (shown in addition to daily_feed_limit; admin decision). */
async function repeatCards(userId, day, todayIds) {
  const due = (
    unwrap(await db().rpc('take_repeat_articles', { p_user_id: userId, p_day: day })) ?? []
  ).filter((r) => !todayIds.has(r.article_id));
  if (!due.length) return [];
  const rows = unwrap(
    await db()
      .from('user_delivered_articles')
      .select(`article_id, feedback, articles_library (${ARTICLE_COLS}, translated_from_id)`)
      .eq('user_id', userId)
      .in(
        'article_id',
        due.map((r) => r.article_id),
      ),
  );
  const every = new Map(due.map((r) => [r.article_id, r.every]));
  const order = new Map(due.map((r, i) => [r.article_id, i]));
  rows.sort((a, b) => order.get(a.article_id) - order.get(b.article_id));
  return enrich(
    userId,
    rows.map((r) => ({ ...r, repeatShown: every.get(r.article_id) })),
  );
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

  const rawRepeats = await repeatCards(userId, day, new Set(cards.map((c) => c.id)));
  // Cards delivered before a language change are shown in the current language (translated if needed).
  const shown = await inUserLanguage(user, [...cards, ...rawRepeats]);
  cards = shown.cards.slice(0, cards.length);
  const repeats = shown.cards.slice(cards.length);
  // Cards without photos: search in the background (at most 2 per request); the client checks again.
  const noPhotos = await unsearched(
    [...cards, ...repeats].filter((c) => !c.photos.length).map((c) => c.master_id),
  );
  const photosPending = queuePhotoFill(noPhotos);
  const ads = await adsFor(user, cards, day);

  return {
    date: day,
    limit,
    cards,
    repeats,
    ads,
    preparing,
    photosPending,
    translating: shown.translating,
    limitReached: cards.length >= limit,
  };
}

/**
 * User ads (0029): one after every N delivered articles, counted over all days (today's cards continue the
 * count of earlier days). An ad failure never breaks the feed.
 */
async function adsFor(user, cards, day) {
  try {
    const { count, error } = await db()
      .from('user_delivered_articles')
      .select('article_id', { count: 'exact', head: true })
      .eq('user_id', user.id)
      .lt('delivered_on', day);
    if (error) throw error;
    return await feedAds(user, cards, count ?? 0);
  } catch (err) {
    logger.warn({ err: err.message }, 'feed ads failed');
    return [];
  }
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

export async function recordProgress(
  userId,
  articleId,
  { quizScore = null, actionDone = false, read = false },
) {
  const res = unwrap(
    await db().rpc('record_article_progress', {
      p_user_id: userId,
      p_article_id: articleId,
      p_quiz_score: quizScore,
      p_action_done: actionDone,
      p_read: read,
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

/** W / M / off for an article in the user's feed. Dates are the user's local days. */
export async function setRepeat(userId, articleId, every) {
  const user = await getUserById(userId);
  const day = localDateString(user?.timezone ?? 'UTC');
  const next = unwrap(
    await db().rpc('set_article_repeat', {
      p_user_id: userId,
      p_article_id: articleId,
      p_every: every,
      p_day: day,
    }),
  );
  return { repeat: every, nextOn: next ?? null };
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
