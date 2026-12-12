import { Router } from 'express';
import { z } from 'zod';
import { ah } from '../utils/asyncHandler.js';
import {
  createReminder,
  deleteReminder,
  listReminders,
  updateReminder,
} from '../services/reminderService.js';
import { listNotifications, markRead } from '../services/notificationService.js';

const router = Router();
const id = z.string().uuid();

router.get(
  '/reminders',
  ah(async (req, res) => res.json({ reminders: await listReminders(req.auth.userId) })),
);
router.post(
  '/reminders',
  ah(async (req, res) => res.status(201).json(await createReminder(req.auth.userId, req.body))),
);
router.patch(
  '/reminders/:id',
  ah(async (req, res) => res.json(await updateReminder(req.auth.userId, id.parse(req.params.id), req.body))),
);
router.delete(
  '/reminders/:id',
  ah(async (req, res) => {
    await deleteReminder(req.auth.userId, id.parse(req.params.id));
    res.status(204).end();
  }),
);

router.get(
  '/notifications',
  ah(async (req, res) => res.json(await listNotifications(req.auth.userId))),
);
router.post(
  '/notifications/read',
  ah(async (req, res) => {
    const { ids } = z
      .object({ ids: z.array(z.coerce.number().int()).max(100).optional() })
      .parse(req.body ?? {});
    await markRead(req.auth.userId, ids);
    res.status(204).end();
  }),
);

export default router;
