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
  reviewArticle,
} from '../services/adminArticleService.js';

// Admin console API (Section 13). Every route is protected server-side; every change is audited.
const router = Router();
const id = z.string().uuid();
const mod = requireRole('moderator');
const admin = requireRole('admin');

router.get(
  '/admin/articles',
  mod,
  ah(async (req, res) => res.json(await listArticles(req.query))),
);
router.get(
  '/admin/articles/:id',
  mod,
  ah(async (req, res) => res.json(await getArticle(id.parse(req.params.id)))),
);
router.patch(
  '/admin/articles/:id',
  mod,
  ah(async (req, res) => res.json(await editArticle(req.user.id, id.parse(req.params.id), req.body))),
);
router.post(
  '/admin/articles/:id/approve',
  mod,
  ah(async (req, res) => res.json(await reviewArticle(req.user.id, id.parse(req.params.id), 'approve'))),
);
router.post(
  '/admin/articles/:id/reject',
  mod,
  ah(async (req, res) => res.json(await reviewArticle(req.user.id, id.parse(req.params.id), 'reject'))),
);
router.post(
  '/admin/articles/bulk-approve',
  mod,
  ah(async (req, res) => {
    const { ids } = z.object({ ids: z.array(z.string().uuid()).min(1).max(100) }).parse(req.body);
    res.json(await bulkApprove(req.user.id, ids));
  }),
);

router.get(
  '/admin/options',
  mod,
  ah(async (_req, res) => {
    const [categories, ageGroups, languages] = await Promise.all([
      db()
        .from('life_categories')
        .select('key, labels')
        .eq('active', true)
        .is('deleted_at', null)
        .order('sort_order')
        .then(unwrap),
      getAgeGroups(),
      getLanguages(),
    ]);
    res.json({ categories, ageGroups, languages });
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

export default router;
