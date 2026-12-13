import { Router } from 'express';
import { z } from 'zod';
import { ah } from '../utils/asyncHandler.js';
import {
  acceptRequest,
  blockUser,
  createRequest,
  finishRoom,
  getRoom,
  leaveFeedback,
  listMessages,
  listRequests,
  listRooms,
  respondRequest,
  sendMessage,
} from '../services/matchService.js';

// Opt-in match requests → chat rooms (Objective 3, guardrail 3: accountable, retained, reportable).
const router = Router();
const id = z.string().uuid();
const uid = (req) => req.auth.userId;

router.get(
  '/match-requests',
  ah(async (req, res) => res.json(await listRequests(uid(req)))),
);
router.post(
  '/match-requests',
  ah(async (req, res) => {
    const b = z.object({ myIntentId: id, theirIntentId: id }).parse(req.body);
    res.status(201).json(await createRequest(uid(req), b.myIntentId, b.theirIntentId));
  }),
);
router.post(
  '/match-requests/:id/accept',
  ah(async (req, res) => res.json(await acceptRequest(uid(req), id.parse(req.params.id)))),
);
router.post(
  '/match-requests/:id/decline',
  ah(async (req, res) => res.json(await respondRequest(uid(req), id.parse(req.params.id), 'decline'))),
);
router.post(
  '/match-requests/:id/cancel',
  ah(async (req, res) => res.json(await respondRequest(uid(req), id.parse(req.params.id), 'cancel'))),
);

router.get(
  '/match-rooms',
  ah(async (req, res) => res.json(await listRooms(uid(req)))),
);
router.get(
  '/match-rooms/:id',
  ah(async (req, res) => res.json(await getRoom(uid(req), id.parse(req.params.id)))),
);
router.get(
  '/match-rooms/:id/messages',
  ah(async (req, res) => {
    const { after } = z.object({ after: z.coerce.number().int().min(0).default(0) }).parse(req.query);
    res.json(await listMessages(uid(req), id.parse(req.params.id), after));
  }),
);
router.post(
  '/match-rooms/:id/messages',
  ah(async (req, res) => {
    const { content } = z.object({ content: z.string().trim().min(1).max(1000) }).parse(req.body);
    res.status(201).json(await sendMessage(uid(req), id.parse(req.params.id), content));
  }),
);
router.post(
  '/match-rooms/:id/complete',
  ah(async (req, res) => res.json(await finishRoom(uid(req), id.parse(req.params.id), 'complete'))),
);
router.post(
  '/match-rooms/:id/close',
  ah(async (req, res) => res.json(await finishRoom(uid(req), id.parse(req.params.id), 'close'))),
);
router.post(
  '/match-rooms/:id/feedback',
  ah(async (req, res) => {
    const b = z
      .object({
        rating: z.union([z.literal(1), z.literal(-1)]),
        tag: z.enum(['on_time', 'as_described', 'friendly', 'no_show', 'rude', 'unsafe']).optional(),
      })
      .parse(req.body);
    res.json(await leaveFeedback(uid(req), id.parse(req.params.id), b.rating, b.tag));
  }),
);
router.post(
  '/users/:id/block',
  ah(async (req, res) => res.json(await blockUser(uid(req), id.parse(req.params.id)))),
);

export default router;
