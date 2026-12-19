// My Stars: job matching (rules only, free). Pick any job from the dropdown: three separate bars show how well it
// fits the chart traits, the 10 career methods and the real-life traits the chat noticed, then a weighted total.
// "Prepare me for this job" feeds lessons for its gaps; the best jobs' gaps feed a few lessons automatically.
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Briefcase, Check, Info, Target } from 'lucide-react';
import { endpoints } from '../../api/endpoints.js';
import { Button } from '../ui/Button.jsx';
import { Card } from '../ui/Card.jsx';
import { CardSkeleton } from '../ui/Skeleton.jsx';
import { ErrorState } from '../ui/States.jsx';
import { Rating } from './StarsTraits.jsx';
import { LifeTraitText } from './LifeTraitText.jsx';

// One colour per part (same in the list and the detail), the total in the brand navy.
export const PART_COLOR = {
  traits: 'bg-violet-600 dark:bg-violet-300',
  methods: 'bg-amber-500 dark:bg-amber-300',
  life: 'bg-emerald-600 dark:bg-emerald-300',
  total: 'bg-brand-700 dark:bg-brand-200',
};
const PARTS = ['traits', 'methods', 'life'];

const label = (labels, lang) => labels?.[lang] ?? labels?.en ?? '';

function PartBar({ part, value, note }) {
  const { t } = useTranslation();
  const name = t(`stars.jobs.part.${part}`);
  return (
    <div>
      <div className="mb-1 flex justify-between gap-2 text-sm">
        <span className="flex items-center gap-1.5">
          <span className={`size-2.5 rounded-full ${PART_COLOR[part]}`} aria-hidden />
          <span className={part === 'total' ? 'font-semibold' : ''}>{name}</span>
        </span>
        <span className="font-semibold tabular-nums">{value === null ? t('stars.jobs.noData') : `${value}%`}</span>
      </div>
      <div
        className={`${part === 'total' ? 'h-3' : 'h-2.5'} overflow-hidden rounded-full bg-chip`}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value ?? undefined}
        aria-valuetext={value === null ? t('stars.jobs.noData') : `${value}%`}
        aria-label={name}
      >
        {value !== null && (
          <div className={`h-full rounded-full ${PART_COLOR[part]}`} style={{ width: `${Math.max(value, 2)}%` }} />
        )}
      </div>
      {note && <p className="mt-1 text-xs text-muted">{note}</p>}
    </div>
  );
}

function Detail({ jobKey, target, onTarget, targetPending }) {
  const { t, i18n } = useTranslation();
  const q = useQuery({
    queryKey: ['starsJob', jobKey],
    queryFn: () => endpoints.starsJob(jobKey),
    enabled: Boolean(jobKey),
  });
  if (q.isPending) return <CardSkeleton />;
  if (q.error) return <ErrorState error={q.error} onRetry={q.refetch} />;
  const m = q.data.match;
  const { traits, methods, life } = m.parts;
  const isTarget = target === m.key;
  const weights = Object.fromEntries(Object.entries(m.weights).map(([k, v]) => [k, Math.round(v * 100)]));
  return (
    <div className="space-y-4">
      <div className="space-y-3 rounded-2xl border border-line p-3">
        <PartBar part="traits" value={traits.score} />
        <PartBar
          part="methods"
          value={methods.score}
          note={
            methods.available ? t('stars.jobs.methodsCount', { n: methods.matched, of: methods.available }) : null
          }
        />
        <PartBar part="life" value={life.score} note={life.score === null ? t('stars.jobs.lifeNone') : null} />
        <PartBar part="total" value={m.total} note={t('stars.jobs.weights', weights)} />
      </div>

      <section>
        <h4 className="mb-1 text-sm font-semibold">{t('stars.jobs.traitsTitle')}</h4>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-start text-xs text-muted">
              <th className="py-1 text-start font-medium">{t('stars.traits.colTrait')}</th>
              <th className="py-1 text-start font-medium">{t('stars.jobs.need')}</th>
              <th className="py-1 text-start font-medium">{t('stars.jobs.yours')}</th>
            </tr>
          </thead>
          <tbody>
            {traits.rows.map((r) => (
              <tr key={r.trait} className="border-t border-line">
                <td className="py-1.5 pe-2">
                  {t(`stars.traits.name.${r.trait}`)}
                  {r.gap && (
                    <span className="ms-1.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-900 dark:bg-amber-900/40 dark:text-amber-100">
                      {t('stars.jobs.gap')}
                    </span>
                  )}
                </td>
                <td className="py-1.5 pe-2 text-xs text-muted">{t(`stars.jobs.weight.${r.weight}`)}</td>
                <td className="py-1.5">
                  <Rating value={r.rating} tendency={r.tendency} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {methods.available > 0 && (
        <section>
          <h4 className="mb-1 text-sm font-semibold">{t('stars.jobs.methodsTitle')}</h4>
          <ul className="space-y-1 text-sm">
            {methods.rows.map((r) => (
              <li key={r.key} className="flex items-start gap-2">
                <span
                  className={`mt-1.5 size-2 shrink-0 rounded-full ${r.match ? PART_COLOR.methods : 'bg-line'}`}
                  aria-hidden
                />
                <span className={r.match ? '' : 'text-muted'}>
                  {t(`stars.career.method.${r.key}.name`)} · {t(`stars.graha.${r.graha}`)}
                  {r.match > 0 &&
                    ` → ${r.fields.map((f) => t(`stars.career.field.${f}`)).join(', ')}${
                      r.match < 1 ? ` (${t('stars.jobs.secondary')})` : ''
                    }`}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {life.rows.length > 0 && (
        <section>
          <h4 className="mb-1 text-sm font-semibold">{t('stars.jobs.lifeTitle')}</h4>
          <ul className="flex flex-wrap gap-1.5">
            {life.rows.map((r) => (
              <li
                key={r.trait}
                className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                  r.value > 0
                    ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100'
                    : 'bg-rose-100 text-rose-900 dark:bg-rose-900/40 dark:text-rose-100'
                }`}
              >
                <LifeTraitText trait={r.trait} kind={r.kind} value={r.value} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant={isTarget ? 'secondary' : 'primary'}
          loading={targetPending}
          onClick={() => onTarget(isTarget ? null : m.key)}
        >
          {isTarget ? <Check className="size-4" aria-hidden /> : <Target className="size-4" aria-hidden />}
          {isTarget ? t('stars.jobs.preparing') : t('stars.jobs.prepare')}
        </Button>
        <p className="text-xs text-muted">
          {isTarget
            ? t('stars.jobs.preparingHelp', { name: label(m.labels, i18n.language) })
            : t('stars.jobs.prepareHelp')}
        </p>
      </div>
    </div>
  );
}

export function StarsJobs() {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const lang = i18n.language;
  const q = useQuery({ queryKey: ['starsJobs'], queryFn: endpoints.starsJobs });
  const [picked, setPicked] = useState(null);
  const target = useMutation({
    mutationFn: (jobKey) => endpoints.setStarsJobTarget(jobKey),
    onSuccess: (next) => {
      qc.setQueryData(['starsJobs'], next);
      qc.invalidateQueries({ queryKey: ['starsJob'] });
      qc.invalidateQueries({ queryKey: ['growthKeys'] });
    },
  });
  const data = q.data?.jobs;
  const sorted = useMemo(
    () =>
      (data?.all ?? [])
        .slice()
        .sort((a, b) => label(a.labels, lang).localeCompare(label(b.labels, lang), lang)),
    [data, lang],
  );
  if (q.isPending) return <CardSkeleton />;
  if (q.error) return <ErrorState error={q.error} onRetry={q.refetch} />;
  if (!data) return null;
  const selected = picked ?? data.target ?? data.top[0]?.key ?? null;

  return (
    <Card className="space-y-4 p-4">
      <header className="space-y-1">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <Briefcase className="size-5 text-accent" aria-hidden /> {t('stars.jobs.title')}
        </h2>
        <p className="text-sm text-muted">{t('stars.jobs.intro')}</p>
      </header>

      {data.lifeTraits === 0 && (
        <p className="flex items-start gap-2 rounded-2xl bg-chip p-3 text-sm">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            {t('stars.jobs.lifeHint')}{' '}
            <Link to="/chat" className="font-semibold underline">
              {t('stars.jobs.lifeHintLink')}
            </Link>
          </span>
        </p>
      )}

      <section>
        <label htmlFor="jobs-select" className="mb-1 block text-sm font-semibold">
          {t('stars.jobs.pick')}
        </label>
        <select
          id="jobs-select"
          className="w-full rounded-[10px] border border-line bg-card px-3 py-2"
          value={selected ?? ''}
          onChange={(e) => setPicked(e.target.value)}
        >
          {sorted.map((j) => (
            <option key={j.key} value={j.key}>
              {label(j.labels, lang)}
              {j.key === data.target ? ` ★` : ''}
            </option>
          ))}
        </select>
      </section>

      {selected && (
        <Detail
          jobKey={selected}
          target={data.target}
          onTarget={(k) => target.mutate(k)}
          targetPending={target.isPending}
        />
      )}
      {target.error && <ErrorState error={target.error} />}

      <section>
        <h3 className="mb-2 font-semibold">{t('stars.jobs.topTitle')}</h3>
        <ol className="space-y-1">
          {data.top.map((j, i) => (
            <li key={j.key}>
              <button
                type="button"
                onClick={() => setPicked(j.key)}
                aria-pressed={selected === j.key}
                className={`flex w-full items-center gap-3 rounded-xl px-2 py-2 text-start text-sm hover:bg-subtle ${
                  selected === j.key ? 'bg-subtle' : ''
                }`}
              >
                <span className="w-5 text-muted tabular-nums">{i + 1}.</span>
                <span className="min-w-0 flex-1 truncate font-medium">{label(j.labels, lang)}</span>
                <span className="flex items-center gap-1" aria-hidden>
                  {PARTS.map((p) => (
                    <span key={p} className="h-1.5 w-8 overflow-hidden rounded-full bg-chip">
                      {j.parts[p] !== null && (
                        <span className={`block h-full ${PART_COLOR[p]}`} style={{ width: `${j.parts[p]}%` }} />
                      )}
                    </span>
                  ))}
                </span>
                <span className="w-10 text-end font-semibold tabular-nums">{j.total ?? '–'}%</span>
              </button>
            </li>
          ))}
        </ol>
      </section>

      <section>
        <h3 className="mb-1 font-semibold">{t('stars.jobs.lessonsTitle')}</h3>
        {data.lessons.length ? (
          <ul className="flex flex-wrap gap-1.5">
            {data.lessons.map((l) => (
              <li key={l.topicKey} className="rounded-full bg-chip px-2.5 py-0.5 text-xs font-semibold">
                {label(l.labels, lang)}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">{data.feed ? t('stars.jobs.lessonsNone') : t('stars.jobs.lessonsTerms')}</p>
        )}
        <p className="mt-1 text-xs text-muted">
          {t('stars.jobs.lessonsHelp', data.limits)}{' '}
          <Link to="/privacy" className="underline">
            {t('stars.traits.lessonsLink')}
          </Link>
        </p>
      </section>

      <p className="rounded-2xl bg-chip p-3 text-xs">{t('stars.jobs.note')}</p>
    </Card>
  );
}
