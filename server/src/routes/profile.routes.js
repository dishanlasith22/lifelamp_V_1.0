import { Router } from 'express';
import { z } from 'zod';
import { ah } from '../utils/asyncHandler.js';
import { getUserById, deleteUnconfirmedUser, updateUser } from '../services/userService.js';
import { getOnboardingOptions } from '../services/lookupService.js';
import { saveProfile } from '../services/profileService.js';
import { buildSession } from '../services/sessionService.js';
import { AppError } from '../utils/errors.js';
import { touchLastSeen } from '../services/accountStatusService.js';
import { deleteAccount, exportData } from '../services/accountService.js';
import { exportLimiter } from '../middleware/rateLimit.js';

const router = Router();

async function currentUser(req) {
  const user = await getUserById(req.auth.userId);
  if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Sign in required');
  return user;
}

// GET /api/me → profile + onboarding state + wallet summary (+ a fresh token when the current one is a day old)
router.get(
  '/me',
  ah(async (req, res) => {
    const user = await currentUser(req);
    touchLastSeen(user.id);
    res.json(await buildSession(user, { withToken: req.auth.renew }));
  }),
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

// DELETE /api/me → delete account (Section 12.5). The client asks the user to type their username first.
router.delete(
  '/me',
  ah(async (req, res) => {
    const user = await currentUser(req);
    const { confirm } = z.object({ confirm: z.string().trim() }).parse(req.body ?? {});
    if (confirm.toLowerCase() !== String(user.pi_username).toLowerCase()) {
      throw new AppError(400, 'CONFIRMATION_MISMATCH', 'Type your Pi username to confirm.');
    }
    res.json(await deleteAccount(user.id));
  }),
);

// GET /api/me/export → own data as a JSON download
router.get(
  '/me/export',
  exportLimiter,
  ah(async (req, res) => {
    const data = await exportData(req.auth.userId);
    if (!data) throw new AppError(404, 'USER_NOT_FOUND', 'User not found');
    res.setHeader('Content-Disposition', 'attachment; filename="lifelamp-my-data.json"');
    res.setHeader('Cache-Control', 'no-store');
    res.json(data);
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
