import { PI_NETWORK } from '../pi/network.js';
import { api } from './client.js';

export const endpoints = {
  // auth
  authPi: (accessToken) => api('/auth/pi', { method: 'POST', body: { accessToken, network: PI_NETWORK } }),
  // Dev-only mock login; removed from production builds (import.meta.env.DEV is false there).
  authDev: import.meta.env.DEV
    ? (username) => api('/auth/dev', { method: 'POST', body: { username } })
    : undefined,
  // profile
  me: () => api('/me'),
  exportMyData: () => api('/me/export'),
  deleteAccount: (confirm) => api('/me', { method: 'DELETE', body: { confirm } }),
  onboardingOptions: () => api('/onboarding/options'),
  saveProfile: (profile) => api('/me/profile', { method: 'PUT', body: profile }),
  setLanguage: (language) => api('/me/language', { method: 'PATCH', body: { language } }),
  declineAdult: () => api('/me/decline-adult', { method: 'POST' }),
  // categories
  catalog: () => api('/categories'),
  myCategories: () => api('/me/categories'),
  categoryTopics: (categoryId) => api(`/categories/${categoryId}/topics`),
  setCategoryTopics: (categoryId, excluded) =>
    api(`/me/categories/${categoryId}/topics`, { method: 'PUT', body: { excluded } }),
  // Every category is free (0032): no paid flag.
  addCategory: (categoryId) => api('/me/categories', { method: 'POST', body: { categoryId } }),
  removeCategory: (categoryId) => api(`/me/categories/${categoryId}`, { method: 'DELETE' }),
  // public
  publicFeed: (lang) => api(`/public/feed?lang=${encodeURIComponent(lang)}`),
  languages: () => api('/languages'),
  countries: () => api('/countries'),
  regions: (country) => api(`/countries/${country}/regions`),
  // chat (M2)
  chatMessages: () => api('/chat/messages'),
  sendChat: (body) => api('/chat/message', { method: 'POST', body }),
  clearChat: () => api('/chat/messages', { method: 'DELETE' }),
  transcribe: (audio, mimeType) => api('/chat/transcribe', { method: 'POST', body: { audio, mimeType } }),
  // growth keys / privacy
  growthKeys: () => api('/growth-keys'),
  muteKey: (key, muted) => api(`/growth-keys/${key}`, { method: 'PATCH', body: { muted } }),
  deleteKey: (key) => api(`/growth-keys/${key}`, { method: 'DELETE' }),
  lifeTraits: () => api('/life-traits'),
  muteLifeTrait: (trait, muted) => api(`/life-traits/${trait}`, { method: 'PATCH', body: { muted } }),
  deleteLifeTrait: (trait) => api(`/life-traits/${trait}`, { method: 'DELETE' }),
  setAutoTagging: (enabled) => api('/me/auto-tagging', { method: 'PATCH', body: { enabled } }),
  // reminders & notifications
  reminders: () => api('/reminders'),
  createReminder: (body) => api('/reminders', { method: 'POST', body }),
  updateReminder: (id, body) => api(`/reminders/${id}`, { method: 'PATCH', body }),
  deleteReminder: (id) => api(`/reminders/${id}`, { method: 'DELETE' }),
  notifications: () => api('/notifications'),
  markNotificationsRead: (ids) => api('/notifications/read', { method: 'POST', body: ids ? { ids } : {} }),
  // feed (M3)
  // One page of the scrolling feed (0030): offset = articles already loaded today.
  feedToday: (offset) => api(`/feed/today?offset=${Number.isInteger(offset) ? offset : 0}`),
  feedUnlock: () => api('/feed/unlock'),
  feedProgress: (id, body) => api(`/feed/${id}/progress`, { method: 'POST', body }),
  feedFeedback: (id, feedback) => api(`/feed/${id}/feedback`, { method: 'POST', body: { feedback } }),
  feedRepeat: (id, every) => api(`/feed/${id}/repeat`, { method: 'PUT', body: { every } }),
  report: (body) => api('/reports', { method: 'POST', body }),
  // user ads in the feed (0029)
  adOptions: () => api('/ads/options'),
  myAds: () => api('/ads/mine'),
  createAd: (body) => api('/ads', { method: 'POST', body }),
  uploadAdVideo: (id, file) =>
    api(`/ads/${id}/video`, { method: 'PUT', raw: { blob: file, type: file.type || 'video/mp4' } }),
  updateAd: (id, body) => api(`/ads/${id}`, { method: 'PATCH', body }),
  stopAd: (id) => api(`/ads/${id}`, { method: 'DELETE' }),
  adView: (id) => api(`/ads/${id}/view`, { method: 'POST' }),
  reportAd: (id, reason) => api(`/ads/${id}/report`, { method: 'POST', body: { reason } }),
  // admin
  adminOptions: () => api('/admin/options'),
  adminArticles: (params) => api(`/admin/articles?${new URLSearchParams(params)}`),
  adminArticle: (id) => api(`/admin/articles/${id}`),
  adminEditArticle: (id, body) => api(`/admin/articles/${id}`, { method: 'PATCH', body }),
  adminReview: (id, decision) => api(`/admin/articles/${id}/${decision}`, { method: 'POST' }),
  adminBulkApprove: (ids) => api('/admin/articles/bulk-approve', { method: 'POST', body: { ids } }),
  // life plan & weekly reflection (M5)
  plan: () => api('/plan'),
  planNodeStatus: (id, status) => api(`/plan/nodes/${id}/status`, { method: 'POST', body: { status } }),
  planPersonalize: (id) => api(`/plan/nodes/${id}/personalize`, { method: 'POST' }),
  reflectionCurrent: () => api('/reflection/current'),
  submitReflection: (answers) => api('/reflection', { method: 'POST', body: { answers } }),
  // My Stars: birth chart. Birth details go to the server once and are never stored.
  stars: () => api('/horoscope/me'),
  saveStars: (body) => api('/horoscope/me', { method: 'PUT', body }),
  deleteStars: () => api('/horoscope/me', { method: 'DELETE' }),
  acceptStarsTerms: (termsVersion) =>
    api('/horoscope/terms', { method: 'POST', body: { acceptTerms: true, termsVersion } }),
  starsGuide: () => api('/horoscope/guide'),
  createStarsGuide: () => api('/horoscope/guide', { method: 'POST' }),
  starsCareer: () => api('/horoscope/career'),
  starsJobs: () => api('/horoscope/jobs'),
  starsJob: (key) => api(`/horoscope/jobs/${encodeURIComponent(key)}`),
  setStarsJobTarget: (jobKey) => api('/horoscope/jobs/target', { method: 'PUT', body: { jobKey } }),
  // Trait QR: the birth date goes only into the sealed QR (never stored by LifeLamp).
  traitQrs: () => api('/horoscope/qr'),
  createTraitQr: (body) => api('/horoscope/qr', { method: 'POST', body }),
  revokeTraitQr: (id) => api(`/horoscope/qr/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  readTraitQr: (code) => api('/horoscope/qr/read', { method: 'POST', body: { code } }),
  starsPlaces: (q, country) =>
    api(
      `/horoscope/places?q=${encodeURIComponent(q)}${country ? `&country=${encodeURIComponent(country)}` : ''}`,
    ),
  // payments & wallet (M4). Only ids go to the server; amounts and points come from the server price list.
  packages: () => api('/payments/packages'),
  payments: () => api('/payments'),
  approvePayment: (paymentId) => api('/payments/approve', { method: 'POST', body: { paymentId } }),
  completePayment: (paymentId, txid) =>
    api('/payments/complete', { method: 'POST', body: { paymentId, txid } }),
  cancelPayment: (paymentId) => api('/payments/cancel', { method: 'POST', body: { paymentId } }),
  incompletePayment: (payment) => api('/payments/incomplete', { method: 'POST', body: { payment } }),
  wallet: () => api('/wallet'),
  walletLedger: (before) => api(`/wallet/ledger${before ? `?before=${before}` : ''}`),
  // goods & help matching (M6)
  createIntent: (body) => api('/intents', { method: 'POST', body }),
  myIntents: () => api('/intents/mine'),
  withdrawIntent: (id) => api(`/intents/${id}`, { method: 'DELETE' }),
  intentMatches: (id) => api(`/intents/${id}/matches`),
  whereToFind: (body) => api('/intents/where-to-find', { method: 'POST', body }),
  matchRequests: () => api('/match-requests'),
  createMatchRequest: (body) => api('/match-requests', { method: 'POST', body }),
  acceptMatchRequest: (id) => api(`/match-requests/${id}/accept`, { method: 'POST' }),
  declineMatchRequest: (id) => api(`/match-requests/${id}/decline`, { method: 'POST' }),
  cancelMatchRequest: (id) => api(`/match-requests/${id}/cancel`, { method: 'POST' }),
  matchRooms: () => api('/match-rooms'),
  matchRoom: (id) => api(`/match-rooms/${id}`),
  roomMessages: (id, after = 0) => api(`/match-rooms/${id}/messages?after=${after}`),
  sendRoomMessage: (id, content) => api(`/match-rooms/${id}/messages`, { method: 'POST', body: { content } }),
  finishRoom: (id, action) => api(`/match-rooms/${id}/${action}`, { method: 'POST' }),
  roomFeedback: (id, body) => api(`/match-rooms/${id}/feedback`, { method: 'POST', body }),
  blockUser: (id) => api(`/users/${id}/block`, { method: 'POST' }),
  adminIntents: (status) => api(`/admin/intents?status=${status}`),
  adminReviewIntent: (id, decision) => api(`/admin/intents/${id}/${decision}`, { method: 'POST' }),
  // Dev-only simulated top-up (server route exists only in development + sandbox).
  devTopup: import.meta.env.DEV
    ? (packageId) => api('/dev/topup', { method: 'POST', body: { packageId } })
    : undefined,
};
