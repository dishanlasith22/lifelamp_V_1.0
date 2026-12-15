import { Router } from 'express';
import { z } from 'zod';
import { ah } from '../utils/asyncHandler.js';
import { db } from '../db.js';
import { unwrap } from '../utils/errors.js';
import { getAgeGroups, getLanguages } from '../services/lookupService.js';
import { requireRole } from '../middleware/requireAdmin.js';
import {
  bulkApprove,
  editArticle,
  getArticle,
  isPregenRunning,
  listArticles,
  pregenerate,
  removeArticle,
  reviewArticle,
  reviewScope,
  setArticleActive,
} from '../services/adminArticleService.js';
import { adminListIntents, adminReviewIntent } from '../services/intentService.js';

// Admin console API (Section 13). Every route is protected server-side; every change is audited.
const router = Router();
const id = z.string().uuid();
const mod = requireRole('moderator');
const admin = requireRole('admin');
// Article review is open to category-scoped reviewers; the scope is applied in every call below.
const reviewer = requireRole('reviewer');
const scope = (req) => reviewScope(req.user);

router.get(
  '/admin/articles',
  reviewer,
  ah(async (req, res) => res.json(await listArticles(req.query, await scope(req)))),
);
router.get(
  '/admin/articles/:id',
  reviewer,
  ah(async (req, res) => res.json(await getArticle(id.parse(req.params.id), await scope(req)))),
);
router.patch(
  '/admin/articles/:id',
  reviewer,
  ah(async (req, res) =>
    res.json(await editArticle(req.user.id, id.parse(req.params.id), req.body, await scope(req))),
  ),
);
// Articles tab (Catalog): deactivate / activate / remove — admins only, registered before /:decision.
router.post(
  '/admin/articles/:id/deactivate',
  admin,
  ah(async (req, res) => res.json(await setArticleActive(req.user.id, id.parse(req.params.id), false))),
);
router.post(
  '/admin/articles/:id/activate',
  admin,
  ah(async (req, res) => res.json(await setArticleActive(req.user.id, id.parse(req.params.id), true))),
);
router.delete(
  '/admin/articles/:id',
  admin,
  ah(async (req, res) => res.json(await removeArticle(req.user.id, id.parse(req.params.id)))),
);
router.post(
  '/admin/articles/:id/:decision',
  reviewer,
  ah(async (req, res) => {
    const decision = z.enum(['approve', 'reject']).parse(req.params.decision);
    res.json(await reviewArticle(req.user.id, id.parse(req.params.id), decision, await scope(req)));
  }),
);
router.post(
  '/admin/articles/bulk-approve',
  reviewer,
  ah(async (req, res) => {
    const { ids } = z.object({ ids: z.array(z.string().uuid()).min(1).max(100) }).parse(req.body);
    res.json(await bulkApprove(req.user.id, ids, await scope(req)));
  }),
);

router.get(
  '/admin/options',
  reviewer,
  ah(async (req, res) => {
    const [categories, ageGroups, languages] = await Promise.all([
      db()
        .from('life_categories')
        .select('id, key, labels')
        .eq('active', true)
        .is('deleted_at', null)
        .order('sort_order')
        .then(unwrap),
      getAgeGroups(),
      getLanguages(),
    ]);
    // Reviewers only get their own categories.
    let cats = categories;
    if (req.user.role === 'reviewer') {
      const mine = unwrap(
        await db().from('reviewer_categories').select('category_id').eq('user_id', req.user.id),
      );
      const ids = new Set(mine.map((r) => r.category_id));
      cats = categories.filter((c) => ids.has(c.id));
    }
    res.json({ categories: cats, ageGroups, languages });
  }),
);

router.get(
  '/admin/pregenerate',
  admin,
  ah(async (_req, res) => res.json({ running: isPregenRunning() })),
);
router.post(
  '/admin/pregenerate',
  admin,
  ah(async (req, res) => res.json(await pregenerate(req.user.id, req.body))),
);

// Intent moderation queue (Section 11.4: 'review' posts stay hidden until approved).
router.get(
  '/admin/intents',
  mod,
  ah(async (req, res) => {
    const { status } = z
      .object({ status: z.enum(['needs_review', 'pending', 'rejected', 'approved']).default('needs_review') })
      .parse(req.query);
    res.json(await adminListIntents(status));
  }),
);
router.post(
  '/admin/intents/:id/:decision',
  mod,
  ah(async (req, res) => {
    const decision = z.enum(['approve', 'reject']).parse(req.params.decision);
    res.json(await adminReviewIntent(req.user.id, id.parse(req.params.id), decision));
  }),
);

export default router;
