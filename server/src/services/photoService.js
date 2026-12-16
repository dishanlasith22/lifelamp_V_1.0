import { db } from '../db.js';
import { getConfig } from '../config.js';
import { logger } from '../logger.js';
import { unwrap } from '../utils/errors.js';
import { getSetting } from './settingsService.js';

/**
 * Feed card photos from Pexels and Unsplash (free licences).
 *
 * Licence / API rules we follow (checked Dec 2026, see CLAUDE.md "Feed cards"):
 *  - Hotlink: the image URLs the APIs return are shown as-is (never copied to our storage).
 *  - Credit: every card shows "Photo: <photographer> / Pexels|Unsplash" with links back
 *    (Unsplash links carry utm_source=<app>&utm_medium=referral).
 *  - Unsplash: the photo's download_location is called once when we attach a photo to an article.
 *  - Unsplash content_filter=high; only landscape photos.
 * DECISION: one search per master article (translations reuse the master's photos), done in the
 * background, so the feed never waits on a photo API. Provider limits: Pexels 200/h, Unsplash 50/h
 * (demo key) → the autofill job stays at about 2 articles a minute and pauses a provider for an hour
 * after a 429/403.
 */

const TIMEOUT_MS = 10_000;
const PAUSE_MS = 60 * 60_000;
const paused = { pexels: 0, unsplash: 0 };

const STOP = new Set(
  'a an and are as at be by can do does for from how in is it its of on or the to what when where which who why with your you vs versus about into than that this those these their them they we our not no yes'.split(
    ' ',
  ),
);

/** A short, plain search query from a title: up to 4 meaningful words. */
export function queryFromTitle(title) {
  return String(title ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w))
    .slice(0, 4)
    .join(' ');
}

const PEXELS_IMG = /^https:\/\/images\.pexels\.com\//;
const UNSPLASH_IMG = /^https:\/\/images\.unsplash\.com\//;
const PEXELS_PAGE = /^https:\/\/(www\.)?pexels\.com\//;
const UNSPLASH_PAGE = /^https:\/\/(www\.)?unsplash\.com\//;
const clip = (s, n) => (s == null ? null : String(s).slice(0, n));

async function getJson(url, headers) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers, signal: ctrl.signal });
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function pauseOn(provider, err) {
  if (err?.status === 429 || err?.status === 403) {
    paused[provider] = Date.now() + PAUSE_MS;
    logger.warn({ provider, status: err.status }, 'photo provider paused for an hour');
  }
}

export async function searchPexels(query, n) {
  const key = getConfig().PEXELS_API_KEY;
  if (!key || paused.pexels > Date.now() || !query) return [];
  const url = `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=${Math.min(15, n * 3)}&orientation=landscape`;
  try {
    const r = await getJson(url, { Authorization: key });
    return (r.photos ?? [])
      .map((p) => ({
        provider: 'pexels',
        provider_photo_id: String(p.id),
        url: p.src?.large ?? p.src?.landscape,
        width: p.width ?? null,
        height: p.height ?? null,
        alt: clip(p.alt, 300),
        photographer: clip(p.photographer, 120) || 'Pexels',
        photographer_url: PEXELS_PAGE.test(p.photographer_url ?? '') ? p.photographer_url : null,
        source_url: PEXELS_PAGE.test(p.url ?? '') ? p.url : null,
      }))
      .filter((p) => PEXELS_IMG.test(p.url ?? ''));
  } catch (err) {
    pauseOn('pexels', err);
    throw err;
  }
}

const utm = (u, app) =>
  u ? `${u}${u.includes('?') ? '&' : '?'}utm_source=${app}&utm_medium=referral` : null;

export async function searchUnsplash(query, n) {
  const { UNSPLASH_ACCESS_KEY: key, UNSPLASH_APP_NAME: app } = getConfig();
  if (!key || paused.unsplash > Date.now() || !query) return [];
  const url = `https://api.unsplash.com/search/photos?query=${encodeURIComponent(query)}&per_page=${Math.min(15, n * 3)}&orientation=landscape&content_filter=high`;
  try {
    const r = await getJson(url, { Authorization: `Client-ID ${key}`, 'Accept-Version': 'v1' });
    return (r.results ?? [])
      .map((p) => ({
        provider: 'unsplash',
        provider_photo_id: String(p.id),
        url: p.urls?.regular,
        width: p.width ?? null,
        height: p.height ?? null,
        alt: clip(p.alt_description ?? p.description, 300),
        photographer: clip(p.user?.name, 120) || 'Unsplash',
        photographer_url: UNSPLASH_PAGE.test(p.user?.links?.html ?? '') ? utm(p.user.links.html, app) : null,
        source_url: UNSPLASH_PAGE.test(p.links?.html ?? '') ? utm(p.links.html, app) : null,
        download_location: p.links?.download_location,
      }))
      .filter((p) => UNSPLASH_IMG.test(p.url ?? ''));
  } catch (err) {
    pauseOn('unsplash', err);
    throw err;
  }
}

/** Unsplash asks apps to call download_location when a photo is used. Fire and forget. */
function trackUnsplashUse(p) {
  const key = getConfig().UNSPLASH_ACCESS_KEY;
  if (!key || !/^https:\/\/api\.unsplash\.com\//.test(p.download_location ?? '')) return;
  getJson(p.download_location, { Authorization: `Client-ID ${key}` }).catch(() => {});
}

export const photoProvidersConfigured = () => {
  const c = getConfig();
  return Boolean(c.PEXELS_API_KEY || c.UNSPLASH_ACCESS_KEY);
};

/** English labels used for fallback queries: the sub category, then the main category. */
async function articleContext(articleId) {
  const a = unwrap(
    await db()
      .from('articles_library')
      .select('id, title, topic_key, language')
      .eq('id', articleId)
      .maybeSingle(),
  );
  if (!a) return null;
  const [topic, cat] = await Promise.all([
    db().from('taxonomy_topics').select('labels').eq('topic_key', a.topic_key).maybeSingle().then(unwrap),
    db()
      .rpc('feed_card_categories', { p_user_id: null, p_topic_keys: [a.topic_key] })
      .then(unwrap)
      .then((r) => r?.[0] ?? null),
  ]);
  return { ...a, topicLabel: topic?.labels?.en ?? null, categoryLabel: cat?.labels?.en ?? null };
}

/**
 * Find and save photos for one master article. Returns the number saved.
 * Queries, in order: the title (English titles only), the sub category name, the category name.
 */
export async function fillArticlePhotos(articleId, { replace = false } = {}) {
  if (!photoProvidersConfigured()) return 0;
  const ctx = await articleContext(articleId);
  if (!ctx) return 0;
  const n = Math.min(4, Math.max(1, Number(await getSetting('article_photos_per_article', 3)) || 3));
  const queries = [
    ctx.language === 'en' ? queryFromTitle(ctx.title) : '',
    queryFromTitle(ctx.topicLabel),
    queryFromTitle(ctx.categoryLabel),
  ].filter((x, i, all) => x && all.indexOf(x) === i);

  const picked = [];
  const seen = new Set();
  let lastErr = null;
  let usedQuery = null;
  for (const query of queries) {
    for (const search of [searchPexels, searchUnsplash]) {
      if (picked.length >= n) break;
      try {
        for (const p of await search(query, n)) {
          const id = `${p.provider}:${p.provider_photo_id}`;
          if (picked.length >= n || seen.has(id)) continue;
          seen.add(id);
          picked.push({ ...p, query });
          usedQuery ??= query;
        }
      } catch (err) {
        lastErr = err;
      }
    }
    // DECISION: photos from the most specific query only, so a card never mixes a title match with
    // generic category pictures; the next query is tried only when the earlier one found nothing.
    if (picked.length) break;
  }

  const state = (status, error = null) =>
    db()
      .from('article_photo_state')
      .upsert({ article_id: articleId, status, error, tried_at: new Date().toISOString(), attempts: 1 })
      .then(unwrap);

  if (!picked.length) {
    if (lastErr) {
      const prev = unwrap(
        await db().from('article_photo_state').select('attempts').eq('article_id', articleId).maybeSingle(),
      );
      await db()
        .from('article_photo_state')
        .upsert({
          article_id: articleId,
          status: 'error',
          error: clip(lastErr.message, 200),
          tried_at: new Date().toISOString(),
          attempts: (prev?.attempts ?? 0) + 1,
        })
        .then(unwrap);
    } else await state('none');
    return 0;
  }

  if (replace) unwrap(await db().from('article_photos').delete().eq('article_id', articleId));
  else {
    const existing = unwrap(await db().from('article_photos').select('position').eq('article_id', articleId));
    if (existing.length) {
      await state('done');
      return existing.length;
    }
  }
  unwrap(
    await db()
      .from('article_photos')
      .insert(
        picked.map((p, i) => ({
          article_id: articleId,
          position: i + 1,
          provider: p.provider,
          provider_photo_id: p.provider_photo_id,
          url: p.url,
          width: p.width,
          height: p.height,
          alt: p.alt,
          photographer: p.photographer,
          photographer_url: p.photographer_url,
          source_url: p.source_url,
          query: p.query,
        })),
      ),
  );
  for (const p of picked) if (p.provider === 'unsplash') trackUnsplashUse(p);
  await state('done');
  logger.info({ articleId, photos: picked.length, query: usedQuery }, 'article photos saved');
  return picked.length;
}

/** @returns {Promise<Map<string, object[]>>} master article id → photos (client shape) */
export async function photosFor(masterIds) {
  const ids = [...new Set(masterIds.filter(Boolean))];
  if (!ids.length) return new Map();
  const rows =
    unwrap(
      await db()
        .from('article_photos')
        .select(
          'article_id, position, provider, url, width, height, alt, photographer, photographer_url, source_url',
        )
        .in('article_id', ids)
        .order('position'),
    ) ?? [];
  const app = getConfig().UNSPLASH_APP_NAME;
  const providerUrl = {
    pexels: 'https://www.pexels.com',
    unsplash: `https://unsplash.com/?utm_source=${app}&utm_medium=referral`,
  };
  const out = new Map();
  for (const r of rows) {
    const list = out.get(r.article_id) ?? [];
    list.push({
      provider: r.provider,
      url: r.url,
      width: r.width,
      height: r.height,
      alt: r.alt,
      photographer: r.photographer,
      photographerUrl: r.photographer_url,
      sourceUrl: r.source_url,
      providerUrl: providerUrl[r.provider],
    });
    out.set(r.article_id, list);
  }
  return out;
}

// Background fills started by feed requests (so a card gets photos on the next refresh).
const inFlight = new Set();
export const drainPhotoJobs = () => Promise.allSettled([...inFlight].map((x) => x.p));
export function queuePhotoFill(ids) {
  if (!photoProvidersConfigured()) return 0;
  let started = 0;
  for (const id of ids) {
    if ([...inFlight].some((x) => x.id === id) || started >= 2) continue;
    const entry = { id };
    entry.p = fillArticlePhotos(id)
      .catch((err) => logger.warn({ err: err.message, articleId: id }, 'photo fill failed'))
      .finally(() => inFlight.delete(entry));
    inFlight.add(entry);
    started += 1;
  }
  return started;
}

/** Ids among `ids` that have no photo state yet (never searched). */
export async function unsearched(ids) {
  const list = [...new Set(ids.filter(Boolean))];
  if (!list.length) return [];
  const rows =
    unwrap(await db().from('article_photo_state').select('article_id').in('article_id', list)) ?? [];
  const done = new Set(rows.map((r) => r.article_id));
  return list.filter((id) => !done.has(id));
}

/** Autofill tick: a few master articles without photos (setting photo_autofill). */
export async function runPhotoAutofill(batch = 4) {
  if (!photoProvidersConfigured()) return 0;
  if ((await getSetting('photo_autofill', true)) === false) return 0;
  const queue = unwrap(await db().rpc('photo_fill_queue', { p_limit: batch })) ?? [];
  let n = 0;
  for (const { article_id: id } of queue) {
    if (paused.pexels > Date.now() && paused.unsplash > Date.now()) break;
    try {
      n += (await fillArticlePhotos(id)) > 0 ? 1 : 0;
    } catch (err) {
      logger.warn({ err: err.message, articleId: id }, 'photo autofill failed');
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  return n;
}

export function startPhotoJobs() {
  if (!photoProvidersConfigured()) {
    logger.info('photo autofill off (no PEXELS_API_KEY / UNSPLASH_ACCESS_KEY)');
    return;
  }
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    runPhotoAutofill()
      .catch((err) => logger.error({ err: err.message }, 'photo autofill failed'))
      .finally(() => (running = false));
  };
  setTimeout(tick, 30_000).unref();
  setInterval(tick, 2 * 60_000).unref();
}

/** Test hook. */
export function _resetPhotoPauses() {
  paused.pexels = 0;
  paused.unsplash = 0;
}
