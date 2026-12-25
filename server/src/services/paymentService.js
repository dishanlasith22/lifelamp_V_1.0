import { db } from '../db.js';
import { getConfig } from '../config.js';
import { logger } from '../logger.js';
import { AppError, unwrap } from '../utils/errors.js';
import { getSetting, getSettings, paymentsEnabled } from './settingsService.js';
import { getUserById } from './userService.js';
import * as pi from './piU2aService.js';
import { isFeedUnlocked } from './feedService.js';
import { getPiUsd } from './piRateService.js';

// ---------------------------------------------------------------------------
// Price list — lives on the server only (Section 9.3). The client sends just a packageId.
// ---------------------------------------------------------------------------
// Tokens by dollar value: Pi × the OKX price now ÷ tokens_usd_per_million × 1,000,000 (+ optional bonus).
export async function getPackages() {
  const [s, { rate }] = await Promise.all([getSettings(), getPiUsd()]);
  const usdPerMillion = Number(s.tokens_usd_per_million ?? 3);
  const perPi = (rate / usdPerMillion) * 1_000_000;
  const packages = (Array.isArray(s.topup_packages) ? s.topup_packages : [])
    .filter((p) => p && p.id && Number(p.pi_amount) >= Number(s.min_topup_pi ?? 1))
    .map((p) => {
      const base = Math.round(Number(p.pi_amount) * perPi);
      const bonus = Math.max(0, Math.round(Number(p.bonus_points ?? 0)));
      return {
        id: String(p.id),
        piAmount: Number(p.pi_amount),
        usd: Math.round(Number(p.pi_amount) * rate * 10000) / 10000,
        basePoints: base,
        bonusPoints: bonus,
        points: base + bonus,
      };
    });
  return { piUsd: rate, usdPerMillion, packages };
}

// The lifetime feed unlock (0030) is the one payment that is not a points top-up.
export const LIFETIME_PACKAGE = 'feed_lifetime';

const near = (a, b) => Math.abs(Number(a) - Number(b)) < 1e-7;
/** The Pi network of an account (0038): its payments use that network's Pi app only. */
const networkOf = (user) => user.network ?? getConfig().piNetwork;
const isTestnet = (p) => /testnet/i.test(String(p?.network ?? ''));

/** Users under age review or suspended cannot pay (Sections 9.3, 12.4). */
function assertCanPay(user) {
  if (!user || user.deleted_at) throw new AppError(401, 'UNAUTHENTICATED', 'Sign in required');
  if (user.status !== 'active')
    throw new AppError(403, 'PAYMENTS_BLOCKED', 'Payments are not available for this account.');
}

/**
 * Checks a Pi PaymentDTO against our user and price list. Identity, amount and package come from
 * Pi + the server price list, never from the client (guardrail 9).
 */
async function validatePayment(payment, user) {
  const fail = (code, msg) => {
    throw new AppError(400, code, msg);
  };
  if (!payment || typeof payment.identifier !== 'string') fail('PAYMENT_INVALID', 'Invalid payment');
  if (payment.user_uid !== user.pi_uid) fail('PAYMENT_USER_MISMATCH', 'This payment belongs to another user');
  if (payment.direction !== 'user_to_app') fail('PAYMENT_INVALID', 'Only wallet top-ups are supported');
  if (isTestnet(payment) !== (networkOf(user) === 'testnet'))
    fail(
      'PAYMENT_WRONG_NETWORK',
      networkOf(user) === 'testnet'
        ? 'Only Testnet payments are accepted'
        : 'Testnet payments are not accepted',
    );
  if (payment.metadata?.appUserId !== user.id)
    fail('PAYMENT_USER_MISMATCH', 'This payment belongs to another user');
  // A payment we already recorded keeps the price frozen at approve time (a later price change never
  // affects it).
  const known = await findTx(payment.identifier);
  if (known && known.package_id === payment.metadata?.packageId) {
    if (!near(payment.amount, known.amount)) fail('PAYMENT_AMOUNT_MISMATCH', 'The amount does not match');
    return { id: known.package_id, piAmount: Number(known.amount), points: known.points_to_credit };
  }
  // Lifetime feed unlock (0030): one payment of feed_lifetime_pi, no points.
  if (payment.metadata?.packageId === LIFETIME_PACKAGE) {
    const price = Number(await getSetting('feed_lifetime_pi', 0.9));
    if (!near(payment.amount, price)) fail('PAYMENT_AMOUNT_MISMATCH', 'The amount does not match the price');
    return { id: LIFETIME_PACKAGE, piAmount: price, points: 0 };
  }
  const { packages, piUsd } = await getPackages();
  const pkg = packages.find((p) => p.id === payment.metadata?.packageId);
  if (!pkg) fail('PACKAGE_NOT_FOUND', 'Unknown top-up package');
  if (!near(payment.amount, pkg.piAmount))
    fail('PAYMENT_AMOUNT_MISMATCH', 'The amount does not match the package');
  return { ...pkg, piUsd };
}

/** Top-up packages for one user, with their network's admin switch. */
export async function packagesFor(userId) {
  const [list, user] = await Promise.all([getPackages(), getUserById(userId)]);
  return { ...list, enabled: user ? await paymentsEnabled(networkOf(user)) : false };
}

async function findTx(paymentId) {
  return unwrap(
    await db().from('pi_u2a_transactions').select('*').eq('pi_payment_id', paymentId).maybeSingle(),
  );
}

async function setTxStatus(paymentId, status, raw) {
  unwrap(
    await db()
      .from('pi_u2a_transactions')
      .update({ status, ...(raw ? { raw_payment: raw } : {}) })
      .eq('pi_payment_id', paymentId)
      .eq('credited', false)
      .in('status', ['created', 'approved']),
  );
}

/** Create our record (idempotent). Tokens and the Pi price are computed and frozen here (approve time). */
async function ensureTx(payment, user, pkg) {
  const existing = await findTx(payment.identifier);
  if (existing) {
    if (existing.user_id !== user.id)
      throw new AppError(409, 'PAYMENT_USER_MISMATCH', 'This payment belongs to another user');
    return existing;
  }
  const { data, error } = await db()
    .from('pi_u2a_transactions')
    .insert({
      pi_payment_id: payment.identifier,
      user_id: user.id,
      package_id: pkg.id,
      amount: pkg.piAmount,
      points_to_credit: pkg.points,
      pi_usd_rate: pkg.piUsd ?? null,
      memo: payment.memo ?? null,
      status: 'created',
      raw_payment: payment,
    })
    .select('*')
    .single();
  if (error?.code === '23505') return findTx(payment.identifier); // concurrent approve
  if (error) throw error;
  return data;
}

/** onReadyForServerApproval → verify with Pi, record, approve at Pi. Safe to call twice. */
export async function approve(userId, paymentId) {
  const user = await getUserById(userId);
  assertCanPay(user);
  if (!(await paymentsEnabled(networkOf(user))))
    throw new AppError(403, 'PAYMENTS_OFF', 'Payments are not open yet.');
  const payment = await pi.getPayment(networkOf(user), paymentId);
  if (payment.status?.cancelled || payment.status?.user_cancelled) {
    throw new AppError(409, 'PAYMENT_CANCELLED', 'This payment was cancelled');
  }
  const pkg = await validatePayment(payment, user);
  if (pkg.id === LIFETIME_PACKAGE && !(await findTx(paymentId)) && (await isFeedUnlocked(user.id)))
    throw new AppError(409, 'ALREADY_UNLOCKED', 'This account is already unlocked for life');
  const tx = await ensureTx(payment, user, pkg);
  if (tx.status === 'completed' || tx.status === 'cancelled' || tx.status === 'failed') {
    return { status: tx.status, points: tx.points_to_credit };
  }
  if (!payment.status?.developer_approved) {
    try {
      await pi.approvePayment(networkOf(user), paymentId);
    } catch (err) {
      await setTxStatus(paymentId, 'failed');
      throw err;
    }
  }
  await setTxStatus(paymentId, 'approved', payment);
  // The row may have been 'created' → now 'approved'.
  return { status: 'approved', points: tx.points_to_credit };
}

/**
 * Settle a payment from a fresh Pi PaymentDTO (used by complete, incomplete and reconciliation):
 * - verified blockchain tx → complete at Pi (if needed) and credit exactly once
 * - cancelled at Pi → mark cancelled
 * - never approved by us → cancel at Pi so the user is not blocked
 * - approved, no tx yet → still pending
 * @returns {Promise<{ status: string, credited?: boolean, points?: number, balance?: number }>}
 */
async function settle(payment, user, { expectedTxid = null } = {}) {
  const pid = payment.identifier;
  if (payment.status?.cancelled || payment.status?.user_cancelled) {
    await setTxStatus(pid, 'cancelled', payment);
    return { status: 'cancelled' };
  }
  const tx = payment.transaction;
  if (tx?.txid) {
    if (expectedTxid && tx.txid !== expectedTxid)
      throw new AppError(400, 'TXID_MISMATCH', 'Transaction id mismatch');
    if (!tx.verified && !payment.status?.transaction_verified) {
      return { status: 'pending_verification' }; // Pi hasn't verified the blockchain tx yet; reconcile later
    }
    const pkg = await validatePayment(payment, user);
    const row = await ensureTx(payment, user, pkg);
    if (!near(row.amount, payment.amount))
      throw new AppError(400, 'PAYMENT_AMOUNT_MISMATCH', 'Amount mismatch');
    if (!payment.status?.developer_completed) {
      // Per Pi docs: if /complete fails, do NOT credit.
      await pi.completePayment(networkOf(user), pid, tx.txid);
    }
    const r = unwrap(
      await db().rpc('complete_pi_payment', { p_payment_id: pid, p_txid: tx.txid, p_raw: payment }),
    );
    return {
      status: 'completed',
      credited: r.credited,
      points: r.points,
      balance: Number(r.balance ?? 0),
      unlocked: Boolean(r.unlocked),
    };
  }
  if (!payment.status?.developer_approved) {
    // Never approved by us (e.g. approval failed): cancel so the user can start a new payment.
    try {
      await pi.cancelPayment(networkOf(user), pid);
    } catch (err) {
      logger.warn({ status: err.piStatus }, 'Pi cancel failed');
    }
    await setTxStatus(pid, 'cancelled', payment);
    return { status: 'cancelled' };
  }
  return { status: 'pending' };
}

/** onReadyForServerCompletion → verify txid with Pi, complete, credit once. Safe to call twice. */
export async function complete(userId, paymentId, txid) {
  const user = await getUserById(userId);
  if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Sign in required');
  const row = await findTx(paymentId);
  if (!row || row.user_id !== user.id) throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Payment not found');
  if (row.status === 'completed') {
    const w = unwrap(await db().from('point_wallets').select('balance').eq('user_id', user.id).maybeSingle());
    return {
      status: 'completed',
      credited: false,
      points: row.points_to_credit,
      balance: Number(w?.balance ?? 0),
      unlocked: row.package_id === LIFETIME_PACKAGE,
    };
  }
  const payment = await pi.getPayment(networkOf(user), paymentId);
  if (payment.user_uid !== user.pi_uid)
    throw new AppError(400, 'PAYMENT_USER_MISMATCH', 'This payment belongs to another user');
  if (!payment.transaction?.txid)
    throw new AppError(409, 'PAYMENT_NOT_SUBMITTED', 'The payment has no blockchain transaction yet');
  return settle(payment, user, { expectedTxid: txid });
}

/** onCancel → mark our row cancelled (no Pi call needed: the user cancelled in the Pi wallet). */
export async function cancel(userId, paymentId) {
  const row = await findTx(paymentId);
  if (row && row.user_id !== userId) throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Payment not found');
  if (row) await setTxStatus(paymentId, 'cancelled');
  return { status: row ? 'cancelled' : 'unknown' };
}

/** onIncompletePaymentFound → re-fetch from Pi (never trust the client copy) and settle. */
export async function resolveIncomplete(userId, paymentId) {
  const user = await getUserById(userId);
  if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Sign in required');
  const payment = await pi.getPayment(networkOf(user), paymentId);
  if (payment.user_uid !== user.pi_uid)
    throw new AppError(400, 'PAYMENT_USER_MISMATCH', 'This payment belongs to another user');
  return settle(payment, user);
}

/** Reconciliation job: re-check rows stuck in created/approved for > 10 minutes. */
/** Re-check one stored payment against the Pi API and settle it (shared by reconciliation and admin). */
async function recheckRow(row) {
  const user = await getUserById(row.user_id);
  if (!user) {
    await setTxStatus(row.pi_payment_id, 'failed');
    return { status: 'failed' };
  }
  const payment = await pi.getPayment(networkOf(user), row.pi_payment_id);
  if (payment.user_uid !== user.pi_uid) {
    await setTxStatus(row.pi_payment_id, 'failed', payment);
    return { status: 'failed' };
  }
  const r = await settle(payment, user);
  // Approved but never signed for over a day: give up on our side.
  if (r.status === 'pending' && Date.now() - new Date(row.created_at).getTime() > 24 * 3600_000) {
    await setTxStatus(row.pi_payment_id, 'cancelled', payment);
    return { status: 'cancelled' };
  }
  return r;
}

/** Admin "re-check" button (Section 13.5): only for payments not yet completed or cancelled. */
export async function recheckPayment(paymentId) {
  const row = unwrap(
    await db()
      .from('pi_u2a_transactions')
      .select('pi_payment_id, user_id, status, created_at')
      .eq('pi_payment_id', paymentId)
      .maybeSingle(),
  );
  if (!row) throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Payment not found');
  if (!['created', 'approved', 'failed'].includes(row.status)) return { status: row.status, changed: false };
  const r = await recheckRow(row);
  return { ...r, changed: true };
}

export async function reconcileStuckPayments({ olderThanMinutes = 10, limit = 50 } = {}) {
  const cutoff = new Date(Date.now() - olderThanMinutes * 60_000).toISOString();
  const rows = unwrap(
    await db()
      .from('pi_u2a_transactions')
      .select('pi_payment_id, user_id, status, created_at')
      .in('status', ['created', 'approved'])
      .lt('updated_at', cutoff)
      .order('created_at')
      .limit(limit),
  );
  const results = {};
  for (const row of rows) {
    try {
      const r = await recheckRow(row);
      results[r.status] = (results[r.status] ?? 0) + 1;
    } catch (err) {
      results.error = (results.error ?? 0) + 1;
      logger.warn({ code: err.code, status: err.piStatus }, 'reconcile: payment check failed');
    }
  }
  return { checked: rows.length, results };
}

export async function listPayments(userId) {
  const rows = unwrap(
    await db()
      .from('pi_u2a_transactions')
      .select('pi_payment_id, package_id, amount, points_to_credit, status, txid, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(50),
  );
  return rows.map((r) => ({
    paymentId: r.pi_payment_id,
    packageId: r.package_id,
    amount: Number(r.amount),
    points: r.points_to_credit,
    status: r.status,
    txid: r.txid,
    createdAt: r.created_at,
  }));
}
