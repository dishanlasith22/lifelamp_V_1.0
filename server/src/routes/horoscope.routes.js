import { Router } from 'express';
import { ah } from '../utils/asyncHandler.js';
import { horoscopeSaveLimiter, placeSearchLimiter, traitQrReadLimiter } from '../middleware/rateLimit.js';
import {
  acceptTerms,
  deleteMyChart,
  getMyChart,
  saveMyChart,
  searchPlaces,
} from '../services/horoscopeService.js';
import { createMyGuide, getMyGuide } from '../services/horoscopeGuideService.js';
import { getMyCareer } from '../services/horoscopeCareerService.js';
import { getJobMatch, getMyJobs, setJobTarget } from '../services/horoscopeJobsService.js';
import { createTraitQr, listTraitQrs, readTraitQr, revokeTraitQr } from '../services/traitQrService.js';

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

// Accept new My Stars terms for the saved chart without saving it again (stage 3: traits feed lessons).
router.post(
  '/horoscope/terms',
  horoscopeSaveLimiter,
  ah(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await acceptTerms(req.auth.userId, req.body));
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

// Stage 2: the AI guide to the saved chart (paid once per chart and language, then cached).
router.get(
  '/horoscope/guide',
  ah(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await getMyGuide(req.auth.userId));
  }),
);

router.post(
  '/horoscope/guide',
  horoscopeSaveLimiter,
  ah(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await createMyGuide(req.auth.userId));
  }),
);

// Career guess from the saved chart (10 classical methods, rules only, free; cached).
router.get(
  '/horoscope/career',
  ah(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await getMyCareer(req.auth.userId));
  }),
);

// Job matching (rules only, free): best jobs, one job in detail, and the job the user prepares for.
router.get(
  '/horoscope/jobs',
  ah(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await getMyJobs(req.auth.userId));
  }),
);

router.put(
  '/horoscope/jobs/target',
  ah(async (req, res) => res.json(await setJobTarget(req.auth.userId, req.body))),
);

router.get(
  '/horoscope/jobs/:key',
  ah(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await getJobMatch(req.auth.userId, req.params.key));
  }),
);

// Trait QR: make a sealed QR of the traits for one named LifeLamp user, list / cancel own QRs, read a QR made for me.
router.get(
  '/horoscope/qr',
  ah(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await listTraitQrs(req.auth.userId));
  }),
);

router.post(
  '/horoscope/qr',
  horoscopeSaveLimiter,
  ah(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await createTraitQr(req.auth.userId, req.body));
  }),
);

router.post(
  '/horoscope/qr/read',
  traitQrReadLimiter,
  ah(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await readTraitQr(req.auth.userId, req.body));
  }),
);

router.delete(
  '/horoscope/qr/:id',
  ah(async (req, res) => res.json(await revokeTraitQr(req.auth.userId, req.params.id))),
);

export default router;
