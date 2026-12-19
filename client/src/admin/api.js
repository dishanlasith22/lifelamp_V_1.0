import { api } from '../api/client.js';

const qs = (params = {}) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params))
    if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};
const enc = encodeURIComponent;

export const adminApi = {
  overview: () => api('/admin/overview'),
  aiTop: (p) => api(`/admin/ai-usage/top${qs(p)}`),
  aiUsage: (userId, p) => api(`/admin/ai-usage${qs({ userId, ...p })}`),
  aiModels: () => api('/admin/ai/models'),
  users: (p) => api(`/admin/users${qs(p)}`),
  user: (id) => api(`/admin/users/${id}`),
  setStatus: (id, body) => api(`/admin/users/${id}/status`, { method: 'PATCH', body }),
  setAi: (id, body) => api(`/admin/users/${id}/ai`, { method: 'PATCH', body }),
  unsuspendMatching: (id) => api(`/admin/users/${id}/unsuspend-matching`, { method: 'POST' }),
  setRole: (id, role) => api(`/admin/users/${id}/role`, { method: 'PATCH', body: { role } }),
  adjustPoints: (id, body) => api(`/admin/users/${id}/points`, { method: 'POST', body }),
  payments: (p) => api(`/admin/payments${qs(p)}`),
  recheck: (id) => api(`/admin/payments/${enc(id)}/recheck`, { method: 'POST' }),
  reports: (p) => api(`/admin/reports${qs(p)}`),
  report: (id) => api(`/admin/reports/${id}`),
  resolveReport: (id, body) => api(`/admin/reports/${id}/resolve`, { method: 'POST', body }),
  audit: (p) => api(`/admin/audit${qs(p)}`),
  ads: (p) => api(`/admin/ads${qs(p)}`),
  adsSummary: () => api('/admin/ads/summary'),
  reviewAd: (id, body) => api(`/admin/ads/${id}/review`, { method: 'POST', body }),
  coverage: (language) => api(`/admin/coverage${qs({ language })}`),
  copyBand: (body) => api('/admin/age-groups/copy-articles', { method: 'POST', body }),
  settings: () => api('/admin/settings'),
  saveSetting: (key, value) => api(`/admin/settings/${enc(key)}`, { method: 'PUT', body: { value } }),
  resources: () => api('/admin/resources'),
  options: (ref) => api(`/admin/options/${enc(ref)}`),
  rows: (name, p) => api(`/admin/r/${enc(name)}${qs(p)}`),
  createRow: (name, body) => api(`/admin/r/${enc(name)}`, { method: 'POST', body }),
  updateRow: (name, id, body) => api(`/admin/r/${enc(name)}/${enc(id)}`, { method: 'PATCH', body }),
  removeRow: (name, id) => api(`/admin/r/${enc(name)}/${enc(id)}`, { method: 'DELETE' }),
  history: (name, id) => api(`/admin/r/${enc(name)}/${enc(id)}/history`),
  draftJobAi: (name) => api('/admin/jobs/ai', { method: 'POST', body: { name } }),
  // content studio
  studioCosts: () => api('/admin/studio/costs'),
  studioPlan: (body) => api('/admin/studio/plan', { method: 'POST', body }),
  studioJobs: () => api('/admin/studio/jobs'),
  studioStart: (body) => api('/admin/studio/jobs', { method: 'POST', body }),
  studioBatchPreview: (spec) => api('/admin/studio/batch/preview', { method: 'POST', body: { spec } }),
  studioBatchStart: (spec) => api('/admin/studio/batch', { method: 'POST', body: { spec } }),
  studioCancel: (id) => api(`/admin/studio/jobs/${id}/cancel`, { method: 'POST' }),
  studioChat: (messages) => api('/admin/studio/chat', { method: 'POST', body: { messages } }),
  studioImport: (categories) => api('/admin/studio/import', { method: 'POST', body: { categories } }),
  studioOptions: () => api('/admin/options'),
  // content studio v2 (one article per catalog title)
  s2Options: () => api('/admin/studio/v2/options'),
  s2Subs: (categoryId, lang) =>
    api(`/admin/studio/v2/categories/${enc(categoryId)}/subcategories${qs({ lang })}`),
  s2Titles: (p) => api(`/admin/studio/v2/titles${qs(p)}`),
  s2Translatable: (p) => api(`/admin/studio/v2/translatable${qs(p)}`),
  s2Estimate: (body) => api('/admin/studio/v2/estimate', { method: 'POST', body }),
  s2Dashboard: () => api('/admin/studio/v2/dashboard'),
  s2Jobs: () => api('/admin/studio/v2/jobs'),
  s2Job: (id) => api(`/admin/studio/v2/jobs/${enc(id)}`),
  s2CreateJob: (body) => api('/admin/studio/v2/jobs', { method: 'POST', body }),
  s2JobAction: (id, action) => api(`/admin/studio/v2/jobs/${enc(id)}/${action}`, { method: 'POST' }),
  s2Article: (id) => api(`/admin/studio/v2/articles/${enc(id)}`),
  s2ImportPlan: (plan) => api('/admin/studio/v2/import-plan', { method: 'POST', body: { plan } }),
  s2AddTitles: (subId, body) =>
    api(`/admin/studio/v2/subcategories/${encodeURIComponent(subId)}/titles`, { method: 'POST', body }),
  // Catalog → Articles tab
  deactivateArticle: (id) => api(`/admin/articles/${id}/deactivate`, { method: 'POST' }),
  activateArticle: (id) => api(`/admin/articles/${id}/activate`, { method: 'POST' }),
  removeArticle: (id) => api(`/admin/articles/${id}`, { method: 'DELETE' }),
  categoryImages: () => api('/admin/category-images'),
  setCategoryImage: (id, imageBase64) =>
    api(`/admin/categories/${id}/image`, { method: 'POST', body: { imageBase64 } }),
  removeCategoryImage: (id) => api(`/admin/categories/${id}/image`, { method: 'DELETE' }),
  articlePhotos: (id) => api(`/admin/articles/${id}/photos`),
  refreshArticlePhotos: (id) => api(`/admin/articles/${id}/photos/refresh`, { method: 'POST' }),
  removeArticlePhoto: (id, position) => api(`/admin/articles/${id}/photos/${position}`, { method: 'DELETE' }),
  createCatalogArticle: (body) => api('/admin/catalog/articles', { method: 'POST', body }),
  // Photo studio (AI photos with RunPod)
  photoOptions: () => api('/admin/photos/options'),
  photoSummary: () => api('/admin/photos/summary'),
  photoArticles: (p) => api(`/admin/photos/articles${qs(p)}`),
  photoEstimate: (body) => api('/admin/photos/estimate', { method: 'POST', body }),
  photoJobs: () => api('/admin/photos/jobs'),
  photoJob: (id) => api(`/admin/photos/jobs/${enc(id)}`),
  photoCreateJob: (body) => api('/admin/photos/jobs', { method: 'POST', body }),
  photoJobAction: (id, action, body) =>
    api(`/admin/photos/jobs/${enc(id)}/${action}`, { method: 'POST', body: body ?? {} }),
  photoSetPrompt: (id, imagePrompt) =>
    api(`/admin/photos/articles/${enc(id)}/prompt`, { method: 'PUT', body: { imagePrompt } }),
  photoRegenerate: (id) => api(`/admin/photos/articles/${enc(id)}/generate`, { method: 'POST' }),
  photoRemove: (id) => api(`/admin/photos/articles/${enc(id)}`, { method: 'DELETE' }),
  // article reviewers
  reviewers: () => api('/admin/reviewers'),
  grantReviewer: (body) => api('/admin/reviewers', { method: 'PUT', body }),
  revokeReviewer: (id) => api(`/admin/reviewers/${id}`, { method: 'DELETE' }),
};
