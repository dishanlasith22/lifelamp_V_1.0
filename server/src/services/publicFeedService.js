import { db } from '../db.js';
import { unwrap } from '../utils/errors.js';
import { unlockOffer } from './feedService.js';

const PUBLIC_COLUMNS =
  'id, topic_key, feed_type, language, title, summary, body_md, theory_name, discipline, source_refs, confidence, action_step, created_at';

/**
 * Landing page feed: approved GLOBAL articles in the visitor's language (falls back to English).
 * No auth, read-only, never triggers Gemini.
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
      .order('created_at', { ascending: false })
      .limit(limit * 4);

  let rows = unwrap(await query(lang));
  if (rows.length === 0 && lang !== 'en') rows = unwrap(await query('en'));
  // The same lesson exists once per age band; show each topic once on the public page.
  const seen = new Set();
  return rows.filter((r) => !seen.has(r.topic_key) && seen.add(r.topic_key)).slice(0, limit);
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
    articles: rows.slice(0, offer.freePerDay),
    locked: rows.length > offer.freePerDay,
    unlock: offer,
  };
}
