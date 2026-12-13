import i18n, { applyDocumentLanguage } from '../lib/i18n.js';

const flatten = (o, p = '', out = {}) => {
  for (const [k, v] of Object.entries(o)) {
    if (v && typeof v === 'object') flatten(v, p ? `${p}.${k}` : k, out);
    else out[p ? `${p}.${k}` : k] = v;
  }
  return out;
};
const raw = import.meta.glob('../i18n/*.json', { eager: true, import: 'default' });
const files = Object.fromEntries(
  Object.entries(raw).map(([path, json]) => [path.match(/([\w-]+)\.json$/)[1], flatten(json)]),
);
const vars = (s) =>
  [...String(s).matchAll(/\{\{(\w+)\}\}/g)]
    .map((m) => m[1])
    .sort()
    .join();

describe('i18n', () => {
  it('ships all 20 language files', () => {
    expect(Object.keys(files)).toHaveLength(20);
  });

  it('every key in every language exists in en, with the same placeholders', () => {
    for (const [lang, strings] of Object.entries(files)) {
      for (const [k, v] of Object.entries(strings)) {
        expect(files.en, `${lang}:${k}`).toHaveProperty([k]);
        expect(vars(v), `${lang}:${k}`).toBe(vars(files.en[k]));
      }
    }
  });

  it('si and ta are complete', () => {
    const n = Object.keys(files.en).length;
    expect(Object.keys(files.si)).toHaveLength(n);
    expect(Object.keys(files.ta)).toHaveLength(n);
  });

  it('falls back to English for missing keys', async () => {
    await i18n.changeLanguage('de');
    expect(i18n.t('landing.signIn')).toBe('Mit Pi anmelden');
    // A key that exists only in English (independent of how complete the German file is).
    i18n.addResource('en', 'translation', 'testOnly.fallback', 'English only');
    expect(i18n.t('testOnly.fallback')).toBe('English only');
    await i18n.changeLanguage('en');
  });

  it('sets dir=rtl for Arabic and Urdu, ltr otherwise', () => {
    applyDocumentLanguage('ar');
    expect(document.documentElement.dir).toBe('rtl');
    applyDocumentLanguage('ur');
    expect(document.documentElement.dir).toBe('rtl');
    applyDocumentLanguage('si');
    expect(document.documentElement.dir).toBe('ltr');
    expect(document.documentElement.lang).toBe('si');
  });
});

describe('lazy language loading', () => {
  it('loads a non-English language file on demand when the language changes', async () => {
    const { default: i18n } = await import('i18next');
    const { i18nReady } = await import('../lib/i18n.js');
    await i18nReady;
    expect(i18n.hasResourceBundle('si', 'translation')).toBe(false);
    await i18n.changeLanguage('si');
    expect(i18n.t('plan.viewList')).toBe('ලැයිස්තුව');
    await i18n.changeLanguage('en');
    expect(i18n.t('plan.viewList')).toBe('List');
  });
});
