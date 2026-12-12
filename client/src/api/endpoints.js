import { api } from './client.js';

export const endpoints = {
  // auth
  authPi: (accessToken) => api('/auth/pi', { method: 'POST', body: { accessToken } }),
  // Dev-only mock login; removed from production builds (import.meta.env.DEV is false there).
  authDev: import.meta.env.DEV ? (username) => api('/auth/dev', { method: 'POST', body: { username } }) : undefined,
  // profile
  me: () => api('/me'),
  onboardingOptions: () => api('/onboarding/options'),
  saveProfile: (profile) => api('/me/profile', { method: 'PUT', body: profile }),
  setLanguage: (language) => api('/me/language', { method: 'PATCH', body: { language } }),
  declineAdult: () => api('/me/decline-adult', { method: 'POST' }),
  // categories
  catalog: () => api('/categories'),
  myCategories: () => api('/me/categories'),
  addCategory: (categoryId) => api('/me/categories', { method: 'POST', body: { categoryId } }),
  removeCategory: (categoryId) => api(`/me/categories/${categoryId}`, { method: 'DELETE' }),
  // public
  publicFeed: (lang) => api(`/public/feed?lang=${encodeURIComponent(lang)}`),
  languages: () => api('/languages'),
  countries: () => api('/countries'),
  regions: (country) => api(`/countries/${country}/regions`),
  // payments (incomplete-payment handler is wired fully in M4)
  incompletePayment: (payment) => api('/payments/incomplete', { method: 'POST', body: { payment } }),
};
