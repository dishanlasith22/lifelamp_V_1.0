import { Router } from 'express';
import { z } from 'zod';
import { ah } from '../utils/asyncHandler.js';
import { getTodayFeed, recordProgress, reportArticle, setFeedback } from '../services/feedService.js';
import { AppError } from '../utils/errors.js';

const router = Router();
const articleId = z.string().uuid();

router.get(
  '/feed/today',
  ah(async (req, res) => res.json(await getTodayFeed(req.auth.userId))),
);

router.post(
  '/feed/:articleId/progress',
  ah(async (req, res) => {
    const body = z
      .object({ quizScore: z.number().int().min(0).max(3).nullish(), actionDone: z.boolean().optional() })
      .refine((b) => b.quizScore != null || b.actionDone, 'quizScore or actionDone required')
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
    if (b.targetType !== 'article')
      throw new AppError(400, 'NOT_SUPPORTED', 'This report type is not available yet.');
    res
      .status(201)
      .json(await reportArticle(req.auth.userId, articleId.parse(b.targetId), b.reason, b.details));
  }),
);

export default router;
