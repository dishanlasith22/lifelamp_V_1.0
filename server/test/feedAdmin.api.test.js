import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { useTestConfig } from './helpers/testConfig.js';

const user = {
  id: '11111111-1111-4111-8111-111111111111',
  role: 'user',
  status: 'active',
  preferred_language: 'en',
  timezone: 'UTC',
};
vi.mock('../src/services/userService.js', async (orig) => ({
  ...(await orig()),
  getUserById: vi.fn(async () => user),
}));
vi.mock('../src/services/matchService.js', () => ({
  reportTarget: vi.fn(async () => ({ status: 'reported', roomFrozen: false })),
}));
vi.mock('../src/services/feedService.js', () => ({
  getTodayFeed: vi.fn(async () => ({ cards: [], preparing: 0, limit: 5, limitReached: false })),
  recordProgress: vi.fn(async () => ({ pointsAwarded: 1 })),
  setFeedback: vi.fn(async () => {}),
  reportArticle: vi.fn(async () => ({ reports: 1, backToReview: false })),
  setRepeat: vi.fn(async (_u, _a, every) => ({ repeat: every, nextOn: every ? '2026-12-23' : null })),
}));
vi.mock('../src/services/admin/feedMediaService.js', () => ({
  listCategoryImages: vi.fn(async () => ({ categories: [] })),
  setCategoryImage: vi.fn(async (_a, id) => ({ id, imageUrl: 'https://x.supabase.co/x.jpg' })),
  removeCategoryImage: vi.fn(),
  getArticlePhotos: vi.fn(),
  refreshArticlePhotos: vi.fn(),
  removeArticlePhoto: vi.fn(),
}));
vi.mock('../src/services/adminArticleService.js', () => ({
  listArticles: vi.fn(async () => ({ articles: [], total: 0 })),
  getArticle: vi.fn(),
  editArticle: vi.fn(),
  reviewArticle: vi.fn(async (_a, id, d) => ({ id, status: d === 'approve' ? 'approved' : 'rejected' })),
  bulkApprove: vi.fn(),
  pregenerate: vi.fn(async () => ({ planned: 0, started: false })),
  isPregenRunning: () => false,
  setArticleActive: vi.fn(async (_a, id, active) => ({ id, status: active ? 'draft' : 'archived' })),
  removeArticle: vi.fn(async (_a, id) => ({ id, status: 'removed' })),
  reviewScope: vi.fn(async (u) => (u.role === 'reviewer' ? [] : null)),
}));

useTestConfig();
const { createApp } = await import('../src/app.js');
const { signAppToken } = await import('../src/services/tokenService.js');
const { recordProgress, reportArticle, setRepeat } = await import('../src/services/feedService.js');
const { setCategoryImage } = await import('../src/services/admin/feedMediaService.js');
const { reviewArticle, pregenerate, setArticleActive, removeArticle } =
  await import('../src/services/adminArticleService.js');
const app = await createApp();
const auth = () => `Bearer ${signAppToken(user)}`;
const A = '33333333-3333-4333-8333-333333333333';

beforeEach(() => {
  vi.clearAllMocks();
  user.role = 'user';
});

describe('feed routes', () => {
  it('requires sign-in', async () => {
    expect((await request(app).get('/api/feed/today')).status).toBe(401);
  });
  it('validates progress input', async () => {
    const bad = await request(app).post(`/api/feed/${A}/progress`).set('Authorization', auth()).send({});
    expect(bad.status).toBe(400);
    const ok = await request(app)
      .post(`/api/feed/${A}/progress`)
      .set('Authorization', auth())
      .send({ quizScore: 2 });
    expect(ok.body).toEqual({ pointsAwarded: 1 });
    expect(recordProgress).toHaveBeenCalledWith(user.id, A, { quizScore: 2 });
  });
  it('routes article reports to the feed and other reports to matching', async () => {
    const ok = await request(app)
      .post('/api/reports')
      .set('Authorization', auth())
      .send({ targetType: 'article', targetId: A, reason: 'wrong_information' });
    expect(ok.status).toBe(201);
    expect(reportArticle).toHaveBeenCalledWith(user.id, A, 'wrong_information', undefined);
    const u = await request(app)
      .post('/api/reports')
      .set('Authorization', auth())
      .send({ targetType: 'user', targetId: A, reason: 'spam' });
    expect(u.status).toBe(201);
    const { reportTarget } = await import('../src/services/matchService.js');
    expect(reportTarget).toHaveBeenCalledWith(
      user.id,
      expect.objectContaining({ targetType: 'user', targetId: A }),
    );
    const bad = await request(app)
      .post('/api/reports')
      .set('Authorization', auth())
      .send({ targetType: 'planet', targetId: A, reason: 'spam' });
    expect(bad.status).toBe(400);
  });
});

describe('W / M repeat route', () => {
  it('accepts week, month or null only', async () => {
    const ok = await request(app).put(`/api/feed/${A}/repeat`).set('Authorization', auth()).send({ every: 'week' });
    expect(ok.body).toEqual({ repeat: 'week', nextOn: '2026-12-23' });
    expect(setRepeat).toHaveBeenCalledWith(user.id, A, 'week');
    const off = await request(app).put(`/api/feed/${A}/repeat`).set('Authorization', auth()).send({ every: null });
    expect(off.status).toBe(200);
    const bad = await request(app).put(`/api/feed/${A}/repeat`).set('Authorization', auth()).send({ every: 'day' });
    expect(bad.status).toBe(400);
  });
});

describe('category pictures (admin only)', () => {
  it('refuses normal users and accepts a large image body for admins', async () => {
    expect((await request(app).get('/api/admin/category-images').set('Authorization', auth())).status).toBe(403);
    user.role = 'admin';
    const big = 'a'.repeat(300_000); // above the default 100 kb body limit
    const r = await request(app)
      .post(`/api/admin/categories/${A}/image`)
      .set('Authorization', auth())
      .send({ imageBase64: big });
    expect(r.status).toBe(200);
    expect(setCategoryImage).toHaveBeenCalled();
  });
});

describe('admin routes are protected server-side', () => {
  it('a normal user gets 403 on the review queue and pre-generation', async () => {
    expect((await request(app).get('/api/admin/articles').set('Authorization', auth())).status).toBe(403);
    expect(
      (await request(app).post(`/api/admin/articles/${A}/approve`).set('Authorization', auth())).status,
    ).toBe(403);
    expect(reviewArticle).not.toHaveBeenCalled();
  });
  it('a moderator can review but not pre-generate; an admin can', async () => {
    user.role = 'moderator';
    const r = await request(app).post(`/api/admin/articles/${A}/approve`).set('Authorization', auth());
    expect(r.body).toEqual({ id: A, status: 'approved' });
    expect(reviewArticle).toHaveBeenCalledWith(user.id, A, 'approve', null);
    expect(
      (await request(app).post('/api/admin/pregenerate').set('Authorization', auth()).send({})).status,
    ).toBe(403);
    user.role = 'admin';
    expect(
      (
        await request(app)
          .post('/api/admin/pregenerate')
          .set('Authorization', auth())
          .send({ categoryKey: 'health' })
      ).status,
    ).toBe(200);
    expect(pregenerate).toHaveBeenCalled();
  });
});

describe('catalog article actions', () => {
  it('only admins can deactivate, activate or remove an article', async () => {
    user.role = 'moderator';
    expect(
      (await request(app).post(`/api/admin/articles/${A}/deactivate`).set('Authorization', auth())).status,
    ).toBe(403);
    expect((await request(app).delete(`/api/admin/articles/${A}`).set('Authorization', auth())).status).toBe(
      403,
    );
    expect(setArticleActive).not.toHaveBeenCalled();
    expect(removeArticle).not.toHaveBeenCalled();

    user.role = 'admin';
    const off = await request(app).post(`/api/admin/articles/${A}/deactivate`).set('Authorization', auth());
    expect(off.body).toMatchObject({ status: 'archived' });
    expect(setArticleActive).toHaveBeenCalledWith(user.id, A, false);
    const on = await request(app).post(`/api/admin/articles/${A}/activate`).set('Authorization', auth());
    expect(on.body).toMatchObject({ status: 'draft' });
    const del = await request(app).delete(`/api/admin/articles/${A}`).set('Authorization', auth());
    expect(del.body).toMatchObject({ status: 'removed' });
    expect(reviewArticle).not.toHaveBeenCalled();
  });
});
