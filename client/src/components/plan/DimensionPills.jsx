import { useTranslation } from 'react-i18next';
import { pickLabel } from '../../lib/languages.js';
import { DIM_STYLE } from './dimensions.js';

/** Filter pills: All + the six dimensions. */
export function DimensionPills({ dimensions, value, onChange }) {
  const { t, i18n } = useTranslation();
  const pill = (active) =>
    `inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-sm font-medium ${
      active ? 'border-brand-700 bg-brand-700 text-white' : 'border-line bg-card text-ink hover:bg-subtle'
    }`;
  return (
    <div role="group" aria-label={t('plan.filter')} className="flex flex-wrap gap-2">
      <button
        type="button"
        aria-pressed={value === null}
        className={pill(value === null)}
        onClick={() => onChange(null)}
      >
        {t('plan.all')}
      </button>
      {dimensions.map((d) => (
        <button
          key={d.key}
          type="button"
          aria-pressed={value === d.key}
          className={pill(value === d.key)}
          onClick={() => onChange(value === d.key ? null : d.key)}
        >
          <span className={`size-2.5 rounded-full ${DIM_STYLE[d.key]?.bar}`} aria-hidden />
          {pickLabel(d.labels, i18n.language)}
        </button>
      ))}
    </div>
  );
}
