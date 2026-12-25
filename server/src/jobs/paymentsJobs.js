import { db } from '../db.js';
import { getConfig } from '../config.js';
import { logger } from '../logger.js';
import { reconcileStuckPayments } from '../services/paymentService.js';

const every = (ms, fn, name) => {
  const run = () => fn().catch((err) => logger.error({ err, job: name }, 'job failed'));
  setTimeout(run, 15_000).unref(); // first run shortly after start
  const t = setInterval(run, ms);
  t.unref();
  return t;
};

/** Hourly: bill users whose local week just started (extra categories). Once per user per week (DB). */
export async function runWeeklyBilling() {
  const { data, error } = await db().rpc('bill_due_weeks');
  if (error) throw error;
  if (data) logger.info({ billed: data }, 'weekly billing');
}

/** Every 10 min: payments stuck in created/approved are re-checked with Pi (Section 9.3). */
export async function runReconcile() {
  const { piKeys } = getConfig();
  if (!piKeys.mainnet && !piKeys.testnet) return; // payments not configured yet
  const r = await reconcileStuckPayments();
  if (r.checked) logger.info(r, 'payment reconciliation');
}

/** Hourly: low-balance and monthly top-up reminders (in-app bell). */
export async function runWalletReminders() {
  const { data, error } = await db().rpc('notify_wallet_reminders');
  if (error) throw error;
  if (data) logger.info({ sent: data }, 'wallet reminders');
}

export function startPaymentJobs() {
  every(60 * 60_000, runWeeklyBilling, 'weeklyBilling');
  every(10 * 60_000, runReconcile, 'reconcilePayments');
  every(60 * 60_000, runWalletReminders, 'walletReminders');
}
