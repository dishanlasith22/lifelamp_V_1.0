import { rateLimit, ipKeyGenerator } from 'express-rate-limit';

// Keyed by user id when signed in, otherwise by IP (Section 10.4).
const keyGenerator = (req) => req.auth?.userId ?? ipKeyGenerator(req.ip ?? '');

const make = (limit, windowMs = 60_000) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator,
    handler: (_req, res) =>
      res
        .status(429)
        .json({ error: { code: 'RATE_LIMITED', message: 'Too many requests, slow down a little.' } }),
  });

export const generalLimiter = make(60);
// Picking categories: one request per tap and there are 60+ categories, so it has its own, larger counter.
export const categoriesLimiter = make(240);
export const publicLimiter = make(60); // separate counter for unauthenticated routes (keyed by IP)
export const authLimiter = make(10);
export const chatLimiter = make(10);
export const paymentsLimiter = make(20);
export const exportLimiter = make(5, 60 * 60_000); // data export: heavy, a few per hour is plenty
export const adminWriteLimiter = make(120);
export const horoscopeSaveLimiter = make(10); // My Stars: saves are limited per account anyway
export const placeSearchLimiter = make(60); // birth place search, typed letter by letter
export const traitQrReadLimiter = make(20); // trait QR reads (camera scans can repeat; a person reads a few)
export const adUploadLimiter = make(10); // new ads and video uploads
