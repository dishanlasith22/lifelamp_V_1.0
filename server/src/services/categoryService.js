import { db } from '../db.js';
import { AppError, fromDbError, unwrap } from '../utils/errors.js';
import { getSetting } from './settingsService.js';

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

export async function getUsage(userId) {
  const rows = unwrap(await db().rpc('user_category_usage', { p_user_id: userId }));
  const u = rows?.[0] ?? { used: 0, free_limit: 3, paid_slots: 0, changes_left: 0 };
  return { used: u.used, freeLimit: u.free_limit, paidSlots: u.paid_slots, changesLeft: u.changes_left };
}

async function weeklyExtraCost() {
  const costs = await getSetting('point_costs', {});
  return Number(costs?.extra_category_per_week ?? 20);
}

/** Catalog for the user: hidden categories removed, recommended flagged, own picks marked. */
export async function getCatalog(userId) {
  const [modes, cats, mine, usage] = await Promise.all([
    db().rpc('user_category_modes', { p_user_id: userId }).then(unwrap),
    db()
      .from('life_categories')
      .select(
        'id, key, parent_id, labels, descriptions, icon, is_free_always, sort_order, category_topics(count)',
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
      alwaysOn: c.is_free_always,
      topicCount: c.category_topics?.[0]?.count ?? 0,
      recommended: modeById.get(c.id) === 'recommended',
      added: mineById.has(c.id),
      status: mineById.get(c.id) ?? null,
      slotSource: slotById.get(c.id) ?? null,
    }));
  return { categories, usage, extraCategoryWeeklyCost: await weeklyExtraCost() };
}

export async function getMyCategories(userId) {
  const rows = unwrap(
    await db()
      .from('user_categories')
      .select(
        'category_id, slot_source, status, added_at, life_categories(key, labels, icon, is_free_always)',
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
      alwaysOn: r.life_categories?.is_free_always ?? false,
      slotSource: r.slot_source,
      status: r.status,
      addedAt: r.added_at,
    })),
    usage: await getUsage(userId),
  };
}

/**
 * Add a category. Free slots first; with `paid`, a category beyond the free limit becomes a paid
 * slot and this week is charged now (402 INSUFFICIENT_POINTS opens the top-up modal).
 */
export async function addCategory(userId, categoryId, { paid = false } = {}) {
  const { error } = await db().rpc('add_user_category', {
    p_user_id: userId,
    p_category_id: categoryId,
    p_allow_paid: paid,
  });
  if (error) {
    if (error.message?.includes('INSUFFICIENT_POINTS')) {
      const [{ getWalletSummary }, { getPackages }] = await Promise.all([
        import('./walletService.js'),
        import('./paymentService.js'),
      ]);
      const cost = await weeklyExtraCost();
      throw new AppError(402, 'INSUFFICIENT_POINTS', 'Not enough points', {
        needed: cost,
        balance: (await getWalletSummary(userId)).balance,
        packages: (await getPackages()).packages,
      });
    }
    const e = fromDbError(error);
    if (e.code === 'CATEGORY_LIMIT_REACHED') {
      throw new AppError(402, e.code, e.message, { weeklyCost: await weeklyExtraCost() });
    }
    throw e;
  }
  return getMyCategories(userId);
}

export async function removeCategory(userId, categoryId) {
  unwrap(await db().rpc('remove_user_category', { p_user_id: userId, p_category_id: categoryId }));
  return getMyCategories(userId);
}
