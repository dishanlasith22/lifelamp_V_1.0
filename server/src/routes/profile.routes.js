import { Router } from 'express';
import { z } from 'zod';
import { ah } from '../utils/asyncHandler.js';
import { getUserById, deleteUnconfirmedUser, updateUser } from '../services/userService.js';
import { getOnboardingOptions } from '../services/lookupService.js';
import { saveProfile } from '../services/profileService.js';
import { buildSession } from '../services/sessionService.js';
import { AppError } from '../utils/errors.js';

const router = Router();

async function currentUser(req) {
  const user = await getUserById(req.auth.userId);
  if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Sign in required');
  return user;
}

// GET /api/me → profile + onboarding state + wallet summary
router.get(
  '/me',
  ah(async (req, res) => res.json(await buildSession(await currentUser(req)))),
);

// GET /api/onboarding/options → active age bands, life situations, fields (all from DB)
router.get(
  '/onboarding/options',
  ah(async (_req, res) => res.json(await getOnboardingOptions())),
);

// PUT /api/me/profile → onboarding / profile edit
router.put(
  '/me/profile',
  ah(async (req, res) => {
    const existing = await currentUser(req);
    const user = await saveProfile(existing.id, req.body, existing);
    res.json(await buildSession(user));
  }),
);

// PATCH /api/me/language → quick language switch from the UI
router.patch(
  '/me/language',
  ah(async (req, res) => {
    const { language } = z.object({ language: z.string().min(2).max(5) }).parse(req.body);
    const { getLanguages } = await import('../services/lookupService.js');
    if (!(await getLanguages()).some((l) => l.code === language)) {
      throw new AppError(400, 'INVALID_LANGUAGE', 'Unknown language');
    }
    const user = await updateUser(req.auth.userId, { preferred_language: language });
    res.json(await buildSession(user));
  }),
);

// POST /api/me/decline-adult → 18+ gate declined: delete the account so nothing is stored.
router.post(
  '/me/decline-adult',
  ah(async (req, res) => {
    await deleteUnconfirmedUser(req.auth.userId);
    res.status(204).end();
  }),
);

export default router;
