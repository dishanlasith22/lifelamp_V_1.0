import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { pinoHttp } from 'pino-http';
import { getConfig } from './config.js';
import { logger } from './logger.js';
import { requireAuth } from './middleware/auth.js';
import { authLimiter, categoriesLimiter, generalLimiter } from './middleware/rateLimit.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';
import authRoutes from './routes/auth.routes.js';
import publicRoutes from './routes/public.routes.js';
import profileRoutes from './routes/profile.routes.js';
import categoriesRoutes from './routes/categories.routes.js';
import rolesRoutes from './routes/roles.routes.js';
import chatRoutes from './routes/chat.routes.js';
import growthKeysRoutes from './routes/growthKeys.routes.js';
import remindersRoutes from './routes/reminders.routes.js';
import feedRoutes from './routes/feed.routes.js';
import adminRoutes from './routes/admin.routes.js';
import paymentsRoutes from './routes/payments.routes.js';
import planRoutes from './routes/plan.routes.js';
import { requireActiveAccount } from './middleware/activeAccount.js';
import adminConsoleRoutes from './routes/adminConsole.routes.js';
import intentsRoutes from './routes/intents.routes.js';
import matchRoutes from './routes/matchRooms.routes.js';
import horoscopeRoutes from './routes/horoscope.routes.js';
import adsRoutes from './routes/ads.routes.js';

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
  // Voice fallback uploads base64 audio (≈1.5 MB max) and new posts may carry one base64 photo
  // (the client shrinks it first); every other route keeps a small body limit.
  const smallJson = express.json({ limit: '100kb' });
  const audioJson = express.json({ limit: '2mb' });
  const photoJson = express.json({ limit: '8mb' });
  // Content studio plan files (article-plans/category-XX.json, up to ~800 titles) and job id lists.
  const studioJson = express.json({ limit: '2mb' });
  app.use((req, res, next) => {
    const parser =
      req.path === '/api/chat/transcribe'
        ? audioJson
        : (['/api/intents', '/api/ads'].includes(req.path) && req.method === 'POST') ||
            (/^\/api\/admin\/categories\/[^/]+\/image$/.test(req.path) && req.method === 'POST')
          ? photoJson
          : req.path === '/api/admin/studio/v2/import-plan' || req.path === '/api/admin/studio/v2/jobs'
            ? studioJson
            : smallJson;
    return parser(req, res, next);
  });
  if (config.NODE_ENV !== 'test')
    app.use(
      pinoHttp({
        logger,
        autoLogging: {
          // Not logged: health checks, and My Stars place search (its URL holds a birth place name).
          ignore: (r) => r.url === '/api/health' || r.url.startsWith('/api/horoscope/places'),
        },
      }),
    );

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
  api.use(requireAuth, requireActiveAccount);
  api.use((req, res, next) =>
    (/^\/(me\/)?categories(\/|$)/i.test(req.path) ? categoriesLimiter : generalLimiter)(req, res, next),
  );
  api.use(profileRoutes);
  api.use(categoriesRoutes);
  api.use(rolesRoutes);
  api.use(chatRoutes);
  api.use(growthKeysRoutes);
  api.use(remindersRoutes);
  api.use(feedRoutes);
  api.use(paymentsRoutes);
  api.use(planRoutes);
  api.use(intentsRoutes);
  api.use(matchRoutes);
  api.use(horoscopeRoutes);
  api.use(adsRoutes);
  api.use(adminRoutes);
  api.use(adminConsoleRoutes);
  if (config.devLoginEnabled) {
    const { default: devWalletRoutes } = await import('./routes/devWallet.routes.js');
    api.use(devWalletRoutes);
    logger.warn('DEV TOP-UP ENABLED (/api/dev/topup) — simulated points, never in production');
  }

  app.use('/api', api);
  app.use(notFound);
  app.use(errorHandler);
  return app;
}
