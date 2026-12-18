// My Stars, stage 3: natural traits from the chart (rule based, free). A table of traits with their rating and the
// main principle behind it; a row opens every reason. Weak traits add lessons to the feed (listed under the table).
import { Fragment, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Gauge, Minus, Plus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { pickLabel } from '../../lib/languages.js';
import { Card } from '../ui/Card.jsx';
import { SIGN_KEYS } from './RashiChart.jsx';

export const NAKSHATRAS = [
  'ashwini',
  'bharani',
  'krittika',
  'rohini',
  'mrigashira',
  'ardra',
  'punarvasu',
  'pushya',
  'ashlesha',
  'magha',
  'purva_phalguni',
  'uttara_phalguni',
  'hasta',
  'chitra',
  'swati',
  'vishakha',
  'anuradha',
  'jyeshtha',
  'mula',
  'purva_ashadha',
  'uttara_ashadha',
  'shravana',
  'dhanishta',
  'shatabhisha',
  'purva_bhadrapada',
  'uttara_bhadrapada',
  'revati',
];

// 5 = very good … 1 = very weak. Colour is backed up by the word, never alone.
const RATING_STYLE = {
  5: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100',
  4: 'bg-green-50 text-green-900 dark:bg-green-900/30 dark:text-green-100',
  3: 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-100',
  2: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100',
  1: 'bg-rose-100 text-rose-900 dark:bg-rose-900/40 dark:text-rose-100',
};
// Tendencies (travel, spirituality, independence) are neither good nor bad: one hue, light → dark.
const LEVEL_STYLE = {
  5: 'bg-indigo-200 text-indigo-950 dark:bg-indigo-800/60 dark:text-indigo-50',
  4: 'bg-indigo-100 text-indigo-900 dark:bg-indigo-900/50 dark:text-indigo-100',
  3: 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-100',
  2: 'bg-slate-50 text-slate-700 dark:bg-slate-800/60 dark:text-slate-200',
  1: 'bg-slate-50 text-slate-600 dark:bg-slate-800/40 dark:text-slate-300',
};
const GROUPS = ['character', 'abilities', 'feelings', 'lifestyle', 'work', 'social'];

function useReasonText() {
  const { t } = useTranslation();
  const graha = (k) => t(`stars.graha.${k}`);
  const sign = (i) => t(`stars.rashi.${SIGN_KEYS[i]}`);
  const dig = (d) => t(`stars.traits.dignity.${d}`);
  const part = (p) => {
    switch (p.code) {
      case 'dignity':
        return t('stars.traits.part.dignity', { dignity: dig(p.dignity), sign: sign(p.sign) });
      case 'house':
        return t('stars.traits.part.house', { house: p.house });
      case 'navamsa':
        return t('stars.traits.part.navamsa', { dignity: dig(p.dignity), sign: sign(p.sign) });
      case 'nak_lord':
        return t('stars.traits.part.nakLord', {
          nakshatra: t(`stars.nakshatra.${NAKSHATRAS[p.nakshatra]}`),
          graha: graha(p.lord),
          dignity: dig(p.dignity),
        });
      case 'neecha_bhanga':
        return t('stars.traits.part.neechaBhanga', { graha: graha(p.lord) });
      default:
        return t(`stars.traits.part.${p.code === 'dig_bala' ? 'digBala' : p.code}`);
    }
  };
  const details = (parts) => (parts ?? []).map(part).join(', ');
  /** [principle name, sentence] */
  return (r) => {
    switch (r.type) {
      case 'karaka':
        return [t('stars.traits.principle.karaka'), `${graha(r.graha)}: ${details(r.parts)}`];
      case 'house_lord':
        return [
          t('stars.traits.principle.house_lord'),
          `${t('stars.traits.houseLord', { house: r.house, graha: graha(r.lord) })}: ${details(r.parts)}`,
        ];
      case 'occupant':
        return [
          t('stars.traits.principle.occupant'),
          t(r.upachaya && r.effect > 0 ? 'stars.traits.occupantUpachaya' : 'stars.traits.occupant', {
            graha: graha(r.graha),
            house: r.house,
          }),
        ];
      case 'aspect':
        return [
          t('stars.traits.principle.aspect'),
          r.target === 'moon'
            ? t('stars.traits.aspectMoon', { graha: graha(r.from) })
            : t('stars.traits.aspect', { graha: graha(r.from), house: r.house }),
        ];
      case 'yoga':
        return [t('stars.traits.principle.yoga'), t(`stars.traits.yoga.${r.yoga}`)];
      case 'gana':
        return [
          t('stars.traits.principle.gana'),
          t('stars.traits.gana', { gana: t(`stars.gana.${r.gana}`) }),
        ];
      case 'paksha':
        return [
          t('stars.traits.principle.paksha'),
          t(r.effect > 0 ? 'stars.traits.pakshaBright' : 'stars.traits.pakshaDark'),
        ];
      case 'placement':
        return [
          t('stars.traits.principle.placement'),
          t('stars.traits.occupant', { graha: graha(r.graha), house: r.house }),
        ];
      case 'lagna_sign':
        return [
          t('stars.traits.principle.lagna_sign'),
          t('stars.traits.lagnaSign', {
            sign: sign(r.sign),
            quality: t(`stars.traits.quality.${r.quality}`),
          }),
        ];
      case 'lord_sign':
        return [
          t('stars.traits.principle.house_lord'),
          t('stars.traits.lordSign', {
            house: r.house,
            graha: graha(r.lord),
            sign: sign(r.sign),
            quality: t(`stars.traits.quality.${r.quality}`),
          }),
        ];
      case 'conjunction':
        return [
          t('stars.traits.principle.conjunction'),
          t('stars.traits.conjunction', { graha: graha(r.grahas[1]) }),
        ];
      default:
        return [r.type, ''];
    }
  };
}

function Effect({ value }) {
  const { t } = useTranslation();
  const Icon = value > 0 ? Plus : Minus;
  return (
    <span
      className={`mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full ${
        value > 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
      }`}
      title={t(value > 0 ? 'stars.traits.helps' : 'stars.traits.hurts')}
    >
      <Icon className="size-3.5" aria-label={t(value > 0 ? 'stars.traits.helps' : 'stars.traits.hurts')} />
    </span>
  );
}

export function Rating({ value, tendency = false }) {
  const { t } = useTranslation();
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${
        (tendency ? LEVEL_STYLE : RATING_STYLE)[value]
      }`}
    >
      <span className="flex gap-0.5" aria-hidden>
        {[1, 2, 3, 4, 5].map((i) => (
          <span
            key={i}
            className={`size-1.5 rounded-full ${i <= value ? 'bg-current' : 'bg-current opacity-20'}`}
          />
        ))}
      </span>
      {t(tendency ? `stars.traits.level.${value}` : `stars.traits.rating.${value}`)}
    </span>
  );
}

/** @param {{traits: {basis:string, lagnaUncertain:boolean, list:any[], lessons:any[]}}} props */
export function StarsTraits({ traits }) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(null);
  const text = useReasonText();
  if (!traits?.list?.length) return null;

  return (
    <Card className="space-y-3 p-4">
      <h2 className="flex items-center gap-2 font-semibold">
        <Gauge className="size-5 text-accent" aria-hidden /> {t('stars.traits.title')}
      </h2>
      <p className="text-sm text-muted">{t('stars.traits.intro')}</p>
      {traits.basis === 'moon' && <p className="text-sm text-muted">{t('stars.traits.basisMoon')}</p>}
      {traits.lagnaUncertain && <p className="text-sm text-muted">{t('stars.traits.lagnaUncertain')}</p>}
      {traits.nature && (
        <div className="rounded-xl bg-chip p-3 text-sm">
          <p className="font-medium">
            {t(traits.nature.from === 'moon' ? 'stars.traits.natureTitleMoon' : 'stars.traits.natureTitle', {
              sign: t(`stars.rashi.${SIGN_KEYS[traits.nature.sign]}`),
            })}
          </p>
          <p className="mt-1">{t(`stars.traits.nature.${SIGN_KEYS[traits.nature.sign]}`)}</p>
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[480px] text-sm">
          <thead className="text-xs text-muted">
            <tr>
              <th className="py-1 text-start font-medium">{t('stars.traits.colTrait')}</th>
              <th className="py-1 text-start font-medium">{t('stars.traits.colRating')}</th>
              <th className="py-1 text-start font-medium">{t('stars.traits.colReason')}</th>
            </tr>
          </thead>
          {GROUPS.map((g) => {
            const rows = traits.list.filter((tr) => (tr.group ?? 'character') === g);
            if (!rows.length) return null;
            return (
              <tbody key={g}>
                <tr>
                  <th
                    colSpan={3}
                    scope="colgroup"
                    className="pt-4 pb-1 text-start text-xs font-semibold tracking-wide text-accent uppercase"
                  >
                    {t(`stars.traits.group.${g}`)}
                  </th>
                </tr>
                {rows.map((tr) => {
                  // The main reason points the same way as the rating (reasons are sorted strongest first).
                  const top =
                    tr.rating <= 2
                      ? tr.reasons.find((r) => r.effect < 0)
                      : tr.rating >= 4
                        ? tr.reasons.find((r) => r.effect > 0)
                        : tr.reasons[0];
                  const [principle, sentence] = top
                    ? text(top)
                    : [t(tr.rating <= 2 ? 'stars.traits.fewFactors' : 'stars.traits.noReason'), ''];
                  const isOpen = open === tr.key;
                  return (
                    <Fragment key={tr.key}>
                      <tr className="border-t border-line align-top">
                        <td className="py-2 pe-2 font-medium">
                          <button
                            type="button"
                            className="flex items-center gap-1 text-start"
                            aria-expanded={isOpen}
                            onClick={() => setOpen(isOpen ? null : tr.key)}
                          >
                            <ChevronDown
                              className={`size-4 shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`}
                              aria-hidden
                            />
                            {t(`stars.traits.name.${tr.key}`)}
                          </button>
                        </td>
                        <td className="py-2 pe-2">
                          <Rating value={tr.rating} tendency={tr.tendency} />
                        </td>
                        <td className="py-2">
                          <span className="font-medium">{principle}</span>
                          {sentence && <span className="text-muted"> · {sentence}</span>}
                        </td>
                      </tr>
                      {isOpen && (
                        <tr>
                          <td colSpan={3} className="pb-3">
                            <ul className="space-y-1.5 rounded-xl bg-chip p-3">
                              {tr.reasons.map((r, i) => {
                                const [p, s] = text(r);
                                return (
                                  <li key={i} className="flex gap-2">
                                    <Effect value={r.effect} />
                                    <span>
                                      <span className="font-medium">{p}</span>
                                      {s && <span className="text-muted"> · {s}</span>}
                                    </span>
                                  </li>
                                );
                              })}
                              {!tr.reasons.length && (
                                <li className="text-muted">{t('stars.traits.noReason')}</li>
                              )}
                            </ul>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            );
          })}
        </table>
      </div>

      <div className="rounded-xl border border-line p-3 text-sm">
        <p className="font-medium">{t('stars.traits.lessonsTitle')}</p>
        {traits.lessons?.length ? (
          <ul className="mt-1 flex flex-wrap gap-2">
            {traits.lessons.map((l) => (
              <li key={l.topicKey} className="rounded-full bg-chip px-3 py-1">
                {pickLabel(l.labels, i18n.language)}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-muted">{t('stars.traits.lessonsNone')}</p>
        )}
        <p className="mt-2 text-xs text-muted">
          {t('stars.traits.lessonsHelp')}{' '}
          <Link to="/privacy" className="text-brand-700 underline dark:text-brand-200">
            {t('stars.traits.lessonsLink')}
          </Link>
        </p>
      </div>
      <p className="text-xs text-muted">{t('stars.traits.note')}</p>
    </Card>
  );
}
