import { db } from '../db.js';
import { AppError, fromDbError, unwrap } from '../utils/errors.js';
import { isFeedUnlocked } from './feedService.js';

/** Add always-on categories (personal_growth) for a user; safe to call repeatedly. */
export async function ensureAlwaysFreeCategories(userId) {
  const cats = unwrap(
    await db()
      .from('life_categories')
      .select('id')
      .eq('is_free_always', true)
      .eq('active', true)
      .is('deleted_at', null),
  );
  for (const c of cats) {
    const { error } = await db().rpc('add_user_category', { p_user_id: userId, p_category_id: c.id });
    if (error && !error.message?.includes('CATEGORY_ALREADY_ADDED')) throw fromDbError(error);
  }
}

/** Every category is free for everyone (0032): only the number added is reported. */
export async function getUsage(userId) {
  const [rows, unlocked] = await Promise.all([
    db().rpc('user_category_usage', { p_user_id: userId }).then(unwrap),
    isFeedUnlocked(userId),
  ]);
  return { used: rows?.[0]?.used ?? 0, unlimited: true, unlocked };
}

/** Catalog for the user: hidden categories removed, recommended flagged, own picks marked. */
export async function getCatalog(userId) {
  const [modes, cats, mine, usage] = await Promise.all([
    db().rpc('user_category_modes', { p_user_id: userId }).then(unwrap),
    db()
      .from('life_categories')
      .select(
        'id, key, parent_id, labels, descriptions, icon, image_url, is_free_always, sort_order, category_topics(count)',
      )
      .eq('active', true)
      .is('deleted_at', null)
      .order('sort_order')
      .then(unwrap),
    db()
      .from('user_categories')
      .select('category_id, status, slot_source')
      .eq('user_id', userId)
      .is('removed_at', null)
      .then(unwrap),
    getUsage(userId),
  ]);
  const modeById = new Map(modes.map((m) => [m.category_id, m.mode]));
  const mineById = new Map(mine.map((m) => [m.category_id, m.status]));
  const slotById = new Map(mine.map((m) => [m.category_id, m.slot_source]));
  const categories = cats
    .filter((c) => modeById.get(c.id) !== 'hidden')
    .map((c) => ({
      id: c.id,
      key: c.key,
      parentId: c.parent_id,
      labels: c.labels,
      descriptions: c.descriptions,
      icon: c.icon,
      imageUrl: c.image_url ?? null,
      alwaysOn: c.is_free_always,
      topicCount: c.category_topics?.[0]?.count ?? 0,
      recommended: modeById.get(c.id) === 'recommended',
      added: mineById.has(c.id),
      status: mineById.get(c.id) ?? null,
      slotSource: slotById.get(c.id) ?? null,
    }));
  return { categories, usage };
}

export async function getMyCategories(userId) {
  const rows = unwrap(
    await db()
      .from('user_categories')
      .select(
        'category_id, slot_source, status, added_at, life_categories(key, labels, icon, image_url, is_free_always)',
      )
      .eq('user_id', userId)
      .is('removed_at', null)
      .order('added_at'),
  );
  return {
    categories: rows.map((r) => ({
      id: r.category_id,
      key: r.life_categories?.key,
      labels: r.life_categories?.labels,
      icon: r.life_categories?.icon,
      imageUrl: r.life_categories?.image_url ?? null,
      alwaysOn: r.life_categories?.is_free_always ?? false,
      slotSource: r.slot_source,
      status: r.status,
      addedAt: r.added_at,
    })),
    usage: await getUsage(userId),
  };
}

/** Add a category. Every category is free with no limit (0032). */
export async function addCategory(userId, categoryId) {
  const { error } = await db().rpc('add_user_category', { p_user_id: userId, p_category_id: categoryId });
  if (error) throw fromDbError(error);
  return getMyCategories(userId);
}

export async function removeCategory(userId, categoryId) {
  unwrap(await db().rpc('remove_user_category', { p_user_id: userId, p_category_id: categoryId }));
  return getMyCategories(userId);
}

/**
 * Sub categories of a visible category, with the user's ticks. Every sub category is ticked unless the
 * user un-ticked it (user_topic_exclusions); ticks can be changed only after the category is added.
 */
export async function getCategoryTopics(userId, categoryId) {
  const [cat, modes, links, mine, excl] = await Promise.all([
    db()
      .from('life_categories')
      .select('id, key, labels, icon, image_url')
      .eq('id', categoryId)
      .eq('active', true)
      .is('deleted_at', null)
      .maybeSingle()
      .then(unwrap),
    db().rpc('user_category_modes', { p_user_id: userId }).then(unwrap),
    db()
      .from('category_topics')
      .select('topic_key, sort_order, taxonomy_topics!inner(labels, active)')
      .eq('category_id', categoryId)
      .eq('active', true)
      .eq('taxonomy_topics.active', true)
      .order('sort_order')
      .then(unwrap),
    db()
      .from('user_categories')
      .select('category_id')
      .eq('user_id', userId)
      .eq('category_id', categoryId)
      .is('removed_at', null)
      .then(unwrap),
    db()
      .from('user_topic_exclusions')
      .select('topic_key')
      .eq('user_id', userId)
      .eq('category_id', categoryId)
      .then(unwrap),
  ]);
  if (!cat || (modes ?? []).some((m) => m.category_id === categoryId && m.mode === 'hidden')) {
    throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Category not found.');
  }
  const off = new Set(excl.map((e) => e.topic_key));
  return {
    category: { id: cat.id, key: cat.key, labels: cat.labels, icon: cat.icon, imageUrl: cat.image_url },
    added: mine.length > 0,
    topics: links.map((l) => ({
      topicKey: l.topic_key,
      labels: l.taxonomy_topics?.labels ?? null,
      ticked: !off.has(l.topic_key),
    })),
  };
}

export async function setCategoryTopics(userId, categoryId, excluded) {
  unwrap(
    await db().rpc('set_user_topic_selection', {
      p_user_id: userId,
      p_category_id: categoryId,
      p_excluded: excluded,
    }),
  );
  return getCategoryTopics(userId, categoryId);
}
