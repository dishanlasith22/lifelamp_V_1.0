import { Router } from 'express';
import { z } from 'zod';
import { ah } from '../utils/asyncHandler.js';
import { deleteKey, listKeys, setMuted } from '../services/growthKeyService.js';
import { updateUser } from '../services/userService.js';
import { deleteLifeTrait, listLifeTraits, setLifeTraitMuted } from '../services/lifeTraitService.js';

// "What LifeLamp knows about me" (Objective 2 transparency & control).
const router = Router();
const topicKey = z.string().regex(/^[a-z0-9_]{2,80}$/);

router.get(
  '/growth-keys',
  ah(async (req, res) => res.json({ keys: await listKeys(req.auth.userId) })),
);

router.patch(
  '/growth-keys/:topicKey',
  ah(async (req, res) => {
    const { muted } = z.object({ muted: z.boolean() }).parse(req.body);
    await setMuted(req.auth.userId, topicKey.parse(req.params.topicKey), muted);
    res.json({ keys: await listKeys(req.auth.userId) });
  }),
);

router.delete(
  '/growth-keys/:topicKey',
  ah(async (req, res) => {
    await deleteKey(req.auth.userId, topicKey.parse(req.params.topicKey));
    res.json({ keys: await listKeys(req.auth.userId) });
  }),
);

// Real-life traits the chat noticed (My Stars job matching), same controls as growth keys.
const lifeTrait = z.string().regex(/^[a-z_]{2,40}$/);

router.get(
  '/life-traits',
  ah(async (req, res) => res.json({ traits: await listLifeTraits(req.auth.userId) })),
);

router.patch(
  '/life-traits/:trait',
  ah(async (req, res) => {
    const { muted } = z.object({ muted: z.boolean() }).parse(req.body);
    await setLifeTraitMuted(req.auth.userId, lifeTrait.parse(req.params.trait), muted);
    res.json({ traits: await listLifeTraits(req.auth.userId) });
  }),
);

router.delete(
  '/life-traits/:trait',
  ah(async (req, res) => {
    await deleteLifeTrait(req.auth.userId, lifeTrait.parse(req.params.trait));
    res.json({ traits: await listLifeTraits(req.auth.userId) });
  }),
);

router.patch(
  '/me/auto-tagging',
  ah(async (req, res) => {
    const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
    const user = await updateUser(req.auth.userId, { auto_tagging_enabled: enabled });
    res.json({ autoTaggingEnabled: user.auto_tagging_enabled });
  }),
);

export default router;
