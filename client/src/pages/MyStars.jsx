import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, ChevronDown, Eye, Sparkles, Trash2 } from 'lucide-react';
import { endpoints } from '../api/endpoints.js';
import { useAuth } from '../lib/auth.jsx';
import { Card } from '../components/ui/Card.jsx';
import { Button } from '../components/ui/Button.jsx';
import { CardSkeleton } from '../components/ui/Skeleton.jsx';
import { ErrorState } from '../components/ui/States.jsx';
import { BirthForm } from '../components/stars/BirthForm.jsx';
import { RashiChart, SIGN_KEYS } from '../components/stars/RashiChart.jsx';
import { GRAHA_DOT, GRAHA_HEAD, GRAHA_ROW } from '../components/stars/grahaColors.js';
import { StarsGuide } from '../components/stars/StarsGuide.jsx';
import { StarsTraits } from '../components/stars/StarsTraits.jsx';
import { StarsCareer } from '../components/stars/StarsCareer.jsx';
import { StarsJobs } from '../components/stars/StarsJobs.jsx';
import { StarsQr } from '../components/stars/StarsQr.jsx';
import NotFound from './NotFound.jsx';

const GRAHAS = ['sun', 'moon', 'mars', 'mercury', 'jupiter', 'venus', 'saturn', 'rahu', 'ketu'];
const NAKSHATRAS = [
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
const VARAS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

const dms = (deg) => {
  const d = Math.floor(deg);
  const m = Math.floor((deg - d) * 60);
  return `${d}°${String(m).padStart(2, '0')}′`;
};

function useLabels() {
  const { t, i18n } = useTranslation();
  const fmt = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' });
  return {
    t,
    date: (iso) => fmt.format(new Date(iso)),
    sign: (i) => t(`stars.rashi.${SIGN_KEYS[i]}`),
    graha: (k) => t(`stars.graha.${k}`),
    nak: (i, pada) => `${t(`stars.nakshatra.${NAKSHATRAS[i]}`)}${pada ? ` (${pada})` : ''}`,
    tithi: (n, paksha) => {
      const name =
        n === 15
          ? t('stars.tithi.purnima')
          : n === 30
            ? t('stars.tithi.amavasya')
            : t(`stars.tithi.${((n - 1) % 15) + 1}`);
      return `${t(`stars.paksha.${paksha}`)} · ${name}`;
    },
  };
}

export function Charts({ chart }) {
  const L = useLabels();
  const noTime = !chart.lagna;
  const tabs = [
    {
      id: 'd1',
      title: noTime ? L.t('stars.chart.moonChart') : L.t('stars.chart.rashi'),
      field: 'rashi',
      first: noTime ? chart.grahas.moon.rashi : chart.lagna.rashi,
    },
    {
      id: 'd9',
      title: L.t('stars.chart.navamsa'),
      field: 'navamsa',
      first: noTime ? chart.grahas.moon.navamsa : chart.vargas.d9Lagna,
    },
    // D10 changes every ~12 minutes of birth time: only with a known time.
    ...(noTime
      ? []
      : [{ id: 'd10', title: L.t('stars.chart.dasamsa'), field: 'dasamsa', first: chart.vargas.d10Lagna }]),
  ];
  const [tab, setTab] = useState('d1');
  // Hidden until tapped (Dec 2026 decision): the header row slides the chart down, a second tap folds it up.
  const [open, setOpen] = useState(false);
  const cur = tabs.find((x) => x.id === tab) ?? tabs[0];
  // The lagna is written in the middle box (house 1 = the top-middle box), so it is not listed in a house.
  const items = [
    ...GRAHAS.map((g) => ({
      key: g,
      sign: chart.grahas[g][cur.field],
      retro: chart.grahas[g].retro && g !== 'rahu' && g !== 'ketu',
    })),
  ];
  return (
    <Card className="overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls="stars-charts"
        className="flex w-full items-center gap-3 p-4 text-start hover:bg-hover"
      >
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{L.t('stars.chart.title')}</span>
          <span className="block text-sm text-muted">
            {open ? L.t('stars.chart.hide') : L.t('stars.chart.show')}
          </span>
        </span>
        <ChevronDown
          className={`size-5 shrink-0 text-muted transition-transform duration-300 ${open ? 'rotate-180' : ''}`}
          aria-hidden
        />
      </button>
      <div
        id="stars-charts"
        className={`grid transition-[grid-template-rows] duration-300 ease-out ${
          open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
        }`}
        inert={open ? undefined : ''}
      >
        <div className="overflow-hidden">
          <div className="px-4 pb-4">
            <div role="tablist" className="mb-3 flex flex-wrap gap-2">
              {tabs.map((x) => (
                <button
                  key={x.id}
                  role="tab"
                  aria-selected={x.id === cur.id}
                  onClick={() => setTab(x.id)}
                  className={`rounded-full px-3 py-1.5 text-sm font-medium ${
                    x.id === cur.id ? 'bg-navy text-white' : 'bg-chip text-ink hover:brightness-95'
                  }`}
                >
                  {x.title}
                </button>
              ))}
            </div>
            <div className="flex justify-center">
              <RashiChart
                title={cur.title}
                centerLabel={noTime ? L.t('stars.chart.moonLagna') : L.t('stars.graha.lagna')}
                firstSign={cur.first}
                items={items}
              />
            </div>
          </div>
        </div>
      </div>
    </Card>
  );
}

export function PlanetTable({ chart }) {
  const L = useLabels();
  const rows = [...(chart.lagna ? [['lagna', chart.lagna]] : []), ...GRAHAS.map((g) => [g, chart.grahas[g]])];
  return (
    <Card className="overflow-x-auto p-4">
      <h2 className="mb-2 font-semibold">{L.t('stars.chart.planets')}</h2>
      <table className="w-full min-w-[460px] text-sm">
        <thead className="text-start text-xs text-muted">
          <tr>
            <th className="py-1 text-start font-medium">{L.t('stars.chart.graha')}</th>
            <th className="py-1 text-start font-medium">{L.t('stars.chart.sign')}</th>
            <th className="py-1 text-start font-medium">{L.t('stars.chart.degree')}</th>
            <th className="py-1 text-start font-medium">{L.t('stars.chart.nakshatra')}</th>
            {chart.lagna && <th className="py-1 text-start font-medium">{L.t('stars.chart.house')}</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map(([k, p]) => (
            <tr key={k} className="border-t border-line">
              <td className="py-1.5 font-medium">
                {L.graha(k)}
                {p.retro && k !== 'rahu' && k !== 'ketu' && (
                  <span className="ms-1 text-xs text-muted" title={L.t('stars.chart.retro')}>
                    ({L.t('stars.chart.retroShort')})
                  </span>
                )}
              </td>
              <td className="py-1.5">{L.sign(p.rashi)}</td>
              <td className="py-1.5 tabular-nums">{dms(p.deg)}</td>
              <td className="py-1.5">{L.nak(p.nakshatra, p.pada)}</td>
              {chart.lagna && <td className="py-1.5 tabular-nums">{p.house}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

export function Panchanga({ chart }) {
  const L = useLabels();
  const p = chart.panchanga;
  const rows = [
    ['vara', L.t(`stars.vara.${VARAS[p.vara]}`)],
    ['tithi', L.tithi(p.tithi, p.paksha)],
    ['nakshatra', L.nak(p.nakshatra, p.pada)],
    ['yoga', L.t(`stars.yoga.${p.yoga}`)],
    ['karana', L.t(`stars.karana.${p.karana}`)],
    ['gana', L.t(`stars.gana.${p.gana}`)],
    ['nadi', L.t(`stars.nadi.${p.nadi}`)],
    ['ayanamsa', dms(chart.ayanamsa.value)],
  ];
  return (
    <Card className="p-4">
      <h2 className="mb-2 font-semibold">{L.t('stars.panchanga.title')}</h2>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted">{L.t(`stars.panchanga.${k}`)}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {p.sunriseKnown && <p className="mt-2 text-xs text-muted">{L.t('stars.panchanga.varaNote')}</p>}
    </Card>
  );
}

export function Dasha({ chart }) {
  const L = useLabels();
  const { current, dasha } = chart;
  const range = (p) => L.t('stars.dasha.range', { from: L.date(p.start), to: L.date(p.end) });
  const now = Date.now();
  // Age at the start of a period. A period with no age started before birth: it is the one running at birth
  // when the next one has an age (or it is a maha dasha), otherwise it ended before birth.
  const ageText = (x, next) => {
    if (x.age) return L.t('stars.dasha.age', x.age);
    if (x.age === undefined) return null; // charts saved before ages were added
    return next === null || next?.age ? L.t('stars.dasha.atBirth') : L.t('stars.dasha.beforeBirth');
  };
  return (
    <Card className="p-4">
      <h2 className="mb-2 font-semibold">{L.t('stars.dasha.title')}</h2>
      {current && (
        <div className="mb-3 rounded-xl bg-brand-50 p-3 text-sm dark:bg-brand-800/30">
          <p className="mb-1 text-xs font-semibold uppercase text-brand-700 dark:text-brand-200">
            {L.t('stars.dasha.now')}
          </p>
          {['maha', 'bhukti', 'antara'].map(
            (k) =>
              current[k] && (
                <p key={k}>
                  <span className="text-muted">{L.t(`stars.dasha.${k}`)}: </span>
                  <span className="font-semibold">{L.graha(current[k].lord)}</span>{' '}
                  <span className="text-muted tabular-nums">{range(current[k])}</span>
                </p>
              ),
          )}
        </div>
      )}
      <p className="mb-2 text-sm text-muted">
        {L.t('stars.dasha.balance', { ...dasha.balance, lord: L.graha(dasha.balance.lord) })}
      </p>
      <h3 className="mb-1 text-sm font-semibold">{L.t('stars.dasha.all')}</h3>
      <ul className="space-y-2">
        {dasha.periods.map((p) => {
          const running = Date.parse(p.start) <= now && now < Date.parse(p.end);
          return (
            <li key={p.start}>
              <details open={running} className="overflow-hidden rounded-xl border border-line">
                <summary className={`cursor-pointer px-3 py-2 text-sm ${GRAHA_HEAD[p.lord]}`}>
                  <PeriodRow
                    lord={L.t('stars.dasha.period', { lord: L.graha(p.lord) })}
                    dot={p.lord}
                    age={ageText(p, null)}
                    range={range(p)}
                    strong
                    running={running}
                    nowLabel={L.t('stars.dasha.now')}
                  />
                </summary>
                <ul className="text-sm">
                  {p.bhuktis.map((b, k) => {
                    const on = Date.parse(b.start) <= now && now < Date.parse(b.end);
                    // The last bhukti of a maha dasha is followed by the next maha dasha (always after birth).
                    const next = p.bhuktis[k + 1] ?? null;
                    const before = b.age === null && next !== null && next.age === null;
                    return (
                      <li
                        key={b.start}
                        className={`border-t border-line/60 px-3 py-1.5 ${GRAHA_ROW[b.lord]} ${
                          before ? 'opacity-60' : ''
                        }`}
                      >
                        <PeriodRow
                          lord={L.graha(b.lord)}
                          dot={b.lord}
                          age={ageText(b, next)}
                          range={range(b)}
                          running={on}
                          nowLabel={L.t('stars.dasha.now')}
                        />
                      </li>
                    );
                  })}
                </ul>
              </details>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function PeriodRow({ lord, dot, age, range, strong = false, running = false, nowLabel }) {
  return (
    <span className="inline-flex w-[calc(100%-1.25rem)] flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 align-top">
      <span className={`flex items-center gap-2 ${strong || running ? 'font-semibold' : ''}`}>
        <span
          className={`inline-block size-2.5 shrink-0 rounded-full ring-1 ring-black/10 ${GRAHA_DOT[dot]}`}
          aria-hidden
        />
        {lord}
        {running && (
          <span className="rounded-full bg-navy px-2 py-0.5 text-[11px] font-semibold text-white">
            {nowLabel}
          </span>
        )}
      </span>
      {age && <span className="font-medium tabular-nums">{age}</span>}
      <span className="w-full text-xs text-muted tabular-nums">{range}</span>
    </span>
  );
}

function Notes({ chart }) {
  const { t } = useTranslation();
  const notes = [
    chart.timeAccuracy === 'unknown' && 'unknownTime',
    chart.uncertain?.lagna && 'lagna',
    chart.uncertain?.moonRashi && 'moonRashi',
    chart.uncertain?.nakshatra && 'nakshatra',
    chart.uncertain?.tithi && 'tithi',
  ].filter(Boolean);
  if (!notes.length) return null;
  return (
    <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100">
      <ul className="space-y-1">
        {notes.map((n) => (
          <li key={n} className="flex gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            {t(`stars.notes.${n}`)}
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function MyStars() {
  const { t, i18n } = useTranslation();
  const { session, refetchSession } = useAuth();
  const qc = useQueryClient();
  const [correcting, setCorrecting] = useState(false);
  const [deletedNote, setDeletedNote] = useState(false);
  const allowed = Boolean(session?.features?.stars);
  const q = useQuery({ queryKey: ['stars'], queryFn: endpoints.stars, enabled: allowed });
  const remove = useMutation({
    mutationFn: endpoints.deleteStars,
    onSuccess: () => {
      setDeletedNote(true);
      qc.invalidateQueries({ queryKey: ['stars'] });
      qc.removeQueries({ queryKey: ['starsGuide'] });
      qc.removeQueries({ queryKey: ['starsCareer'] });
      qc.removeQueries({ queryKey: ['starsJobs'] });
      qc.removeQueries({ queryKey: ['starsJob'] });
      qc.invalidateQueries({ queryKey: ['traitQrs'] }); // deleting the chart cancels its QRs
    },
  });

  const accept = useMutation({
    mutationFn: () => endpoints.acceptStarsTerms(q.data.termsVersion),
    onSuccess: (next) => {
      qc.setQueryData(['stars'], next);
      qc.invalidateQueries({ queryKey: ['growthKeys'] });
      qc.invalidateQueries({ queryKey: ['starsJobs'] });
    },
  });

  if (!allowed || q.error?.code === 'FEATURE_OFF') return <NotFound />;

  const data = q.data;
  const chart = data?.chart;
  const showForm = data && (!chart || correcting);
  const onSaved = (next) => {
    qc.setQueryData(['stars'], next);
    qc.removeQueries({ queryKey: ['starsGuide'] }); // a new chart has no guide yet
    qc.removeQueries({ queryKey: ['starsCareer'] });
    qc.removeQueries({ queryKey: ['starsJobs'] });
    qc.removeQueries({ queryKey: ['starsJob'] });
    qc.invalidateQueries({ queryKey: ['growthKeys'] }); // weak traits change the lessons
    qc.invalidateQueries({ queryKey: ['traitQrs'] }); // QRs of the old chart stop working
    setCorrecting(false);
    setDeletedNote(false);
  };

  return (
    <div className="space-y-4">
      <header>
        <h1 className="flex items-center gap-2 text-2xl font-bold">
          <Sparkles className="size-6 text-accent" aria-hidden /> {t('stars.title')}
        </h1>
        <p className="text-muted">{t('stars.subtitle')}</p>
      </header>

      {session?.features?.starsPreview && (
        <p className="flex items-center gap-2 rounded-2xl bg-chip p-3 text-sm">
          <Eye className="size-4 shrink-0" aria-hidden /> {t('stars.preview')}
        </p>
      )}
      {deletedNote && <p className="rounded-2xl bg-chip p-3 text-sm">{t('stars.actions.deleted')}</p>}

      {q.isPending && <CardSkeleton />}
      {q.error && <ErrorState error={q.error} onRetry={q.refetch} />}

      {showForm && (
        <BirthForm
          termsVersion={data.termsVersion}
          maxEdits={data.maxEdits}
          correcting={Boolean(chart)}
          onSaved={onSaved}
          onError={(e) => e?.code === 'ADULTS_ONLY' && refetchSession()}
          onCancel={chart ? () => setCorrecting(false) : undefined}
        />
      )}

      {chart && !correcting && (
        <>
          {!data.termsAccepted && (
            <Card className="space-y-2 p-4">
              <h2 className="font-semibold">{t('stars.termsUpdated')}</h2>
              <p className="text-sm">{t('stars.terms.feed')}</p>
              <p className="text-sm">{t('stars.terms.jobs')}</p>
              {accept.error && <ErrorState error={accept.error} />}
              <Button loading={accept.isPending} onClick={() => accept.mutate()}>
                {t('stars.termsAccept')}
              </Button>
            </Card>
          )}
          <Notes chart={chart} />
          <Charts chart={chart} />
          <PlanetTable chart={chart} />
          <Panchanga chart={chart} />
          <Dasha chart={chart} />
          <StarsTraits traits={data.traits} />
          <StarsCareer />
          <StarsJobs />
          <StarsQr />
          <StarsGuide />
          <Card className="flex flex-wrap items-center gap-2 p-4">
            <Button variant="secondary" disabled={data.savesLeft < 1} onClick={() => setCorrecting(true)}>
              {data.savesLeft > 0
                ? t('stars.actions.correct', { count: data.savesLeft })
                : t('stars.actions.noCorrections')}
            </Button>
            <Button
              variant="danger"
              loading={remove.isPending}
              onClick={() => window.confirm(t('stars.actions.deleteConfirm')) && remove.mutate()}
            >
              <Trash2 className="size-4" aria-hidden /> {t('stars.actions.delete')}
            </Button>
            <span className="ms-auto text-xs text-muted">
              {t('stars.saved', {
                date: new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' }).format(
                  new Date(chart.savedAt),
                ),
              })}
            </span>
          </Card>
        </>
      )}
    </div>
  );
}
