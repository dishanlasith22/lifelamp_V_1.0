import { Router } from 'express';
import { z } from 'zod';
import { ah } from '../utils/asyncHandler.js';
import { addCategory, getCatalog, getMyCategories, removeCategory } from '../services/categoryService.js';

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
    const { categoryId, paid } = z
      .object({ categoryId: uuid, paid: z.boolean().default(false) })
      .parse(req.body);
    res.status(201).json(await addCategory(req.auth.userId, categoryId, { paid }));
  }),
);

router.delete(
  '/me/categories/:categoryId',
  ah(async (req, res) => {
    const categoryId = uuid.parse(req.params.categoryId);
    res.json(await removeCategory(req.auth.userId, categoryId));
  }),
);

export default router;
