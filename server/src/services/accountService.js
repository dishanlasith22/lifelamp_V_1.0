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
  return rpc('export_user_data', { p_user_id: userId });
}
