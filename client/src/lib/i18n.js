import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { LANGUAGE_CODES, getLanguage } from './languages.js';

import en from '../i18n/en.json';

// English (source + fallback) ships in the main bundle; every other language is its own small chunk,
// loaded only when the user picks it (keeps the first load small in the Pi Browser).
const loaders = Object.fromEntries(
  Object.entries(import.meta.glob(['../i18n/*.json', '!../i18n/en.json'], { import: 'default' })).map(
    ([path, load]) => [path.match(/([\w-]+)\.json$/)[1], load],
  ),
);
const lazyBackend = {
  type: 'backend',
  init() {},
  read(language, namespace, callback) {
    // Only the app's own strings live in these files (the admin console has its own English namespace).
    if (namespace !== 'translation') return callback(null, {});
    const load = loaders[language];
    if (!load) return callback(null, {});
    load().then(
      (json) => callback(null, json),
      (err) => callback(err, null),
    );
  },
};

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

const loadedFonts = new Set();
/** Load the Noto font for the active script only (Section 2C). */
function loadFont(family) {
  if (loadedFonts.has(family) || typeof document === 'undefined') return;
  loadedFonts.add(family);
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family)}:wght@400;500;600;700&display=swap`;
  document.head.appendChild(link);
}

// Sinhala and Tamil articles can appear whatever the UI language is (index.css font list); the files
// are split by unicode-range, so nothing is downloaded unless those letters are on the page.
loadFont('Noto Sans Sinhala');
loadFont('Noto Sans Tamil');

/** Apply lang, dir (RTL for ar/ur) and font to <html>. */
export function applyDocumentLanguage(code) {
  const meta = getLanguage(code);
  const html = document.documentElement;
  html.lang = code;
  html.dir = meta.rtl ? 'rtl' : 'ltr';
  if (meta.font) {
    // Latin letters (names, theory titles) use the device font; the script's letters fall through to Noto.
    html.style.setProperty(
      '--app-font-family',
      meta.fontFirst
        ? `'${meta.font}', var(--system-font)`
        : `var(--system-font-list), '${meta.font}', sans-serif`,
    );
    loadFont(meta.font);
  } else {
    html.style.removeProperty('--app-font-family'); // the device's own UI font
  }
}

/** Resolves once the starting language is loaded (main.jsx waits for it to avoid an English flash). */
export const i18nReady = i18n
  .use(lazyBackend)
  .use(initReactI18next)
  .init({
    resources: { en: { translation: en } },
    partialBundledLanguages: true, // en is bundled, the rest come from lazyBackend
    react: { useSuspense: false },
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
