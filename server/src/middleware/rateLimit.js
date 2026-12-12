import { rateLimit, ipKeyGenerator } from 'express-rate-limit';

// Keyed by user id when signed in, otherwise by IP (Section 10.4).
const keyGenerator = (req) => req.auth?.userId ?? ipKeyGenerator(req.ip ?? '');

const make = (limit) =>
  rateLimit({
    windowMs: 60_000,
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
export const publicLimiter = make(60); // separate counter for unauthenticated routes (keyed by IP)
export const authLimiter = make(10);
export const chatLimiter = make(10);
export const paymentsLimiter = make(20);
