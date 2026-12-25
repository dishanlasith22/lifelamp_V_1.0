import { getConfig } from '../config.js';
import { db } from '../db.js';
import { logger } from '../logger.js';
import { AppError, unwrap } from '../utils/errors.js';
import { localDateString } from '../utils/time.js';
import { getSetting, paymentsEnabled } from './settingsService.js';
import { getUserById } from './userService.js';
import { photosFor, queuePhotoFill, unsearched } from './photoService.js';
import { feedAds } from './adsService.js';

const ARTICLE_COLS =
  'id, topic_key, feed_type, lesson_index, language, title, summary, body_md, theory_name, discipline, ' +
  'source_refs, confidence, quiz, action_step, dimension_tags, machine_translated';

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

// Fields that differ between an article and its translation (the rest, e.g. sources and tags, are shared).
const LANG_FIELDS = ['title', 'summary', 'body_md', 'quiz', 'action_step', 'language', 'machine_translated'];

/**
 * Cards delivered before a language change (and W / M repeats) are shown in the user's current language when
 * an approved translation of the same master exists; the card keeps its id (progress, feedback and W / M still
 * apply). No AI call is made here (0030): missing translations are written ahead by the feed-ahead job.
 */
async function inUserLanguage(user, cards) {
  const lang = user.preferred_language;
  const other = cards.filter((c) => c.language && c.language !== lang);
  if (!other.length) return cards;
  const list = [...new Set(other.map((c) => c.master_id))].join(',');
  const rows = unwrap(
    await db()
      .from('articles_library')
      .select(`${ARTICLE_COLS}, translated_from_id`)
      .eq('language', lang)
      .eq('status', 'approved')
      .is('deleted_at', null)
      .or(`id.in.(${list}),translated_from_id.in.(${list})`),
  );
  const byMaster = new Map((rows ?? []).map((r) => [r.translated_from_id ?? r.id, r]));
  return cards.map((c) => {
    const tr = c.language !== lang ? byMaster.get(c.master_id) : null;
    return tr ? { ...c, ...Object.fromEntries(LANG_FIELDS.map((f) => [f, tr[f]])) } : c;
  });
}

/** Today's W / M repeats (shown first, in addition to the daily free articles; admin decision). */
async function repeatCards(userId, day) {
  const due = unwrap(await db().rpc('take_repeat_articles', { p_user_id: userId, p_day: day })) ?? [];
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

// Articles per page of the scrolling feed.
export const FEED_PAGE_SIZE = 10;

/** Lifetime unlock (0030): paid once with Pi. Read on its own so a missing column never breaks sign-in. */
export async function isFeedUnlocked(userId) {
  const { data, error } = await db().from('users').select('feed_unlocked_at').eq('id', userId).maybeSingle();
  if (error) return false;
  return Boolean(data?.feed_unlocked_at);
}

/** Price and popup text of the lifetime unlock (admin settings). */
export async function unlockOffer() {
  const [pi, message, free] = await Promise.all([
    getSetting('feed_lifetime_pi', 0.9),
    getSetting('feed_unlock_message', null),
    getSetting('daily_feed_limit', 20),
  ]);
  return {
    pi: Number(pi) || 0.9,
    message: message && typeof message === 'object' ? message : {},
    freePerDay: Number(free) || 20,
  };
}

/** The offer for a signed-in user, with their Pi network's payment switch (0038). */
export async function unlockOfferFor(user) {
  const network = user?.network ?? getConfig().piNetwork;
  const [offer, enabled] = await Promise.all([unlockOffer(), paymentsEnabled(network)]);
  return { ...offer, enabled };
}

/**
 * New articles for the positions after `have` (1-based ordinals in the day): every `skillEvery`-th position
 * is a skill development article when one is available; the rest come from the user's own feed (W / M repeats
 * are separate). Database only, never AI (0030).
 */
async function pickNew(userId, n, have, skillEvery) {
  const skillSlots = [];
  for (let i = 0; i < n; i += 1) {
    const ordinal = have + i + 1;
    if (skillEvery > 0 && ordinal % skillEvery === 0) skillSlots.push(i);
  }
  const regular = (
    unwrap(await db().rpc('feed_pick', { p_user: userId, p_limit: n, p_skill: false, p_exclude: [] })) ?? []
  ).map((r) => r.article_id);
  const skill = skillSlots.length
    ? (
        unwrap(
          await db().rpc('feed_pick', {
            p_user: userId,
            p_limit: skillSlots.length,
            p_skill: true,
            p_exclude: regular,
          }),
        ) ?? []
      ).map((r) => r.article_id)
    : [];
  const ids = [];
  const skillIds = [];
  const slots = new Set(skillSlots);
  for (let i = 0; i < n; i += 1) {
    const useSkill = skill.length > 0 && (slots.has(i) || regular.length === 0);
    const id = useSkill ? skill.shift() : regular.shift();
    if (!id) break;
    ids.push(id);
    if (useSkill) skillIds.push(id);
  }
  return { ids, skillIds };
}

async function deliveredToday(userId, day) {
  return (
    unwrap(
      await db()
        .from('user_delivered_articles')
        .select('article_id, seq')
        .eq('user_id', userId)
        .eq('delivered_on', day)
        .order('seq', { ascending: true }),
    ) ?? []
  );
}

/**
 * One page of the scrolling feed (0030, Facebook-style: scrolling down loads the next page).
 * Articles delivered today keep their order (stable all day); when the page needs more, new ones are picked
 * from the database (no AI). Free accounts get `daily_feed_limit` (20) a day; after that the page says
 * `locked` and carries the lifetime unlock offer. Unlocked accounts get up to `feed_unlocked_daily_max`.
 * W / M repeats come first, on the first page only.
 */
export async function getFeedPage(userId, { offset = 0 } = {}) {
  const user = await getUserById(userId);
  if (!user?.age_group_id) throw new AppError(409, 'ONBOARDING_REQUIRED', 'Finish onboarding first');
  const day = localDateString(user.timezone);
  const [unlocked, freeLimit, unlockedMax, skillEvery] = await Promise.all([
    isFeedUnlocked(userId),
    getSetting('daily_feed_limit', 20),
    getSetting('feed_unlocked_daily_max', 300),
    getSetting('feed_skill_every', 5),
  ]);
  const free = Number(freeLimit) || 20;
  const dayMax = unlocked ? Math.max(free, Number(unlockedMax) || 300) : free;

  let today = await deliveredToday(userId, day);
  let exhausted = false;
  const want = Math.min(offset + FEED_PAGE_SIZE, dayMax);
  if (today.length < want) {
    const n = want - today.length;
    const { ids, skillIds } = await pickNew(userId, n, today.length, Number(skillEvery) || 0);
    if (ids.length) {
      unwrap(
        await db().rpc('deliver_feed_page', { p_user: userId, p_ids: ids, p_skill: skillIds, p_day: day }),
      );
      today = await deliveredToday(userId, day);
    }
    if (ids.length < n) exhausted = true;
  }

  const pageIds = today.slice(offset, offset + FEED_PAGE_SIZE).map((r) => r.article_id);
  let cards = [];
  if (pageIds.length) {
    const rows = unwrap(
      await db()
        .from('user_delivered_articles')
        .select(`article_id, feedback, skill, articles_library (${ARTICLE_COLS}, translated_from_id)`)
        .eq('user_id', userId)
        .in('article_id', pageIds),
    );
    const order = new Map(pageIds.map((id, i) => [id, i]));
    rows.sort((a, b) => order.get(a.article_id) - order.get(b.article_id));
    const skill = new Set(rows.filter((r) => r.skill).map((r) => r.article_id));
    cards = (await enrich(userId, rows)).map((c) => ({ ...c, skill: skill.has(c.id) }));
  }
  const repeats = offset === 0 ? await repeatCards(userId, day) : [];
  const shown = await inUserLanguage(user, [...cards, ...repeats]);
  cards = shown.slice(0, cards.length);
  const shownRepeats = shown.slice(cards.length);

  const noPhotos = await unsearched(
    [...cards, ...shownRepeats].filter((c) => !c.photos.length).map((c) => c.master_id),
  );
  queuePhotoFill(noPhotos);
  const ads = await adsFor(user, cards, day, offset);

  const end = offset + cards.length;
  const atLimit = today.length >= dayMax;
  const atEnd = end >= today.length;
  const locked = !unlocked && atLimit && atEnd;
  return {
    date: day,
    unlocked,
    freePerDay: free,
    deliveredToday: today.length,
    cards,
    repeats: shownRepeats,
    ads,
    offset,
    nextOffset: end,
    hasMore: !(atEnd && (atLimit || exhausted)),
    locked,
    // Nothing more to read right now (every article in the user's language is read); new ones come daily.
    caughtUp: atEnd && exhausted && !atLimit,
    unlock: locked ? await unlockOfferFor(user) : null,
  };
}

/**
 * User ads (0029): one after every N delivered articles, counted over all days (today's cards continue the
 * count of earlier days). An ad failure never breaks the feed.
 */
async function adsFor(user, cards, day, offset) {
  try {
    const { count, error } = await db()
      .from('user_delivered_articles')
      .select('article_id', { count: 'exact', head: true })
      .eq('user_id', user.id)
      .lt('delivered_on', day);
    if (error) throw error;
    return await feedAds(user, cards, (count ?? 0) + offset);
  } catch (err) {
    logger.warn({ err: err.message }, 'feed ads failed');
    return [];
  }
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
