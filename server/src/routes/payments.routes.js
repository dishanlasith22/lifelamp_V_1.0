import { Router } from 'express';
import { z } from 'zod';
import { ah } from '../utils/asyncHandler.js';
import { paymentsLimiter } from '../middleware/rateLimit.js';
import {
  approve,
  cancel,
  complete,
  listPayments,
  packagesFor,
  resolveIncomplete,
} from '../services/paymentService.js';
import { getLedger, getWalletOverview } from '../services/walletService.js';

// Pi U2A top-ups (Section 9.3) and the points wallet (Section 10). All payments are wallet top-ups.
const router = Router();
router.use('/payments', paymentsLimiter);

const paymentId = z
  .string()
  .trim()
  .min(4)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/);

router.get(
  '/payments/packages',
  ah(async (req, res) => res.json(await packagesFor(req.auth.userId))),
);
router.get(
  '/payments',
  ah(async (req, res) => res.json({ payments: await listPayments(req.auth.userId) })),
);

router.post(
  '/payments/approve',
  ah(async (req, res) => {
    const b = z.object({ paymentId }).parse(req.body);
    res.json(await approve(req.auth.userId, b.paymentId));
  }),
);
router.post(
  '/payments/complete',
  ah(async (req, res) => {
    const b = z
      .object({
        paymentId,
        txid: z
          .string()
          .trim()
          .min(8)
          .max(128)
          .regex(/^[A-Za-z0-9]+$/),
      })
      .parse(req.body);
    res.json(await complete(req.auth.userId, b.paymentId, b.txid));
  }),
);
router.post(
  '/payments/cancel',
  ah(async (req, res) => {
    const b = z.object({ paymentId }).parse(req.body);
    res.json(await cancel(req.auth.userId, b.paymentId));
  }),
);
// The client forwards the PaymentDTO from onIncompletePaymentFound; only its id is used —
// the payment is always re-fetched from Pi.
router.post(
  '/payments/incomplete',
  ah(async (req, res) => {
    const b = z.object({ payment: z.object({ identifier: paymentId }).passthrough() }).parse(req.body);
    res.json(await resolveIncomplete(req.auth.userId, b.payment.identifier));
  }),
);

router.get(
  '/wallet',
  ah(async (req, res) => res.json(await getWalletOverview(req.auth.userId))),
);
router.get(
  '/wallet/ledger',
  ah(async (req, res) => {
    const q = z
      .object({
        before: z.coerce.number().int().positive().optional(),
        limit: z.coerce.number().int().min(1).max(100).default(30),
      })
      .parse(req.query);
    res.json(await getLedger(req.auth.userId, q));
  }),
);

export default router;
