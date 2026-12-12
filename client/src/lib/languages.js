// Static UI metadata for the 20 launch languages (mirrors the `languages` table) so the landing page
// can switch language and font before any API call. The DB list stays the source of truth for profiles.
export const LANGUAGES = [
  { code: 'en', native: 'English', font: 'Noto Sans' },
  { code: 'si', native: 'සිංහල', font: 'Noto Sans Sinhala' },
  { code: 'ta', native: 'தமிழ்', font: 'Noto Sans Tamil' },
  { code: 'hi', native: 'हिन्दी', font: 'Noto Sans Devanagari' },
  { code: 'bn', native: 'বাংলা', font: 'Noto Sans Bengali' },
  { code: 'ur', native: 'اردو', font: 'Noto Nastaliq Urdu', rtl: true },
  { code: 'ar', native: 'العربية', font: 'Noto Sans Arabic', rtl: true },
  { code: 'es', native: 'Español', font: 'Noto Sans' },
  { code: 'pt', native: 'Português', font: 'Noto Sans' },
  { code: 'fr', native: 'Français', font: 'Noto Sans' },
  { code: 'zh', native: '简体中文', font: 'Noto Sans SC' },
  { code: 'ja', native: '日本語', font: 'Noto Sans JP' },
  { code: 'ko', native: '한국어', font: 'Noto Sans KR' },
  { code: 'vi', native: 'Tiếng Việt', font: 'Noto Sans' },
  { code: 'th', native: 'ไทย', font: 'Noto Sans Thai' },
  { code: 'id', native: 'Bahasa Indonesia', font: 'Noto Sans' },
  { code: 'ms', native: 'Bahasa Melayu', font: 'Noto Sans' },
  { code: 'fil', native: 'Filipino', font: 'Noto Sans' },
  { code: 'ru', native: 'Русский', font: 'Noto Sans' },
  { code: 'de', native: 'Deutsch', font: 'Noto Sans' },
];
export const LANGUAGE_CODES = LANGUAGES.map((l) => l.code);
export const getLanguage = (code) => LANGUAGES.find((l) => l.code === code) ?? LANGUAGES[0];

/** Pick the best label from a {lang: text} map, falling back to English, then anything. */
export function pickLabel(labels, lang) {
  if (!labels) return '';
  return labels[lang] ?? labels.en ?? Object.values(labels)[0] ?? '';
}
