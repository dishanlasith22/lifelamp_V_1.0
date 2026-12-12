import { db } from '../db.js';
import { unwrap } from '../utils/errors.js';

/** Minimal wallet summary for /me. Full wallet (spend, weekly usage, ledger) arrives in M4. */
export async function getWalletSummary(userId) {
  const row = unwrap(
    await db().from('point_wallets').select('balance').eq('user_id', userId).maybeSingle(),
  );
  return { balance: Number(row?.balance ?? 0) };
}
