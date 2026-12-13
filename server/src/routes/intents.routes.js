import { Router } from 'express';
import { z } from 'zod';
import { ah } from '../utils/asyncHandler.js';
import { chatLimiter } from '../middleware/rateLimit.js';
import { createIntent, findMatches, listMine, whereToFind, withdraw } from '../services/intentService.js';
import { HELP_CATEGORIES, ITEM_CATEGORIES } from '../services/schemas/matching.js';

// Objective 3: needs & offers (giveaways and free help only, same country).
const router = Router();
const id = z.string().uuid();

const intentSchema = z
  .object({
    kind: z.enum(['need', 'offer']),
    type: z.enum(['item', 'help']),
    itemCategory: z.enum(ITEM_CATEGORIES),
    title: z.string().trim().min(3).max(80),
    description: z.string().trim().max(600).optional(),
    // DECISION: one photo as base64 JSON (the client shrinks it) instead of multipart: no extra
    // dependency; the server re-encodes it with sharp, which strips EXIF/GPS.
    photo: z.string().max(8_000_000).optional(),
  })
  .refine((v) => (v.type === 'help') === HELP_CATEGORIES.includes(v.itemCategory), {
    message: 'Category does not match the type',
    path: ['itemCategory'],
  });

router.post(
  '/intents',
  ah(async (req, res) =>
    res.status(201).json(await createIntent(req.auth.userId, intentSchema.parse(req.body))),
  ),
);
router.get(
  '/intents/mine',
  ah(async (req, res) => res.json(await listMine(req.auth.userId))),
);
router.delete(
  '/intents/:id',
  ah(async (req, res) => res.json(await withdraw(req.auth.userId, id.parse(req.params.id)))),
);
router.get(
  '/intents/:id/matches',
  ah(async (req, res) => res.json(await findMatches(req.auth.userId, id.parse(req.params.id)))),
);
router.post(
  '/intents/where-to-find',
  chatLimiter,
  ah(async (req, res) => {
    const b = z
      .object({
        title: z.string().trim().min(2).max(80),
        itemCategory: z.enum(ITEM_CATEGORIES).default('other'),
      })
      .parse(req.body);
    res.json(await whereToFind(req.auth.userId, b));
  }),
);

export default router;
