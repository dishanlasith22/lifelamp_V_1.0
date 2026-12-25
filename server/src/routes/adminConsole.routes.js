import { Router } from 'express';
import { z } from 'zod';
import { ah } from '../utils/asyncHandler.js';
import { requireRole } from '../middleware/requireAdmin.js';
import { adminWriteLimiter } from '../middleware/rateLimit.js';
import * as a from '../services/admin/adminService.js';
import {
  createRow,
  listMeta,
  listRows,
  refOptions,
  removeRow,
  rowHistory,
  updateRow,
} from '../services/admin/crudService.js';
import { listSettings, updateSetting } from '../services/admin/settingsAdmin.js';
import * as studio from '../services/admin/contentStudioService.js';
import * as studio2 from '../services/admin/studioV2Service.js';
import * as media from '../services/admin/feedMediaService.js';
import * as photos from '../services/admin/photoStudioService.js';
import { grantReviewer, listReviewers, revokeReviewer } from '../services/admin/reviewerService.js';
import { draftJobWithAi } from '../services/admin/jobProfilesService.js';
import { adminAdsSummary, adminListAds, adminReviewAd } from '../services/adsService.js';

// Super admin console (Section 13). Roles are checked here on the server for every route
// (moderator: review queues & reports; admin: content, users, settings; super_admin: pricing, roles,
// points, kill switch). Every change is written to audit_log.
const router = Router();
const mod = requireRole('moderator');
const admin = requireRole('admin');
const sup = requireRole('super_admin');
const uuid = z.string().uuid();
const actor = (req) => ({ id: req.user.id, role: req.user.role, network: req.user.network });

// Extra cap on admin writes (a leaked staff token cannot mass-edit quickly).
router.use('/admin', (req, res, next) => (req.method === 'GET' ? next() : adminWriteLimiter(req, res, next)));

// User ads (0029): review queue (moderator+), summary of views and points.
router.get(
  '/admin/ads',
  mod,
  ah(async (req, res) => {
    const q = z
      .object({
        status: z
          .enum(['pending', 'live', 'approved', 'paused', 'ended', 'rejected', 'removed', 'stopped', 'all'])
          .default('pending'),
        limit: z.coerce.number().int().min(1).max(100).default(50),
        offset: z.coerce.number().int().min(0).default(0),
      })
      .parse(req.query);
    res.json(await adminListAds(q));
  }),
);
router.get(
  '/admin/ads/summary',
  mod,
  ah(async (_req, res) => res.json(await adminAdsSummary())),
);
router.post(
  '/admin/ads/:id/review',
  mod,
  ah(async (req, res) => res.json(await adminReviewAd(req.user.id, uuid.parse(req.params.id), req.body))),
);

// Dashboard & AI usage
router.get(
  '/admin/overview',
  admin,
  ah(async (_req, res) => res.json(await a.overview())),
);
router.get(
  '/admin/ai-usage/top',
  admin,
  ah(async (req, res) => res.json(await a.aiTop(req.query))),
);
router.get(
  '/admin/ai-usage',
  admin,
  ah(async (req, res) => res.json(await a.userAiUsage(uuid.parse(req.query.userId), req.query))),
);
router.get(
  '/admin/ai/models',
  admin,
  ah(async (_req, res) => res.json(await a.aiModels())),
);

// My Stars job matching: describe a new job with AI (saved as a draft for review).
router.post(
  '/admin/jobs/ai',
  admin,
  ah(async (req, res) => res.status(201).json(await draftJobWithAi(actor(req), req.body))),
);

// Users
router.get(
  '/admin/users',
  admin,
  ah(async (req, res) => res.json(await a.listUsers(req.query))),
);
router.get(
  '/admin/users/:id',
  admin,
  ah(async (req, res) => res.json(await a.userDetail(uuid.parse(req.params.id)))),
);
router.patch(
  '/admin/users/:id/status',
  admin,
  ah(async (req, res) => res.json(await a.setUserStatus(actor(req), uuid.parse(req.params.id), req.body))),
);
router.patch(
  '/admin/users/:id/ai',
  admin,
  ah(async (req, res) => res.json(await a.setUserAi(actor(req), uuid.parse(req.params.id), req.body))),
);
router.post(
  '/admin/users/:id/unsuspend-matching',
  admin,
  ah(async (req, res) => res.json(await a.clearMatchingSuspension(actor(req), uuid.parse(req.params.id)))),
);
router.patch(
  '/admin/users/:id/role',
  sup,
  ah(async (req, res) => res.json(await a.setUserRole(actor(req), uuid.parse(req.params.id), req.body))),
);
router.post(
  '/admin/users/:id/points',
  sup,
  ah(async (req, res) => res.json(await a.adjustPoints(actor(req), uuid.parse(req.params.id), req.body))),
);

// Payments
router.get(
  '/admin/payments',
  admin,
  ah(async (req, res) => res.json(await a.listPayments(req.query))),
);
router.post(
  '/admin/payments/:id/recheck',
  admin,
  ah(async (req, res) => res.json(await a.recheck(actor(req), req.params.id))),
);

// Reports
router.get(
  '/admin/reports',
  mod,
  ah(async (req, res) => res.json(await a.listReports(req.query))),
);
router.get(
  '/admin/reports/:id',
  mod,
  ah(async (req, res) => res.json(await a.reportDetail(uuid.parse(req.params.id)))),
);
router.post(
  '/admin/reports/:id/resolve',
  mod,
  ah(async (req, res) => res.json(await a.resolveReport(actor(req), uuid.parse(req.params.id), req.body))),
);

// Audit log, coverage, age band tools
router.get(
  '/admin/audit',
  admin,
  ah(async (req, res) => res.json(await a.listAudit(req.query))),
);
router.get(
  '/admin/coverage',
  admin,
  ah(async (req, res) => res.json(await a.coverage(req.query.language))),
);
router.post(
  '/admin/age-groups/copy-articles',
  admin,
  ah(async (req, res) => res.json(await a.copyBandArticles(actor(req), req.body))),
);

// Settings (per-key role check inside)
router.get(
  '/admin/settings',
  admin,
  ah(async (req, res) => res.json(await listSettings(req.user.role))),
);
router.put(
  '/admin/settings/:key',
  admin,
  ah(async (req, res) => res.json(await updateSetting(actor(req), req.params.key, req.body?.value))),
);

// Generic editors for lookup tables (per-resource role check inside)
router.get(
  '/admin/resources',
  mod,
  ah(async (req, res) => res.json({ resources: listMeta(req.user.role) })),
);
router.get(
  '/admin/options/:ref',
  mod,
  ah(async (req, res) => res.json({ options: await refOptions(req.user.role, req.params.ref) })),
);
router.get(
  '/admin/r/:name',
  mod,
  ah(async (req, res) => res.json(await listRows(req.user.role, req.params.name, req.query))),
);
router.post(
  '/admin/r/:name',
  mod,
  ah(async (req, res) => res.status(201).json(await createRow(actor(req), req.params.name, req.body))),
);
router.patch(
  '/admin/r/:name/:id',
  mod,
  ah(async (req, res) => res.json(await updateRow(actor(req), req.params.name, req.params.id, req.body))),
);
router.delete(
  '/admin/r/:name/:id',
  mod,
  ah(async (req, res) => res.json(await removeRow(actor(req), req.params.name, req.params.id))),
);
router.get(
  '/admin/r/:name/:id/history',
  mod,
  ah(async (req, res) => res.json(await rowHistory(req.user.role, req.params.name, req.params.id))),
);

// Content studio (admin): bulk generation jobs, bill summary, AI assistant, catalog import.
router.get(
  '/admin/studio/costs',
  admin,
  ah(async (_req, res) => res.json(await studio.costSummary())),
);
router.post(
  '/admin/studio/plan',
  admin,
  ah(async (req, res) => res.json(await studio.previewJob(req.body))),
);
router.get(
  '/admin/studio/jobs',
  admin,
  ah(async (_req, res) => res.json(await studio.listJobs())),
);
router.post(
  '/admin/studio/jobs',
  admin,
  ah(async (req, res) => res.status(201).json(await studio.createJob(actor(req), req.body))),
);
router.post(
  '/admin/studio/batch/preview',
  admin,
  ah(async (req, res) => res.json(await studio.previewBatch(req.body))),
);
router.post(
  '/admin/studio/batch',
  admin,
  ah(async (req, res) => res.status(201).json(await studio.createBatch(actor(req), req.body))),
);
router.get(
  '/admin/studio/jobs/:id',
  admin,
  ah(async (req, res) => res.json(await studio.getJob(req.params.id))),
);
router.post(
  '/admin/studio/jobs/:id/cancel',
  admin,
  ah(async (req, res) => res.json(await studio.cancelJob(actor(req), req.params.id))),
);
router.post(
  '/admin/studio/chat',
  admin,
  ah(async (req, res) => res.json(await studio.studioChat(actor(req), req.body))),
);
router.post(
  '/admin/studio/import',
  admin,
  ah(async (req, res) => res.json(await studio.importCatalog(actor(req), req.body))),
);

// Content studio v2 (admin): one English article per catalog title, translations, jobs, dashboard.
router.get(
  '/admin/studio/v2/options',
  admin,
  ah(async (_req, res) => res.json(await studio2.options())),
);
router.get(
  '/admin/studio/v2/categories/:id/subcategories',
  admin,
  ah(async (req, res) => res.json(await studio2.subcategories(req.params.id, req.query.lang))),
);
router.get(
  '/admin/studio/v2/titles',
  admin,
  ah(async (req, res) => res.json(await studio2.titles(req.query))),
);
router.get(
  '/admin/studio/v2/translatable',
  admin,
  ah(async (req, res) => res.json(await studio2.translatable(req.query))),
);
router.post(
  '/admin/studio/v2/estimate',
  admin,
  ah(async (req, res) => res.json(await studio2.estimateFor(req.body))),
);
router.get(
  '/admin/studio/v2/dashboard',
  admin,
  ah(async (_req, res) => res.json(await studio2.dashboard())),
);
router.get(
  '/admin/studio/v2/jobs',
  admin,
  ah(async (_req, res) => res.json(await studio2.listJobs())),
);
router.post(
  '/admin/studio/v2/jobs',
  admin,
  ah(async (req, res) => res.status(201).json(await studio2.createJob(actor(req), req.body))),
);
router.get(
  '/admin/studio/v2/jobs/:id',
  admin,
  ah(async (req, res) => res.json(await studio2.getJob(req.params.id))),
);
for (const [action, fn] of [
  ['pause', studio2.pauseJob],
  ['resume', studio2.resumeJob],
  ['cancel', studio2.cancelJob],
  ['retry-failed', studio2.retryFailed],
]) {
  router.post(
    `/admin/studio/v2/jobs/:id/${action}`,
    admin,
    ah(async (req, res) => res.json(await fn(actor(req), req.params.id))),
  );
}
router.get(
  '/admin/studio/v2/articles/:id',
  admin,
  ah(async (req, res) => res.json(await studio2.getArticle(req.params.id))),
);
router.post(
  '/admin/studio/v2/import-plan',
  admin,
  ah(async (req, res) => res.json(await studio2.importPlan(actor(req), req.body))),
);
router.post(
  '/admin/catalog/articles',
  admin,
  ah(async (req, res) => res.status(201).json(await studio2.createArticle(actor(req), req.body))),
);
router.post(
  '/admin/studio/v2/subcategories/:id/titles',
  admin,
  ah(async (req, res) => res.status(201).json(await studio2.addTitles(actor(req), req.params.id, req.body))),
);

// Feed cards: category pictures and article photos (Pexels / Unsplash).
router.get(
  '/admin/category-images',
  admin,
  ah(async (_req, res) => res.json(await media.listCategoryImages())),
);
router.post(
  '/admin/categories/:id/image',
  admin,
  ah(async (req, res) => res.json(await media.setCategoryImage(actor(req), req.params.id, req.body))),
);
router.delete(
  '/admin/categories/:id/image',
  admin,
  ah(async (req, res) => res.json(await media.removeCategoryImage(actor(req), req.params.id))),
);
router.get(
  '/admin/articles/:id/photos',
  admin,
  ah(async (req, res) => res.json(await media.getArticlePhotos(req.params.id))),
);
router.post(
  '/admin/articles/:id/photos/refresh',
  admin,
  ah(async (req, res) => res.json(await media.refreshArticlePhotos(actor(req), req.params.id))),
);
router.delete(
  '/admin/articles/:id/photos/:position',
  admin,
  ah(async (req, res) =>
    res.json(await media.removeArticlePhoto(actor(req), req.params.id, req.params.position)),
  ),
);

// Photo studio (admin): AI photos for catalog articles with RunPod, one category at a time.
router.get(
  '/admin/photos/options',
  admin,
  ah(async (_req, res) => res.json(await photos.options())),
);
router.get(
  '/admin/photos/summary',
  admin,
  ah(async (_req, res) => res.json(await photos.summary())),
);
router.get(
  '/admin/photos/articles',
  admin,
  ah(async (req, res) => res.json(await photos.listArticles(req.query))),
);
router.post(
  '/admin/photos/estimate',
  admin,
  ah(async (req, res) => res.json(await photos.estimate(req.body))),
);
router.get(
  '/admin/photos/jobs',
  admin,
  ah(async (_req, res) => res.json(await photos.listJobs())),
);
router.post(
  '/admin/photos/jobs',
  admin,
  ah(async (req, res) => res.status(201).json(await photos.createJob(actor(req), req.body))),
);
router.get(
  '/admin/photos/jobs/:id',
  admin,
  ah(async (req, res) => res.json(await photos.getJob(req.params.id))),
);
for (const [action, fn] of [
  ['pause', photos.pauseJob],
  ['resume', photos.resumeJob],
  ['cancel', photos.cancelJob],
  ['retry-failed', photos.retryFailed],
]) {
  router.post(
    `/admin/photos/jobs/:id/${action}`,
    admin,
    ah(async (req, res) => res.json(await fn(actor(req), req.params.id, req.body))),
  );
}
router.put(
  '/admin/photos/articles/:id/prompt',
  admin,
  ah(async (req, res) => res.json(await photos.setArticlePrompt(actor(req), req.params.id, req.body))),
);
router.post(
  '/admin/photos/articles/:id/generate',
  admin,
  ah(async (req, res) => res.status(201).json(await photos.regenerateArticle(actor(req), req.params.id))),
);
router.delete(
  '/admin/photos/articles/:id',
  admin,
  ah(async (req, res) => res.json(await photos.removeArticleAiPhoto(actor(req), req.params.id))),
);

// Article reviewers (category-scoped review access by Pi username).
router.get(
  '/admin/reviewers',
  admin,
  ah(async (_req, res) => res.json(await listReviewers())),
);
router.put(
  '/admin/reviewers',
  admin,
  ah(async (req, res) => res.json(await grantReviewer(actor(req), req.body))),
);
router.delete(
  '/admin/reviewers/:id',
  admin,
  ah(async (req, res) => res.json(await revokeReviewer(actor(req), req.params.id))),
);

export default router;
