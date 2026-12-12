import { Router } from 'express';
import { z } from 'zod';
import { ah } from '../utils/asyncHandler.js';
import { upsertPiUser } from '../services/userService.js';
import { buildSession } from '../services/sessionService.js';

// DEV ONLY (CLAUDE.md M1): mock Pi login so the app can be built outside the Pi Browser.
// This module is imported only when NODE_ENV=development AND PI_SANDBOX=true (see app.js).
const router = Router();

router.post(
  '/dev',
  ah(async (req, res) => {
    const { username } = z
      .object({
        username: z
          .string()
          .regex(/^[a-zA-Z0-9_]{3,30}$/)
          .default('dev_user'),
      })
      .parse(req.body ?? {});
    const { user, isNew } = await upsertPiUser({ uid: `dev-${username.toLowerCase()}`, username });
    res.json({ ...(await buildSession(user, { withToken: true })), isNew, dev: true });
  }),
);

export default router;
