import { Router } from 'express';
import { reportTarget } from '../services/matchService.js';
import { z } from 'zod';
import { ah } from '../utils/asyncHandler.js';
import {
  getFeedPage,
  isFeedUnlocked,
  unlockOfferFor,
  recordProgress,
  reportArticle,
  setFeedback,
  setRepeat,
} from '../services/feedService.js';
import { getUserById } from '../services/userService.js';

const router = Router();
const articleId = z.string().uuid();

// One page of the scrolling feed (0030): ?offset = articles the client already has today.
router.get(
  '/feed/today',
  ah(async (req, res) => {
    const { offset } = z
      .object({ offset: z.coerce.number().int().min(0).max(2000).default(0) })
      .parse(req.query);
    res.json(await getFeedPage(req.auth.userId, { offset }));
  }),
);

// Price and text of the lifetime unlock (admin settings), and whether this account has it.
router.get(
  '/feed/unlock',
  ah(async (req, res) => {
    const offer = await unlockOfferFor(await getUserById(req.auth.userId));
    res.json({ ...offer, unlocked: await isFeedUnlocked(req.auth.userId) });
  }),
);

router.post(
  '/feed/:articleId/progress',
  ah(async (req, res) => {
    const body = z
      .object({
        quizScore: z.number().int().min(0).max(3).nullish(),
        actionDone: z.boolean().optional(),
        read: z.boolean().optional(), // the full text was opened ("See more"): completes the lesson (0018)
      })
      .refine((b) => b.quizScore != null || b.actionDone || b.read, 'quizScore, actionDone or read required')
      .parse(req.body);
    res.json(await recordProgress(req.auth.userId, articleId.parse(req.params.articleId), body));
  }),
);

router.post(
  '/feed/:articleId/feedback',
  ah(async (req, res) => {
    const { feedback } = z
      .object({ feedback: z.enum(['helpful', 'not_helpful']).nullable() })
      .parse(req.body);
    await setFeedback(req.auth.userId, articleId.parse(req.params.articleId), feedback);
    res.status(204).end();
  }),
);

// W / M: show this article again every week / month (null = off).
router.put(
  '/feed/:articleId/repeat',
  ah(async (req, res) => {
    const { every } = z.object({ every: z.enum(['week', 'month']).nullable() }).parse(req.body);
    res.json(await setRepeat(req.auth.userId, articleId.parse(req.params.articleId), every));
  }),
);

// Reports (Section 6.8). Articles now; users, intents and match messages arrive with M6.
router.post(
  '/reports',
  ah(async (req, res) => {
    const b = z
      .object({
        targetType: z.enum(['user', 'intent', 'match_message', 'article']),
        targetId: z.string().min(1).max(80),
        reason: z.enum([
          'prohibited_item',
          'scam',
          'harassment',
          'sexual_content',
          'possible_minor',
          'violence',
          'spam',
          'wrong_information',
          'other',
        ]),
        details: z.string().trim().max(500).optional(),
      })
      .parse(req.body);
    if (b.targetType !== 'article') return res.status(201).json(await reportTarget(req.auth.userId, b));
    res
      .status(201)
      .json(await reportArticle(req.auth.userId, articleId.parse(b.targetId), b.reason, b.details));
  }),
);

export default router;
