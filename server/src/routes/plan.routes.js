import { Router } from 'express';
import { z } from 'zod';
import { ah } from '../utils/asyncHandler.js';
import { chatLimiter } from '../middleware/rateLimit.js';
import {
  getCurrentReflection,
  getPlan,
  personalizeNode,
  setNodeStatus,
  submitReflection,
} from '../services/planService.js';
import { DIMENSIONS } from '../services/schemas/article.js';

// Objective 4: lifetime plan flowchart + weekly reflection.
const router = Router();
const nodeId = z.string().uuid();

router.get(
  '/plan',
  ah(async (req, res) => res.json(await getPlan(req.auth.userId))),
);

router.post(
  '/plan/nodes/:id/status',
  ah(async (req, res) => {
    const { status } = z
      .object({ status: z.enum(['active', 'completed', 'skipped', 'upcoming']) })
      .parse(req.body);
    res.json(await setNodeStatus(req.auth.userId, nodeId.parse(req.params.id), status));
  }),
);

// One Gemini call the first time only (cached on the node); same rate limit as chat.
router.post(
  '/plan/nodes/:id/personalize',
  chatLimiter,
  ah(async (req, res) => res.json(await personalizeNode(req.auth.userId, nodeId.parse(req.params.id)))),
);

router.get(
  '/reflection/current',
  ah(async (req, res) => res.json(await getCurrentReflection(req.auth.userId))),
);

router.post(
  '/reflection',
  ah(async (req, res) => {
    const { answers } = z
      .object({
        answers: z
          .array(z.object({ dimension: z.enum(DIMENSIONS), answer: z.string().max(500) }))
          .min(1)
          .max(3),
      })
      .parse(req.body);
    res.status(201).json(await submitReflection(req.auth.userId, answers));
  }),
);

export default router;
