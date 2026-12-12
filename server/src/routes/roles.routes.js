import { Router } from 'express';
import { ah } from '../utils/asyncHandler.js';
import { getRoles } from '../services/lookupService.js';

const router = Router();
router.get(
  '/roles',
  ah(async (_req, res) => res.json({ roles: await getRoles() })),
);
export default router;
