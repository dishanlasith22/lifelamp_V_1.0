import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { db } from '../db.js';
import { ah } from '../utils/asyncHandler.js';
import { AppError, unwrap } from '../utils/errors.js';
import { getPackages, LIFETIME_PACKAGE } from '../services/paymentService.js';
import { unlockOffer } from '../services/feedService.js';

// DEV ONLY: simulate a completed top-up so the wallet can be tested outside the Pi Browser.
// Loaded only when NODE_ENV=development AND PI_SANDBOX=true (same switch as the dev login);
// the module does not exist in production. It goes through the same crediting function as real
// payments (complete_pi_payment), with a 'dev-' payment id and no Pi involved.
const router = Router();

router.post(
  '/dev/topup',
  ah(async (req, res) => {
    const { packageId } = z.object({ packageId: z.string().min(1).max(40) }).parse(req.body);
    const pkg =
      packageId === LIFETIME_PACKAGE
        ? { id: LIFETIME_PACKAGE, piAmount: (await unlockOffer()).pi, points: 0 }
        : (await getPackages()).packages.find((p) => p.id === packageId);
    if (!pkg) throw new AppError(400, 'PACKAGE_NOT_FOUND', 'Unknown package');
    const pid = `dev-${randomUUID()}`;
    unwrap(
      await db()
        .from('pi_u2a_transactions')
        .insert({
          pi_payment_id: pid,
          user_id: req.auth.userId,
          package_id: pkg.id,
          amount: pkg.piAmount,
          points_to_credit: pkg.points,
          pi_usd_rate: pkg.piUsd ?? null,
          memo: 'DEV simulated top-up',
          status: 'approved',
        }),
    );
    const r = unwrap(
      await db().rpc('complete_pi_payment', { p_payment_id: pid, p_txid: null, p_raw: { dev: true } }),
    );
    res.json({
      status: 'completed',
      credited: r.credited,
      points: r.points,
      balance: Number(r.balance ?? 0),
      unlocked: Boolean(r.unlocked),
      dev: true,
    });
  }),
);

export default router;
