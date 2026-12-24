import { db } from '../db.js';
import { logger } from '../logger.js';
import { unwrap } from '../utils/errors.js';
import { unlockOffer } from './feedService.js';
import { photosFor } from './photoService.js';

const PUBLIC_COLUMNS =
  'id, topic_key, feed_type, language, title, summary, body_md, theory_name, discipline, source_refs, confidence, ' +
  'action_step, created_at, translated_from_id';

/**
 * Landing page feed: approved GLOBAL articles in the visitor's language (falls back to English).
 * No auth, read-only, never triggers Gemini.
 *
 * Lesson 1 of each topic comes first, newest first: Content studio jobs write a topic's lessons one after
 * another, so "newest first" alone filled the page with one topic's lessons and the one-per-topic filter
 * left only a handful of cards.
 */
export async function getPublicArticles(lang, limit = 12) {
  const query = (l) =>
    db()
      .from('articles_library')
      .select(PUBLIC_COLUMNS)
      .eq('status', 'approved')
      .eq('country', 'GLOBAL')
      .eq('language', l)
      .is('deleted_at', null)
      .order('lesson_index', { ascending: true })
      .order('created_at', { ascending: false })
      .limit(limit * 4);

  let rows = unwrap(await query(lang));
  if (rows.length === 0 && lang !== 'en') rows = unwrap(await query('en'));
  // The same lesson exists once per age band; show each topic once on the public page.
  const seen = new Set();
  return rows.filter((r) => !seen.has(r.topic_key) && seen.add(r.topic_key)).slice(0, limit);
}

/**
 * The same card extras the signed-in feed has: the main category (its picture is the card's "profile
 * picture"), the sub category name and the photos (stored on the master article; translations show them).
 * Extras are optional: a failure here still returns the articles.
 */
async function withCardExtras(rows) {
  if (!rows.length) return rows;
  const topicKeys = [...new Set(rows.map((r) => r.topic_key))];
  const masterOf = (r) => r.translated_from_id ?? r.id;
  let photos = new Map();
  let labels = new Map();
  let cats = new Map();
  try {
    const [p, topics, c] = await Promise.all([
      photosFor(rows.map(masterOf)),
      db().from('taxonomy_topics').select('topic_key, labels').in('topic_key', topicKeys).then(unwrap),
      db().rpc('feed_card_categories', { p_user_id: null, p_topic_keys: topicKeys }).then(unwrap),
    ]);
    photos = p;
    labels = new Map((topics ?? []).map((t) => [t.topic_key, t.labels]));
    cats = new Map((c ?? []).map((x) => [x.topic_key, x]));
  } catch (err) {
    logger.warn({ err: err.message }, 'public feed card extras failed');
  }
  return rows.map(({ translated_from_id: from, ...a }) => {
    const c = cats.get(a.topic_key);
    return {
      ...a,
      topic_labels: labels.get(a.topic_key) ?? null,
      category: c ? { key: c.key, labels: c.labels, icon: c.icon, imageUrl: c.image_url } : null,
      photos: photos.get(from ?? a.id) ?? [],
    };
  });
}

/**
 * The landing page is the article feed: visitors scroll the same number of free articles a signed-in free
 * account reads a day (`daily_feed_limit`, 20). Past them the page shows the lifetime unlock offer (0.9 Pi),
 * which needs Pi sign-in to pay. `locked` = more articles exist beyond the free ones.
 */
export async function getPublicFeed(lang) {
  const offer = await unlockOffer();
  const rows = await getPublicArticles(lang, offer.freePerDay + 1);
  return {
    articles: await withCardExtras(rows.slice(0, offer.freePerDay)),
    locked: rows.length > offer.freePerDay,
    unlock: offer,
  };
}
