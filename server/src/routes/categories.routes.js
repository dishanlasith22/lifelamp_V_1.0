import { Router } from 'express';
import { z } from 'zod';
import { ah } from '../utils/asyncHandler.js';
import {
  addCategory,
  getCatalog,
  getCategoryTopics,
  getMyCategories,
  removeCategory,
  setCategoryTopics,
} from '../services/categoryService.js';

const router = Router();
const uuid = z.string().uuid();

router.get(
  '/categories',
  ah(async (req, res) => res.json(await getCatalog(req.auth.userId))),
);
router.get(
  '/me/categories',
  ah(async (req, res) => res.json(await getMyCategories(req.auth.userId))),
);

router.post(
  '/me/categories',
  ah(async (req, res) => {
    // `paid` is still accepted from older clients and ignored: every category is free (0032).
    const { categoryId } = z.object({ categoryId: uuid, paid: z.boolean().optional() }).parse(req.body);
    res.status(201).json(await addCategory(req.auth.userId, categoryId));
  }),
);

router.delete(
  '/me/categories/:categoryId',
  ah(async (req, res) => {
    const categoryId = uuid.parse(req.params.categoryId);
    res.json(await removeCategory(req.auth.userId, categoryId));
  }),
);

// Sub categories of a category with the user's ticks (all ticked by default).
router.get(
  '/categories/:categoryId/topics',
  ah(async (req, res) =>
    res.json(await getCategoryTopics(req.auth.userId, uuid.parse(req.params.categoryId))),
  ),
);

router.put(
  '/me/categories/:categoryId/topics',
  ah(async (req, res) => {
    const { excluded } = z
      .object({ excluded: z.array(z.string().regex(/^[a-z0-9_]{1,80}$/)).max(500) })
      .parse(req.body);
    res.json(await setCategoryTopics(req.auth.userId, uuid.parse(req.params.categoryId), excluded));
  }),
);

export default router;
