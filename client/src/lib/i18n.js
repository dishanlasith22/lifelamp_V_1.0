import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { LANGUAGE_CODES, getLanguage } from './languages.js';

const files = import.meta.glob('../i18n/*.json', { eager: true, import: 'default' });
const resources = Object.fromEntries(
  Object.entries(files).map(([path, json]) => [path.match(/([\w-]+)\.json$/)[1], { translation: json }]),
);

const LANG_KEY = 'll_lang';

export function detectLanguage() {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved && LANGUAGE_CODES.includes(saved)) return saved;
  } catch {
    /* ignore */
  }
  for (const l of navigator.languages ?? [navigator.language]) {
    const base = String(l).toLowerCase().split('-')[0];
    if (LANGUAGE_CODES.includes(base)) return base;
    if (base === 'tl') return 'fil';
  }
  return 'en';
}

const loadedFonts = new Set(['Noto Sans']);
/** Load the Noto font for the active script only (Section 2C). */
function loadFont(family) {
  if (loadedFonts.has(family) || typeof document === 'undefined') return;
  loadedFonts.add(family);
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family)}:wght@400;500;600;700&display=swap`;
  document.head.appendChild(link);
}

/** Apply lang, dir (RTL for ar/ur) and font to <html>. */
export function applyDocumentLanguage(code) {
  const meta = getLanguage(code);
  const html = document.documentElement;
  html.lang = code;
  html.dir = meta.rtl ? 'rtl' : 'ltr';
  html.style.setProperty('--app-font', `'${meta.font}'`);
  loadFont(meta.font);
}

i18n.use(initReactI18next).init({
  resources,
  lng: detectLanguage(),
  fallbackLng: 'en', // missing keys fall back to English
  supportedLngs: LANGUAGE_CODES,
  interpolation: { escapeValue: false }, // React escapes
  returnNull: false,
});

applyDocumentLanguage(i18n.language);
i18n.on('languageChanged', (lng) => {
  applyDocumentLanguage(lng);
  try {
    localStorage.setItem(LANG_KEY, lng);
  } catch {
    /* ignore */
  }
});

export default i18n;
