import { Languages } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { LANGUAGES } from '../lib/languages.js';

/**
 * The full language selector. `className` goes on a wrapper, not on the label: the label's own `inline-flex`
 * used to beat a caller's `hidden` (same specificity, later in the CSS), so `hidden sm:inline-flex` still
 * showed the selector on phones and pushed the top bar wider than the screen.
 */
export function LanguageSwitcher({ onChange, className = '' }) {
  const { t, i18n } = useTranslation();
  return (
    <div className={className}>
      <label className="relative inline-flex w-full items-center">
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
    </div>
  );
}

/**
 * Phones: the same language list behind a 44 × 44 icon button. A transparent native <select> covers the icon,
 * so a tap opens the phone's own language picker (same options, same onChange) and screen readers still get a
 * labelled list. `buttonClassName` styles the round button (e.g. the navy header's icon button).
 */
export function CompactLanguageButton({ onChange, className = '', buttonClassName = '' }) {
  const { t, i18n } = useTranslation();
  const current = LANGUAGES.find((l) => l.code === i18n.language);
  return (
    <label
      className={`relative inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand-600 ${buttonClassName} ${className}`}
      title={`${t('language.label')}: ${current?.native ?? i18n.language}`}
    >
      <Languages className="pointer-events-none size-5" aria-hidden />
      <select
        value={i18n.language}
        onChange={(e) => (onChange ? onChange(e.target.value) : i18n.changeLanguage(e.target.value))}
        aria-label={t('language.label')}
        className="absolute inset-0 size-full cursor-pointer appearance-none rounded-full opacity-0"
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
