import { Router } from 'express';
import { z } from 'zod';
import { ah } from '../utils/asyncHandler.js';
import { getPublicFeed } from '../services/publicFeedService.js';
import { getCountries, getLanguages, getRegions } from '../services/lookupService.js';
import { publicLimiter } from '../middleware/rateLimit.js';

// No auth: landing page feed + lookup lists.
const router = Router();

router.get(
  '/public/feed',
  publicLimiter,
  ah(async (req, res) => {
    const { lang } = z
      .object({
        lang: z
          .string()
          .regex(/^[a-z]{2,3}$/)
          .default('en'),
      })
      .parse(req.query);
    res.set('Cache-Control', 'public, max-age=300');
    res.json({ articles: await getPublicFeed(lang) });
  }),
);

router.get(
  '/languages',
  publicLimiter,
  ah(async (_req, res) => {
    res.set('Cache-Control', 'public, max-age=300');
    res.json({ languages: await getLanguages() });
  }),
);

router.get(
  '/countries',
  publicLimiter,
  ah(async (_req, res) => {
    res.set('Cache-Control', 'public, max-age=300');
    res.json({ countries: await getCountries() });
  }),
);

router.get(
  '/countries/:code/regions',
  publicLimiter,
  ah(async (req, res) => {
    const code = z
      .string()
      .regex(/^[A-Z]{2}$/)
      .parse(req.params.code.toUpperCase());
    res.set('Cache-Control', 'public, max-age=300');
    res.json({ regions: await getRegions(code) });
  }),
);

export default router;
