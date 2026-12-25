import { Router } from 'express';
import { z } from 'zod';
import { ah } from '../utils/asyncHandler.js';
import { verifyPiAccessToken } from '../services/piAuthService.js';
import { upsertPiUser } from '../services/userService.js';
import { buildSession } from '../services/sessionService.js';
import { AppError } from '../utils/errors.js';

const router = Router();

// POST /api/auth/pi { accessToken, network? } → verify with Pi /v2/me, upsert user, return app JWT.
router.post(
  '/pi',
  ah(async (req, res) => {
    const { accessToken, network } = z
      .object({
        accessToken: z.string().min(10).max(4096),
        network: z.enum(['testnet', 'mainnet']).optional(),
      })
      .parse(req.body);
    const identity = await verifyPiAccessToken(accessToken); // never trust client-sent uid/username
    const { user, isNew } = await upsertPiUser({ ...identity, network });
    if (user.status === 'banned') throw new AppError(403, 'ACCOUNT_BANNED', 'This account is banned.');
    res.json({ ...(await buildSession(user, { withToken: true })), isNew });
  }),
);

export default router;
