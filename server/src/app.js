import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { pinoHttp } from 'pino-http';
import { getConfig } from './config.js';
import { logger } from './logger.js';
import { requireAuth } from './middleware/auth.js';
import { authLimiter, generalLimiter } from './middleware/rateLimit.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';
import authRoutes from './routes/auth.routes.js';
import publicRoutes from './routes/public.routes.js';
import profileRoutes from './routes/profile.routes.js';
import categoriesRoutes from './routes/categories.routes.js';
import rolesRoutes from './routes/roles.routes.js';

export async function createApp() {
  const config = getConfig();
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(helmet());
  app.use(
    cors({
      origin: config.corsOrigins,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
      allowedHeaders: ['Content-Type', 'Authorization'],
    }),
  );
  app.use(express.json({ limit: '100kb' }));
  if (config.NODE_ENV !== 'test') app.use(pinoHttp({ logger, autoLogging: { ignore: (r) => r.url === '/api/health' } }));

  const api = express.Router();

  // --- No auth ---
  api.get('/health', (_req, res) => res.json({ ok: true, env: config.NODE_ENV }));
  api.use('/auth', authLimiter, authRoutes);
  if (config.devLoginEnabled) {
    // Imported dynamically so the dev route does not exist at all outside dev + sandbox.
    const { default: devAuthRoutes } = await import('./routes/devAuth.routes.js');
    api.use('/auth', authLimiter, devAuthRoutes);
    logger.warn('DEV LOGIN ENABLED (/api/auth/dev) — never enable in production');
  }
  api.use(publicRoutes); // per-route IP limiter inside

  // --- Auth required ---
  api.use(requireAuth, generalLimiter);
  api.use(profileRoutes);
  api.use(categoriesRoutes);
  api.use(rolesRoutes);

  app.use('/api', api);
  app.use(notFound);
  app.use(errorHandler);
  return app;
}
