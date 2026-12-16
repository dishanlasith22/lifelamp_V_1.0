import { Languages } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { LANGUAGES } from '../lib/languages.js';

export function LanguageSwitcher({ onChange, className = '' }) {
  const { t, i18n } = useTranslation();
  return (
    <label className={`relative inline-flex items-center ${className}`}>
      <span className="sr-only">{t('language.label')}</span>
      <Languages className="pointer-events-none absolute start-2.5 size-4 text-muted" aria-hidden />
      <select
        value={i18n.language}
        onChange={(e) =>
          // With onChange the caller switches the language (and saves it); otherwise switch here.
          onChange ? onChange(e.target.value) : i18n.changeLanguage(e.target.value)
        }
        className="h-10 appearance-none rounded-xl border border-line bg-card ps-8 pe-3 text-sm text-ink"
      >
        {LANGUAGES.map((l) => (
          <option key={l.code} value={l.code}>
            {l.native}
          </option>
        ))}
      </select>
    </label>
  );
}
