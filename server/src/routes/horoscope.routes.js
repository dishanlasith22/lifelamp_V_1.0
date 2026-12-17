import { Router } from 'express';
import { ah } from '../utils/asyncHandler.js';
import { horoscopeSaveLimiter, placeSearchLimiter } from '../middleware/rateLimit.js';
import { deleteMyChart, getMyChart, saveMyChart, searchPlaces } from '../services/horoscopeService.js';

// My Stars (stage 1): the user's own birth chart. Off unless app_settings.horoscope_enabled (staff can preview).
const router = Router();

router.get(
  '/horoscope/me',
  ah(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await getMyChart(req.auth.userId));
  }),
);

router.put(
  '/horoscope/me',
  horoscopeSaveLimiter,
  ah(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await saveMyChart(req.auth.userId, req.body));
  }),
);

router.delete(
  '/horoscope/me',
  ah(async (req, res) => res.json(await deleteMyChart(req.auth.userId))),
);

router.get(
  '/horoscope/places',
  placeSearchLimiter,
  ah(async (req, res) => res.json(await searchPlaces(req.auth.userId, req.query))),
);

export default router;
