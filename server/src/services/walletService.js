import { db } from '../db.js';
import { AppError, unwrap } from '../utils/errors.js';
import { getSetting } from './settingsService.js';

/** Minimal wallet summary for /me. The full wallet dashboard arrives in M4. */
export async function getWalletSummary(userId) {
  const row = unwrap(await db().from('point_wallets').select('balance').eq('user_id', userId).maybeSingle());
  return { balance: Number(row?.balance ?? 0) };
}

/**
 * Atomic spend in Postgres (free allowance first, then points). Never read-then-write in Node.
 * @returns {Promise<{ source: 'free'|'points', cost: number, balance: number, freeLeft: number }>}
 * @throws AppError 402 INSUFFICIENT_POINTS { needed, balance, packages }
 */
export async function spend(userId, action, refId, idempotencyKey) {
  const { data, error } = await db().rpc('spend', {
    p_user_id: userId,
    p_action: action,
    p_ref_id: refId,
    p_idempotency_key: idempotencyKey,
  });
  if (error) {
    if (error.message?.includes('INSUFFICIENT_POINTS')) {
      let needed = 1;
      try {
        needed = JSON.parse(error.details ?? '{}').needed ?? 1;
      } catch {
        /* keep default */
      }
      const [wallet, packages] = await Promise.all([
        getWalletSummary(userId),
        getSetting('topup_packages', []),
      ]);
      throw new AppError(402, 'INSUFFICIENT_POINTS', 'Not enough points', {
        needed,
        balance: wallet.balance,
        packages,
      });
    }
    unwrap({ error });
  }
  const r = data?.[0];
  return { source: r.source, cost: r.cost, balance: Number(r.balance ?? 0), freeLeft: r.free_left };
}

/** Give back a spend (failed AI call / crisis). Safe to call more than once. */
export async function refund(idempotencyKey) {
  const { error } = await db().rpc('refund_spend', { p_idempotency_key: idempotencyKey });
  if (error) throw error;
}
