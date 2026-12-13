import { useTranslation } from 'react-i18next';
import { pickLabel } from '../../lib/languages.js';
import { DIM_STYLE } from './dimensions.js';

const CRITERIA = ['lessons_completed', 'actions_done', 'reflections'];

/** Level 1–5 per dimension, computed from data, with what is needed for the next level. */
export function DimensionProgress({ dimensions }) {
  const { t, i18n } = useTranslation();
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {dimensions.map((d) => (
        <li key={d.key} className="rounded-xl border border-line bg-card p-3">
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-semibold">{pickLabel(d.labels, i18n.language)}</span>
            <span className="text-sm text-muted">
              {t('plan.level', { level: d.level })} · {pickLabel(d.levelLabels, i18n.language)}
            </span>
          </div>
          <div
            className="mt-2 flex gap-1"
            role="meter"
            aria-label={pickLabel(d.labels, i18n.language)}
            aria-valuemin={1}
            aria-valuemax={5}
            aria-valuenow={d.level}
          >
            {[1, 2, 3, 4, 5].map((l) => (
              <span
                key={l}
                className={`h-2 flex-1 rounded-full ${l <= d.level ? DIM_STYLE[d.key]?.bar : 'bg-line'}`}
              />
            ))}
          </div>
          {d.nextLevel ? (
            <p className="mt-2 text-xs text-muted">
              {t('plan.nextLevel', { name: pickLabel(d.nextLevel.labels, i18n.language) })}{' '}
              {CRITERIA.filter((c) => (d.nextLevel.criteria?.[c] ?? 0) > 0)
                .map((c) =>
                  t(`plan.criteria.${c}`, {
                    done: Math.min(d.progress[c], d.nextLevel.criteria[c]),
                    need: d.nextLevel.criteria[c],
                  }),
                )
                .join(' · ')}
            </p>
          ) : (
            <p className="mt-2 text-xs text-muted">{t('plan.maxLevel')}</p>
          )}
        </li>
      ))}
    </ul>
  );
}
