import express, { Router } from 'express';
import { z } from 'zod';
import { ah } from '../utils/asyncHandler.js';
import { adUploadLimiter } from '../middleware/rateLimit.js';
import { MAX_VIDEO_BYTES } from '../services/adVideoService.js';
import {
  createAd,
  getAdOptions,
  listMyAds,
  recordAdView,
  reportAd,
  stopMyAd,
  updateMyAd,
  uploadAdVideo,
} from '../services/adsService.js';

// User ads in the article feed (migration 0029).
const router = Router();
const id = z.uuid();

router.get(
  '/ads/options',
  ah(async (req, res) => res.json(await getAdOptions(req.auth.userId))),
);
router.get(
  '/ads/mine',
  ah(async (req, res) => res.json(await listMyAds(req.auth.userId))),
);
// Image ads carry one base64 picture (the client shrinks it; the server re-encodes it, dropping EXIF / GPS).
router.post(
  '/ads',
  adUploadLimiter,
  ah(async (req, res) => res.status(201).json(await createAd(req.auth.userId, req.body))),
);
// The video of a video ad as the raw request body (Content-Type video/mp4, video/quicktime or video/webm).
router.put(
  '/ads/:id/video',
  adUploadLimiter,
  express.raw({ type: ['video/*'], limit: MAX_VIDEO_BYTES + 1024 }),
  ah(async (req, res) =>
    res.json(
      await uploadAdVideo(
        req.auth.userId,
        id.parse(req.params.id),
        Buffer.isBuffer(req.body) ? req.body : null,
        req.headers['content-type'],
      ),
    ),
  ),
);
router.patch(
  '/ads/:id',
  ah(async (req, res) => res.json(await updateMyAd(req.auth.userId, id.parse(req.params.id), req.body))),
);
router.delete(
  '/ads/:id',
  ah(async (req, res) => res.json(await stopMyAd(req.auth.userId, id.parse(req.params.id)))),
);
router.post(
  '/ads/:id/view',
  ah(async (req, res) => res.json(await recordAdView(req.auth.userId, id.parse(req.params.id)))),
);
router.post(
  '/ads/:id/report',
  ah(async (req, res) => {
    const { reason } = z
      .object({ reason: z.enum(['prohibited_item', 'scam', 'sexual_content', 'violence', 'spam', 'other']) })
      .strict()
      .parse(req.body);
    res.json(await reportAd(req.auth.userId, id.parse(req.params.id), reason));
  }),
);

export default router;
