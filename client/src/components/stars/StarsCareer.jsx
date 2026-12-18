// My Stars: career guess from the saved chart (10 classical methods, rules only, free). One card per method with
// its result, the principle and the agreement between methods; then a summary. A method whose data is not in the
// saved chart says "no data" (never a made-up value). Staff see a debug view of their own chart.
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Briefcase, Bug, Info } from 'lucide-react';
import { endpoints } from '../../api/endpoints.js';
import { Card } from '../ui/Card.jsx';
import { CardSkeleton } from '../ui/Skeleton.jsx';
import { ErrorState } from '../ui/States.jsx';
import { SIGN_KEYS } from './RashiChart.jsx';
import { NAKSHATRAS } from './StarsTraits.jsx';
import { GRAHA_DOT } from './grahaColors.js';

function useNames() {
  const { t, i18n } = useTranslation();
  const fmt = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' });
  const graha = (k) => t(`stars.graha.${k}`);
  return {
    t,
    graha,
    grahas: (list) => (list?.length ? list.map(graha).join(', ') : t('stars.career.none')),
    sign: (i) => t(`stars.rashi.${SIGN_KEYS[i]}`),
    nak: (i) => t(`stars.nakshatra.${NAKSHATRAS[i]}`),
    dig: (d) => t(`stars.traits.dignity.${d}`),
    field: (f) => t(`stars.career.field.${f}`),
    date: (iso) => fmt.format(new Date(iso)),
  };
}

/** The result sentence of one method, from its facts. */
function resultText(m, N) {
  const f = m.facts;
  const t = N.t;
  switch (m.key) {
    case 'lagna_10th':
      return t('stars.career.result.lagna_10th', {
        sign: N.sign(f.sign),
        lord: N.graha(f.lord),
        lordSign: N.sign(f.lordSign),
        lordHouse: f.lordHouse,
        occupants: N.grahas(f.occupants),
      });
    case 'moon_sun_10th':
      return t('stars.career.result.moon_sun_10th', {
        moonSign: N.sign(f.fromMoon.sign),
        moonLord: N.graha(f.fromMoon.lord),
        sunSign: N.sign(f.fromSun.sign),
        sunLord: N.graha(f.fromSun.lord),
        lead: N.graha(m.graha),
      });
    case 'navamsa_lord':
      return t('stars.career.result.navamsa_lord', {
        tenthLord: N.graha(f.tenthLord),
        sign: N.sign(f.navamsaSign),
        lord: N.graha(f.navamsaLord),
      });
    case 'dasamsa':
      return t('stars.career.result.dasamsa', {
        lagna: N.sign(f.d10Lagna),
        lagnaLord: N.graha(f.lagnaLord),
        tenth: N.sign(f.tenthSign),
        tenthLord: N.graha(f.tenthLord),
        strongest: N.graha(f.strongest),
        strongestSign: N.sign(f.strongestSign),
        dignity: N.dig(f.strongestDignity),
      });
    case 'amatyakaraka':
      return t('stars.career.result.amatyakaraka', {
        amk: N.graha(f.amatyakaraka),
        amkSign: N.sign(f.amatyaSign),
        ak: N.graha(f.atmakaraka),
        karakamsa: N.sign(f.karakamsa),
        tenth: N.sign(f.tenthSign),
        lord: N.graha(f.tenthLord),
        occupants: N.grahas(f.occupants),
      });
    case 'artha_trikona':
      return t('stars.career.result.artha_trikona', {
        l2: N.graha(f.lords[2]),
        l6: N.graha(f.lords[6]),
        l10: N.graha(f.lords[10]),
        l11: N.graha(f.lords[11]),
        lead: N.graha(f.lead),
        job: f.jobScore,
        business: f.businessScore,
        mode: t(`stars.career.mode.${f.mode}`),
      });
    case 'dasha_transit': {
      const parts = [
        t('stars.career.result.dashaLords', { lords: N.grahas(f.careerLords.map((c) => c.graha)) }),
      ];
      if (f.running)
        parts.push(
          t('stars.career.result.dashaNow', {
            maha: N.graha(f.running.maha),
            bhukti: N.graha(f.running.bhukti),
          }),
        );
      if (f.next)
        parts.push(
          t(f.nextIsRunning ? 'stars.career.result.dashaNextNow' : 'stars.career.result.dashaNext', {
            maha: N.graha(f.next.maha),
            bhukti: N.graha(f.next.bhukti),
            from: N.date(f.next.start),
            to: N.date(f.next.end),
          }),
        );
      else parts.push(t('stars.career.result.dashaNone'));
      parts.push(
        t('stars.career.result.transit', {
          jSign: N.sign(f.transit.jupiter.sign),
          jHouse: f.transit.jupiter.fromMoon,
          jState: t(f.transit.jupiter.good ? 'stars.career.transitGood' : 'stars.career.transitPlain'),
          sSign: N.sign(f.transit.saturn.sign),
          sHouse: f.transit.saturn.fromMoon,
          sState: t(
            f.transit.saturn.good
              ? 'stars.career.transitGood'
              : f.transit.saturn.hard
                ? 'stars.career.transitHard'
                : 'stars.career.transitPlain',
          ),
        }),
      );
      if (f.basis === 'moon') parts.push(t('stars.career.result.dashaMoonBasis'));
      return parts.join(' ');
    }
    case 'star_lord':
      return t('stars.career.result.star_lord', {
        tenthLord: N.graha(f.tenthLord),
        nakshatra: N.nak(f.nakshatra),
        lord: N.graha(f.starLord),
      });
    case 'karakatva':
      return t('stars.career.result.karakatva', {
        graha: N.graha(m.graha),
        others: N.grahas(f.tally.slice(1, 3).map((x) => x.graha)),
      });
    default:
      return '';
  }
}

function Bar({ value, label }) {
  return (
    <div>
      <div className="mb-1 flex justify-between text-xs text-muted">
        <span>{label}</span>
        <span className="font-semibold text-ink tabular-nums">{value}%</span>
      </div>
      <div
        className="h-2 overflow-hidden rounded-full bg-chip"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        aria-label={label}
      >
        <div className="h-full rounded-full bg-brand-700 dark:bg-brand-200" style={{ width: `${value}%` }} />
      </div>
    </div>
  );
}

function GrahaChip({ k }) {
  const N = useNames();
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-chip px-2.5 py-0.5 text-xs font-semibold">
      <span className={`size-2 rounded-full ${GRAHA_DOT[k]}`} aria-hidden />
      {N.graha(k)}
    </span>
  );
}

const signed = (v) => `${v > 0 ? '+' : ''}${v}`;

/** One line of how a method's % was added up, in words. */
function partText(p, N) {
  const t = N.t;
  switch (p.code) {
    case 'dignity':
      return t('stars.career.debug.part.dignity', { dignity: N.dig(p.dignity) });
    case 'same_graha':
    case 'shared_field':
      return t(`stars.career.debug.part.${p.code}`, { count: p.count });
    default:
      return t(`stars.career.debug.part.${p.code}`);
  }
}

/** Staff only: how this card's % was added up. */
function DebugParts({ m }) {
  const N = useNames();
  if (!m.debug) return null;
  const total = m.debug.parts.reduce((s, p) => s + p.value, 0);
  return (
    <details className="rounded-lg border border-dashed border-line p-2 text-xs">
      <summary className="cursor-pointer text-muted">{N.t('stars.career.debug.howTitle')}</summary>
      <table className="mt-1 w-full">
        <tbody>
          {m.debug.parts.map((p, i) => (
            <tr key={i} className="border-t border-line">
              <td className="py-0.5 pe-2">{partText(p, N)}</td>
              <td className="py-0.5 text-end tabular-nums">{signed(Math.round(p.value * 100))}%</td>
            </tr>
          ))}
          <tr className="border-t border-line font-semibold">
            <td className="py-0.5 pe-2">{N.t('stars.career.debug.total')}</td>
            <td className="py-0.5 text-end tabular-nums">
              {Math.round(total * 100) === m.agreement
                ? `${m.agreement}%`
                : `${Math.round(total * 100)}% → ${m.agreement}%`}
            </td>
          </tr>
        </tbody>
      </table>
      {Math.round(total * 100) !== m.agreement && (
        <p className="mt-1 text-muted">{N.t('stars.career.debug.clamped')}</p>
      )}
    </details>
  );
}

/** Staff only: the saved chart data the methods read, each graha's strength and the score of every kind of work. */
function DebugView({ debug }) {
  const N = useNames();
  const t = N.t;
  const dms = (d) => `${Math.floor(d)}° ${Math.round((d % 1) * 60)}′`;
  const yes = t('stars.career.debug.yes');
  const lagna = debug.input.lagna;
  const fields = Object.entries(debug.fieldScores).sort((a, b) => b[1] - a[1]);
  return (
    <div className="mt-3 space-y-4 text-xs">
      <p className="text-sm">
        {lagna
          ? t('stars.career.debug.lagna', {
              sign: N.sign(lagna.rashi),
              deg: dms(lagna.deg),
              d9: N.sign(lagna.d9),
              d10: N.sign(lagna.d10),
            })
          : t('stars.career.debug.noLagna')}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px]">
          <thead className="text-muted">
            <tr>
              {[
                'graha',
                'sign',
                'deg',
                'house',
                'nakshatra',
                'navamsa',
                'dasamsa',
                'dignity',
                'retro',
                'combust',
                'strength',
                'power',
              ].map((c) => (
                <th key={c} className="py-1 pe-2 text-start font-medium">
                  {t(`stars.career.debug.col.${c}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Object.entries(debug.input.grahas).map(([k, g]) => {
              const s = debug.strength[k];
              return (
                <tr key={k} className="border-t border-line">
                  <td className="py-1 pe-2 font-medium">{N.graha(k)}</td>
                  <td className="py-1 pe-2">{N.sign(g.rashi)}</td>
                  <td className="py-1 pe-2 tabular-nums">{dms(g.deg)}</td>
                  <td className="py-1 pe-2 tabular-nums">{g.house ?? '–'}</td>
                  <td className="py-1 pe-2">
                    {N.nak(g.nakshatra)} {g.pada}
                  </td>
                  <td className="py-1 pe-2">{N.sign(g.navamsa)}</td>
                  <td className="py-1 pe-2">{N.sign(g.dasamsa)}</td>
                  <td className="py-1 pe-2">{s.dignity === 'node' ? '–' : N.dig(s.dignity)}</td>
                  <td className="py-1 pe-2">{s.retro ? yes : ''}</td>
                  <td className="py-1 pe-2">{s.combust ? yes : ''}</td>
                  <td className="py-1 pe-2 tabular-nums">{signed(Math.round(s.adj * 100))}%</td>
                  <td className="py-1 pe-2 tabular-nums">{debug.power[k]}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-muted">{t('stars.career.debug.strengthHelp')}</p>
      <div>
        <p className="font-semibold">{t('stars.career.debug.karakaTitle')}</p>
        <p className="mt-1">
          {debug.karakaOrder.map((x, i) => `${i + 1}. ${N.graha(x.graha)} (${dms(x.deg)})`).join(' · ')}
        </p>
        <p className="text-muted">{t('stars.career.debug.karakaHelp')}</p>
      </div>
      <div>
        <p className="font-semibold">{t('stars.career.debug.fieldsTitle')}</p>
        <ul className="mt-1 flex flex-wrap gap-1.5">
          {fields.map(([f, v]) => (
            <li key={f} className="rounded-full bg-chip px-2 py-0.5">
              {N.field(f)}: <span className="tabular-nums">{v}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function MethodCard({ m, index }) {
  const N = useNames();
  const t = N.t;
  return (
    <Card className="flex flex-col gap-2 p-4">
      <h3 className="font-semibold">
        <span className="text-muted tabular-nums">{index}. </span>
        {t(`stars.career.method.${m.key}.name`)}
      </h3>
      {m.available ? (
        <>
          <div>
            <p className="text-xs font-medium text-muted">{t('stars.career.resultLabel')}</p>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              <GrahaChip k={m.graha} />
              {m.fields.map((f) => (
                <span key={f} className="rounded-full border border-line px-2 py-0.5 text-xs">
                  {N.field(f)}
                </span>
              ))}
            </div>
            <p className="mt-1.5 text-sm">{resultText(m, N)}</p>
          </div>
          <div>
            <p className="text-xs font-medium text-muted">{t('stars.career.principleLabel')}</p>
            <p className="text-sm text-muted">{t(`stars.career.method.${m.key}.principle`)}</p>
          </div>
          <div className="mt-auto pt-1">
            <Bar value={m.agreement} label={t('stars.career.agreement')} />
          </div>
          <DebugParts m={m} />
        </>
      ) : (
        <>
          <p className="rounded-lg bg-chip px-3 py-2 text-sm font-medium">{t('stars.career.noData')}</p>
          <p className="text-sm text-muted">{t(`stars.career.missing.${m.missing}`)}</p>
          <div>
            <p className="text-xs font-medium text-muted">{t('stars.career.principleLabel')}</p>
            <p className="text-sm text-muted">{t(`stars.career.method.${m.key}.principle`)}</p>
          </div>
        </>
      )}
    </Card>
  );
}

function Summary({ s }) {
  const N = useNames();
  const t = N.t;
  return (
    <Card className="space-y-3 border-2 border-brand-700/20 p-4">
      <h3 className="font-semibold">{t('stars.career.summaryTitle')}</h3>
      <div>
        <p className="text-sm font-medium">{t('stars.career.topFields')}</p>
        <ol className="mt-2 space-y-3">
          {s.topFields.map((x, i) => (
            <li key={x.grahas.join('+')} className="space-y-1">
              <div className="flex flex-wrap items-center gap-1.5 text-sm">
                <span className="font-semibold tabular-nums">{i + 1}.</span>
                {x.grahas.map((k) => (
                  <GrahaChip key={k} k={k} />
                ))}
                <span>{x.fields.map(N.field).join(', ')}</span>
              </div>
              <Bar value={x.share} label={t('stars.career.fieldShare', { methods: x.methods })} />
            </li>
          ))}
        </ol>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        <dt className="text-muted">{t('stars.career.modeLabel')}</dt>
        <dd className="font-medium">
          {s.mode ? t(`stars.career.mode.${s.mode}`) : t('stars.career.noData')}
        </dd>
        <dt className="text-muted">{t('stars.career.nextLabel')}</dt>
        <dd className="font-medium">
          {s.nextPeriod
            ? t('stars.career.nextValue', {
                maha: N.graha(s.nextPeriod.maha),
                bhukti: N.graha(s.nextPeriod.bhukti),
                from: N.date(s.nextPeriod.start),
                to: N.date(s.nextPeriod.end),
              })
            : t('stars.career.noData')}
        </dd>
      </dl>
      <p className="flex gap-2 rounded-xl bg-chip p-3 text-xs">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden /> {t('stars.career.note')}
      </p>
    </Card>
  );
}

export function StarsCareer() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['starsCareer'], queryFn: endpoints.starsCareer });
  if (q.isPending) return <CardSkeleton />;
  if (q.error) return <ErrorState error={q.error} onRetry={q.refetch} />;
  const career = q.data?.career;
  if (!career) return null;
  return (
    <section className="space-y-3" aria-labelledby="stars-career">
      <Card className="space-y-2 p-4">
        <h2 id="stars-career" className="flex items-center gap-2 font-semibold">
          <Briefcase className="size-5 text-accent" aria-hidden /> {t('stars.career.title')}
        </h2>
        <p className="text-sm text-muted">{t('stars.career.intro')}</p>
        {career.basis === 'moon' && <p className="text-sm text-muted">{t('stars.career.basisMoon')}</p>}
        {career.lagnaUncertain && <p className="text-sm text-muted">{t('stars.career.lagnaUncertain')}</p>}
        <p className="text-xs text-muted">{t('stars.career.agreementHelp')}</p>
      </Card>
      <div className="grid gap-3 sm:grid-cols-2">
        {career.methods.map((m, i) => (
          <MethodCard key={m.key} m={m} index={i + 1} />
        ))}
      </div>
      <Summary s={career.summary} />
      {q.data.debug && (
        <Card className="p-4">
          <details>
            <summary className="flex cursor-pointer items-center gap-2 text-sm font-semibold">
              <Bug className="size-4" aria-hidden /> {t('stars.career.debugTitle')}
            </summary>
            <p className="mt-1 text-xs text-muted">{t('stars.career.debugHelp')}</p>
            <DebugView debug={q.data.debug} />
          </details>
        </Card>
      )}
    </section>
  );
}
