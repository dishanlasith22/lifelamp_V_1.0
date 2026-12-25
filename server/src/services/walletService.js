import { db } from '../db.js';
import { logger } from '../logger.js';
import { AppError, unwrap } from '../utils/errors.js';
import { getSetting } from './settingsService.js';

/** Minimal wallet summary for /me. The full wallet dashboard arrives in M4. */
export async function getWalletSummary(userId) {
  const row = unwrap(await db().from('point_wallets').select('balance').eq('user_id', userId).maybeSingle());
  return { balance: Number(row?.balance ?? 0) };
}

/**
 * Atomic spend in Postgres (free allowance first, then tokens). Never read-then-write in Node.
 * AI actions only need a minimum balance here (cost 0 comes back): call settleSpend() after the AI answered.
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
      // Server-computed packages (points included), same as GET /payments/packages.
      const { getPackages } = await import('./paymentService.js');
      const [wallet, { packages }] = await Promise.all([
        getWalletSummary(userId),
        // No Pi price right now must not hide the real reason.
        getPackages().catch(() => ({ packages: [] })),
      ]);
      throw new AppError(402, 'INSUFFICIENT_POINTS', 'Not enough tokens', {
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

/**
 * Charge an AI action with the tokens its call really used (once per key, never below zero).
 * Free messages cost nothing. A charging problem never takes the answer away from the user.
 * @param {string} idempotencyKey the key given to spend()
 * @param {{ source: string, cost: number, balance: number, freeLeft: number }} wallet what spend() returned
 * @param {{ input: number, output: number } | null} usage tokens of the AI call
 */
export async function settleSpend(idempotencyKey, wallet, usage) {
  if (wallet.source !== 'points') return wallet;
  const prompt = (await getSetting('charge_prompt_tokens', true)) ? (usage?.input ?? 0) : 0;
  const { data, error } = await db().rpc('settle_spend', {
    p_idempotency_key: idempotencyKey,
    p_tokens: prompt + (usage?.output ?? 0),
  });
  if (error) {
    logger.error({ err: error }, 'charging tokens failed');
    return wallet;
  }
  const r = data?.[0];
  return r ? { ...wallet, cost: r.cost, balance: Number(r.balance ?? 0) } : wallet;
}

/** Give back a spend (failed AI call / crisis). Safe to call more than once. */
export async function refund(idempotencyKey) {
  const { error } = await db().rpc('refund_spend', { p_idempotency_key: idempotencyKey });
  if (error) throw error;
}

/** Wallet dashboard (Section 10.3): balance, weeks left, this week's usage vs free limits, upcoming charge. */
export async function getWalletOverview(userId) {
  const o = unwrap(await db().rpc('wallet_overview', { p_user_id: userId }));
  return {
    balance: Number(o.balance),
    lifetimeToppedUp: Number(o.lifetime_topped_up),
    lifetimeSpent: Number(o.lifetime_spent),
    lastTopupAt: o.last_topup_at,
    weekStart: o.week_start,
    nextWeekStart: o.next_week_start,
    freeChat: o.free_chat,
    usage: o.usage,
    free: o.free,
    costs: o.costs,
    paidCategories: o.paid_categories,
    nextWeeklyCharge: o.next_weekly_charge,
    avgWeeklySpend: Number(o.avg_weekly_spend),
    weeksLeft: o.weeks_left,
    lowBalance: Boolean(o.low_balance),
  };
}

/** Points history, newest first (cursor = last id seen). */
export async function getLedger(userId, { before = null, limit = 30 } = {}) {
  let q = db()
    .from('points_ledger')
    .select('id, delta, reason, ref_type, balance_after, created_at')
    .eq('user_id', userId)
    .order('id', { ascending: false })
    .limit(Math.min(100, limit));
  if (before) q = q.lt('id', before);
  const rows = unwrap(await q);
  return {
    entries: rows.map((r) => ({
      id: r.id,
      delta: r.delta,
      reason: r.reason,
      balanceAfter: Number(r.balance_after),
      createdAt: r.created_at,
    })),
    nextCursor: rows.length === Math.min(100, limit) ? rows[rows.length - 1].id : null,
  };
}
