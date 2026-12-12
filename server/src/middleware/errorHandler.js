import { ZodError } from 'zod';
import { AppError } from '../utils/errors.js';
import { logger } from '../logger.js';

export function notFound(_req, _res, next) {
  next(new AppError(404, 'NOT_FOUND', 'Not found'));
}

// Error format: { error: { code, message, ...extra } }
// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, _next) {
  if (err instanceof ZodError) {
    return res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid request',
        issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      },
    });
  }
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: { code: 'BAD_JSON', message: 'Invalid JSON body' } });
  }
  if (err instanceof AppError) {
    if (err.status >= 500) logger.error({ err, cause: err.cause, path: req.path }, err.message);
    return res.status(err.status).json({ error: { code: err.code, message: err.message, ...err.extra } });
  }
  logger.error({ err, path: req.path }, 'Unhandled error');
  res.status(500).json({ error: { code: 'INTERNAL', message: 'Something went wrong' } });
}
