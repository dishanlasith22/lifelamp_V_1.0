import { db } from '../db.js';
import { fromDbError } from '../utils/errors.js';
import { removePhotos } from './storageService.js';
import { invalidateAccountStatus } from './accountStatusService.js';

const rpc = async (fn, args) => {
  const { data, error } = await db().rpc(fn, args);
  if (error) throw fromDbError(error);
  return data;
};

/**
 * DELETE /me (Section 12.5): personal data is removed at once, the account is anonymised, payments and
 * points records stay for accounting without identity, and post photos are deleted from storage.
 */
export async function deleteAccount(userId) {
  const r = await rpc('delete_user_account', { p_user_id: userId });
  invalidateAccountStatus(userId);
  await removePhotos(r?.photos ?? []);
  return { deleted: true };
}

/** GET /me/export: the user's own data as JSON. */
export async function exportData(userId) {
  const data = await rpc('export_user_data', { p_user_id: userId });
  if (!data) return data;
  // Feed choices added in migration 0017: un-ticked sub categories and W / M repeats.
  const [excl, repeats] = await Promise.all([
    db().from('user_topic_exclusions').select('category_id, topic_key, created_at').eq('user_id', userId),
    db().from('user_article_repeats').select('article_id, every, next_on, created_at').eq('user_id', userId),
  ]);
  return {
    ...data,
    unticked_sub_categories: excl.data ?? [],
    article_repeats: repeats.data ?? [],
  };
}
