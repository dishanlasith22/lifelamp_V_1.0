// `font`: a Noto font only for scripts the device's UI font may lack; Latin/Cyrillic use the system font.
// Static UI metadata for the 20 launch languages (mirrors the `languages` table) so the landing page
// can switch language and font before any API call. The DB list stays the source of truth for profiles.
export const LANGUAGES = [
  { code: 'en', native: 'English' },
  { code: 'si', native: 'සිංහල', font: 'Noto Sans Sinhala' },
  { code: 'ta', native: 'தமிழ்', font: 'Noto Sans Tamil' },
  { code: 'hi', native: 'हिन्दी', font: 'Noto Sans Devanagari' },
  { code: 'bn', native: 'বাংলা', font: 'Noto Sans Bengali' },
  { code: 'ur', native: 'اردو', font: 'Noto Nastaliq Urdu', fontFirst: true, rtl: true }, // Nastaliq style even where the system font has Arabic letters
  { code: 'ar', native: 'العربية', font: 'Noto Sans Arabic', rtl: true },
  { code: 'es', native: 'Español' },
  { code: 'pt', native: 'Português' },
  { code: 'fr', native: 'Français' },
  { code: 'zh', native: '简体中文', font: 'Noto Sans SC' },
  { code: 'ja', native: '日本語', font: 'Noto Sans JP' },
  { code: 'ko', native: '한국어', font: 'Noto Sans KR' },
  { code: 'vi', native: 'Tiếng Việt' },
  { code: 'th', native: 'ไทย', font: 'Noto Sans Thai' },
  { code: 'id', native: 'Bahasa Indonesia' },
  { code: 'ms', native: 'Bahasa Melayu' },
  { code: 'fil', native: 'Filipino' },
  { code: 'ru', native: 'Русский' },
  { code: 'de', native: 'Deutsch' },
];
export const LANGUAGE_CODES = LANGUAGES.map((l) => l.code);
export const getLanguage = (code) => LANGUAGES.find((l) => l.code === code) ?? LANGUAGES[0];

/** Pick the best label from a {lang: text} map, falling back to English, then anything. */
export function pickLabel(labels, lang) {
  if (!labels) return '';
  return labels[lang] ?? labels.en ?? Object.values(labels)[0] ?? '';
}
