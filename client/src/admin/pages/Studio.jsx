import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ExternalLink, Info } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { CardSkeleton } from '../../components/ui/Skeleton.jsx';
import { ErrorState } from '../../components/ui/States.jsx';
import { adminApi } from '../api.js';
import { useOptions } from '../ResourceTable.jsx';
import { ErrorText, Panel, Stat, Tabs, fmtDate, fmtNum, fmtUsd, inputCls, useAdminT } from '../ui.jsx';
import { CategoryPicker } from './Reviewers.jsx';
import { Assistant, PasteImport } from './StudioAssistant.jsx';
import { BatchImport } from './StudioBatch.jsx';
import { GenerateTab, SummaryTab, TranslateTab } from './StudioV2.jsx';

// Billing (card) for each AI provider is managed on its own site. LifeLamp never handles card data.
const BILLING_URL = 'https://aistudio.google.com/usage';
const CLAUDE_BILLING_URL = 'https://platform.claude.com/settings/billing';
const linkCls =
  'inline-flex h-9 items-center gap-1 rounded-xl border border-line px-3 text-sm font-semibold hover:bg-subtle';

function Bill() {
  const { t } = useAdminT();
  const q = useQuery({
    queryKey: ['adminStudioCosts'],
    queryFn: adminApi.studioCosts,
    refetchInterval: 30_000,
  });
  if (q.isPending) return <CardSkeleton />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const w = q.data.windows ?? {};
  const tile = (k, label) => (
    <Stat
      label={label}
      value={fmtUsd(w[k]?.cost_usd ?? 0)}
      sub={`${t('studio.billContent', { usd: fmtUsd(w[k]?.content_cost_usd ?? 0) })} · ${fmtNum(w[k]?.calls ?? 0)} calls`}
    />
  );
  return (
    <Panel
      title={t('studio.bill')}
      actions={
        <div className="flex flex-wrap gap-2">
          <a href={CLAUDE_BILLING_URL} target="_blank" rel="noreferrer" className={linkCls}>
            {t('studio.openClaudeBilling')} <ExternalLink className="size-4" aria-hidden />
          </a>
          <a href={BILLING_URL} target="_blank" rel="noreferrer" className={linkCls}>
            {t('studio.openBilling')} <ExternalLink className="size-4" aria-hidden />
          </a>
        </div>
      }
    >
      <div className="grid gap-2 sm:grid-cols-3">
        {tile('today', t('studio.billToday'))}
        {tile('month', t('studio.billMonth'))}
        {tile('last30', t('studio.bill30'))}
      </div>
      {q.data.unpriced_models?.length > 0 && (
        <p className="mt-2 text-sm text-amber-800 dark:text-amber-200">
          {t('studio.unpriced', { models: q.data.unpriced_models.join(', ') })}
        </p>
      )}
      <p className="mt-2 flex items-start gap-1.5 text-xs text-muted">
        <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden /> {t('studio.payNote')}
      </p>
    </Panel>
  );
}

function Chips({ items, value, onChange, label }) {
  const toggle = (v) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {items.map(([v, text]) => (
        <button
          key={v}
          type="button"
          aria-pressed={value.includes(v)}
          onClick={() => toggle(v)}
          className={`min-h-9 rounded-full border px-3 text-sm ${
            value.includes(v) ? 'border-brand-700 bg-brand-700 text-white' : 'border-line hover:bg-subtle'
          }`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

const num = (v, lo, hi) => Math.min(hi, Math.max(lo, Number(v) || lo));

function Generate({ preselect, onStarted }) {
  const { t } = useAdminT();
  const qc = useQueryClient();
  const options = useQuery({
    queryKey: ['adminStudioOptions'],
    queryFn: adminApi.studioOptions,
    staleTime: 60_000,
  });
  const countries = useOptions('countries');
  const [f, setF] = useState({
    categoryIds: [],
    ageGroupIds: null, // null = all active bands
    country: 'GLOBAL',
    language: 'en',
    translateTo: [],
    lessonFrom: 1,
    lessonTo: 1,
    wordsMin: 150,
    wordsMax: 300,
  });
  const [budget, setBudget] = useState('');
  useEffect(() => {
    if (preselect?.length) setF((s) => ({ ...s, categoryIds: preselect }));
  }, [preselect]);
  const set = (k, v) => {
    setF((s) => ({ ...s, [k]: v }));
    plan.reset();
  };
  const bands = options.data?.ageGroups ?? [];
  const params = { ...f, ageGroupIds: f.ageGroupIds ?? bands.map((b) => b.id) };
  const plan = useMutation({
    mutationFn: () => adminApi.studioPlan(params),
    onSuccess: (p) =>
      setBudget(p.estimatedUsd != null ? (Math.ceil(p.estimatedUsd * 150) / 100).toFixed(2) : ''),
  });
  const start = useMutation({
    mutationFn: () => adminApi.studioStart({ ...params, budgetUsd: budget === '' ? null : Number(budget) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['adminStudioJobs'] });
      onStarted();
    },
  });
  if (options.isPending) return <CardSkeleton />;
  if (options.isError) return <ErrorState error={options.error} onRetry={() => options.refetch()} />;
  const languages = options.data.languages ?? [];
  const p = plan.data;
  const steps = p ? p.counts.generations + p.counts.translations : 0;

  return (
    <div className="space-y-4">
      <Panel title={t('studio.step1')}>
        <CategoryPicker
          categories={options.data.categories}
          value={f.categoryIds}
          onChange={(v) => set('categoryIds', v)}
        />
      </Panel>
      <Panel title={t('studio.step2')}>
        <Chips
          label={t('studio.step2')}
          items={bands.map((b) => [b.id, b.key])}
          value={params.ageGroupIds}
          onChange={(v) => set('ageGroupIds', v)}
        />
      </Panel>
      <Panel title={t('studio.step3')}>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="text-sm font-medium">
            {t('studio.country')}
            <select
              className={`${inputCls} mt-1`}
              value={f.country}
              onChange={(e) => set('country', e.target.value)}
            >
              <option value="GLOBAL">{t('studio.global')}</option>
              {(countries.data ?? []).map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm font-medium">
            {t('studio.masterLanguage')}
            <select
              className={`${inputCls} mt-1`}
              value={f.language}
              onChange={(e) => {
                set('language', e.target.value);
                set(
                  'translateTo',
                  f.translateTo.filter((l) => l !== e.target.value),
                );
              }}
            >
              {languages.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.english_name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="mt-1 text-xs text-muted">{t('studio.countryNote')}</p>
        <p className="mb-1 mt-3 text-sm font-medium">{t('studio.translateTo')}</p>
        <Chips
          label={t('studio.translateTo')}
          items={languages.filter((l) => l.code !== f.language).map((l) => [l.code, l.english_name])}
          value={f.translateTo}
          onChange={(v) => set('translateTo', v)}
        />
      </Panel>
      <Panel title={t('studio.step4')}>
        <div className="flex flex-wrap gap-3">
          {[
            ['lessonFrom', 1, 100],
            ['lessonTo', 1, 100],
            ['wordsMin', 80, 800],
            ['wordsMax', 80, 800],
          ].map(([k, lo, hi]) => (
            <label key={k} className="text-xs text-muted">
              {t(`studio.${k}`)}
              <input
                type="number"
                min={lo}
                max={hi}
                className={`${inputCls} mt-0.5 w-28`}
                value={f[k]}
                onChange={(e) => set(k, num(e.target.value, lo, hi))}
              />
            </label>
          ))}
        </div>
        <div className="mt-4">
          <Button
            variant="secondary"
            onClick={() => plan.mutate()}
            loading={plan.isPending}
            disabled={!f.categoryIds.length || !params.ageGroupIds.length}
          >
            {t('studio.preview')}
          </Button>
        </div>
        <ErrorText error={plan.error} />
      </Panel>

      {p && (
        <Panel title={t('studio.planTitle')}>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
            <Stat label={t('studio.planGenerations')} value={fmtNum(p.counts.generations)} />
            <Stat label={t('studio.planTranslations')} value={fmtNum(p.counts.translations)} />
            <Stat label={t('studio.planExisting')} value={fmtNum(p.counts.existing)} />
            <Stat label={t('studio.planCountryOnly')} value={fmtNum(p.counts.countryOnlySkipped)} />
            {p.counts.beyondPlanSkipped > 0 && (
              <Stat label={t('studio.planBeyondPlan')} value={fmtNum(p.counts.beyondPlanSkipped)} />
            )}
            <Stat
              label={t('studio.planCost')}
              value={p.estimatedUsd == null ? t('studio.noPrice') : fmtUsd(p.estimatedUsd)}
            />
            <Stat label={t('studio.planTime')} value={t('studio.minutes', { n: p.estimatedMinutes })} />
          </div>
          {steps === 0 ? (
            <p className="mt-3 text-sm">{t('studio.nothing')}</p>
          ) : steps > p.maxSteps ? (
            <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">
              {t('studio.tooBig', { n: steps, max: p.maxSteps })}
            </p>
          ) : (
            <div className="mt-4 space-y-3">
              <details>
                <summary className="cursor-pointer text-sm font-medium">{t('studio.sample')}</summary>
                <ul className="mt-1 max-h-48 overflow-y-auto text-xs text-muted">
                  {p.sample.map((s, i) => (
                    <li key={i}>
                      {s.type === 'generate' ? '✎' : '⇄'} {s.label} · {s.language}
                    </li>
                  ))}
                </ul>
              </details>
              <label className="block max-w-xs text-sm font-medium">
                {t('studio.budget')}
                <input
                  type="number"
                  min={0.01}
                  step={0.01}
                  className={`${inputCls} mt-1`}
                  value={budget}
                  onChange={(e) => setBudget(e.target.value)}
                />
              </label>
              <p className="text-xs text-muted">{t('studio.draftsNote')}</p>
              <Button
                loading={start.isPending}
                onClick={() =>
                  window.confirm(
                    t('studio.confirmStart', {
                      n: steps,
                      usd: p.estimatedUsd == null ? '?' : p.estimatedUsd,
                      cap: budget || '—',
                    }),
                  ) && start.mutate()
                }
              >
                {t('studio.start')}
              </Button>
              <ErrorText error={start.error} />
            </div>
          )}
        </Panel>
      )}
    </div>
  );
}

const STATUS_TONE = {
  running: 'bg-brand-50 text-brand-800 dark:bg-brand-800/30 dark:text-brand-100',
  queued: 'bg-subtle',
  done: 'bg-subtle',
  cancelled: 'bg-amber-100 text-amber-950 dark:bg-amber-950/50 dark:text-amber-100',
  failed: 'bg-red-100 text-red-900 dark:bg-red-950/50 dark:text-red-100',
};

export function Jobs() {
  const { t } = useAdminT();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['adminStudioJobs'],
    queryFn: adminApi.studioJobs,
    // Poll only while something is running (progress bar).
    refetchInterval: (query) =>
      query.state.data?.jobs?.some((j) => ['queued', 'running'].includes(j.status)) ? 3000 : false,
  });
  const cancel = useMutation({
    mutationFn: adminApi.studioCancel,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['adminStudioJobs'] }),
  });
  if (q.isPending) return <CardSkeleton />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data.jobs.length) return <p className="text-sm text-muted">{t('studio.noJobs')}</p>;
  return (
    <ul className="space-y-3">
      {q.data.jobs.map((j) => {
        const pct = j.total ? Math.round((j.done / j.total) * 100) : 0;
        const active = ['queued', 'running'].includes(j.status);
        const p = j.params ?? {};
        return (
          <li
            key={j.id}
            className="rounded-2xl bg-card shadow-card dark:shadow-none dark:ring-1 dark:ring-line p-4"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_TONE[j.status] ?? ''}`}
              >
                {t(`studio.status.${j.status}`)}
              </span>
              <span className="text-sm text-muted">
                {fmtDate(j.created_at)}{' '}
                {j.creator?.pi_username && `· ${t('studio.by', { name: j.creator.pi_username })}`}
              </span>
              <span className="text-xs text-muted">
                {p.language}
                {p.translateTo?.length ? ` → ${p.translateTo.join(', ')}` : ''} · L{p.lessonFrom}–{p.lessonTo}{' '}
                · {p.wordsMin}–{p.wordsMax} words · {p.country}
              </span>
              {active && (
                <Button
                  size="sm"
                  variant="danger"
                  className="ms-auto"
                  loading={cancel.isPending && cancel.variables === j.id}
                  onClick={() => cancel.mutate(j.id)}
                >
                  {t('studio.cancel')}
                </Button>
              )}
            </div>
            <div
              className="mt-3 h-3 overflow-hidden rounded-full bg-subtle"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={j.total}
              aria-valuenow={j.done}
              aria-label={t('studio.progress', { done: j.done, total: j.total })}
            >
              <div
                className="h-3 rounded-full bg-brand-600 transition-[width] duration-500"
                style={{ width: `${pct}%` }}
              />
            </div>
            <p className="mt-1 text-sm tabular-nums">
              {t('studio.progress', { done: j.done, total: j.total })} ({pct}%) ·{' '}
              {t('studio.created', { n: j.created_count })} ·{' '}
              {t('studio.translated', { n: j.translated_count })} ·{' '}
              {t('studio.skipped', { n: j.skipped_count })} · {t('studio.failedN', { n: j.failed_count })}
            </p>
            <p className="text-sm tabular-nums text-muted">
              {t('studio.cost', {
                usd: fmtUsd(j.cost_usd),
                est: j.est_cost_usd == null ? '?' : fmtUsd(j.est_cost_usd),
                cap: j.budget_usd == null ? '—' : fmtUsd(j.budget_usd),
              })}
            </p>
            {j.current_item && active && (
              <p className="text-sm">{t('studio.now', { item: j.current_item })}</p>
            )}
            {j.error === 'BUDGET_REACHED' ? (
              <p className="text-sm text-amber-800 dark:text-amber-200">{t('studio.budgetReached')}</p>
            ) : (
              j.error && <p className="text-sm text-red-700 dark:text-red-300">{j.error}</p>
            )}
            {j.created_count + j.translated_count > 0 && (
              <Link
                to={`/admin/articles?job=${j.id}`}
                className="mt-2 inline-block text-sm font-semibold underline"
              >
                {t('studio.reviewDrafts')}
              </Link>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Content studio (admin): Generate (one English article per catalog title), Translate, Summary, the AI assistant,
 * paste & import, and the legacy topic × age-band generator (kept for categories made with the assistant).
 */
export default function Studio() {
  const { t } = useAdminT();
  const [tab, setTab] = useState('generate');
  const [legacyTab, setLegacyTab] = useState('generate');
  const [preselect, setPreselect] = useState(null);
  // The assistant creates app categories (not catalog titles): those use the legacy topic × band generator.
  const generateFor = (categoryIds) => {
    setPreselect(categoryIds);
    setLegacyTab('generate');
    setTab('legacy');
  };
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">{t('nav.studio')}</h1>
      <Bill />
      <Tabs
        label={t('nav.studio')}
        value={tab}
        onChange={setTab}
        tabs={['generate', 'translate', 'summary', 'assistant', 'import', 'legacy'].map((k) => [
          k,
          t(`studio.tabs.${k}`),
        ])}
      />
      {tab === 'generate' && <GenerateTab />}
      {tab === 'translate' && <TranslateTab />}
      {tab === 'summary' && <SummaryTab />}
      {/* Kept mounted so the conversation survives switching tabs. */}
      <div hidden={tab !== 'assistant'}>
        <Assistant onGenerate={generateFor} />
      </div>
      {tab === 'import' && <PasteImport onGenerate={generateFor} />}
      {tab === 'legacy' && (
        <div className="space-y-3">
          <p className="text-sm text-muted">{t('studio.legacyNote')}</p>
          <Tabs
            label={t('studio.tabs.legacy')}
            value={legacyTab}
            onChange={setLegacyTab}
            tabs={['generate', 'batch', 'jobs'].map((k) => [k, t(`studio.legacyTabs.${k}`)])}
          />
          {legacyTab === 'generate' && (
            <Generate preselect={preselect} onStarted={() => setLegacyTab('jobs')} />
          )}
          {legacyTab === 'batch' && <BatchImport onStarted={() => setLegacyTab('jobs')} />}
          {legacyTab === 'jobs' && <Jobs />}
        </div>
      )}
    </div>
  );
}
