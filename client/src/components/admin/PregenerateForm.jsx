import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { endpoints } from '../../api/endpoints.js';
import { pickLabel } from '../../lib/languages.js';
import { Card } from '../ui/Card.jsx';
import { Button } from '../ui/Button.jsx';
import { ErrorState } from '../ui/States.jsx';

/** Admin: pre-generate lesson drafts for a category × age bands × language, with a cost preview first. */
export function PregenerateForm() {
  const { t, i18n } = useTranslation();
  const options = useQuery({
    queryKey: ['adminOptions'],
    queryFn: endpoints.adminOptions,
    staleTime: 10 * 60_000,
  });
  const status = useQuery({
    queryKey: ['pregenStatus'],
    queryFn: endpoints.adminPregenStatus,
    refetchInterval: 10_000,
  });
  const [form, setForm] = useState({
    categoryKey: '',
    ageGroupIds: [],
    language: 'en',
    lessonIndex: 1,
    max: 10,
  });
  const [plan, setPlan] = useState(null);
  const run = useMutation({
    mutationFn: (dryRun) => endpoints.adminPregenerate({ ...form, dryRun }),
    onSuccess: (r) => setPlan(r),
  });
  if (options.isError) return <ErrorState error={options.error} onRetry={() => options.refetch()} />;
  const o = options.data ?? { categories: [], ageGroups: [], languages: [] };
  const set = (k, v) => {
    setForm((f) => ({ ...f, [k]: v }));
    setPlan(null);
  };

  return (
    <Card className="space-y-4 p-4">
      <p className="text-sm text-muted">{t('admin.pregen.intro')}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>
          <span className="mb-1 block text-sm font-medium">{t('admin.pregen.category')}</span>
          <select
            value={form.categoryKey}
            onChange={(e) => set('categoryKey', e.target.value)}
            className="h-10 w-full rounded-xl border border-line bg-card px-2"
          >
            <option value="">—</option>
            {o.categories.map((c) => (
              <option key={c.key} value={c.key}>
                {pickLabel(c.labels, i18n.language)}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="mb-1 block text-sm font-medium">{t('admin.pregen.language')}</span>
          <select
            value={form.language}
            onChange={(e) => set('language', e.target.value)}
            className="h-10 w-full rounded-xl border border-line bg-card px-2"
          >
            {o.languages.map((l) => (
              <option key={l.code} value={l.code}>
                {l.english_name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="mb-1 block text-sm font-medium">{t('admin.pregen.lesson')}</span>
          <input
            type="number"
            min={1}
            max={12}
            value={form.lessonIndex}
            onChange={(e) => set('lessonIndex', Number(e.target.value))}
            className="h-10 w-full rounded-xl border border-line bg-card px-3"
          />
        </label>
        <label>
          <span className="mb-1 block text-sm font-medium">{t('admin.pregen.max')}</span>
          <input
            type="number"
            min={1}
            max={30}
            value={form.max}
            onChange={(e) => set('max', Number(e.target.value))}
            className="h-10 w-full rounded-xl border border-line bg-card px-3"
          />
        </label>
      </div>
      <fieldset>
        <legend className="mb-1 text-sm font-medium">{t('admin.pregen.bands')}</legend>
        <div className="flex flex-wrap gap-2">
          {o.ageGroups.map((b) => {
            const on = form.ageGroupIds.includes(b.id);
            return (
              <label
                key={b.id}
                className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-sm ${on ? 'border-brand-700 bg-brand-50 dark:bg-brand-800/30' : 'border-line'}`}
              >
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() =>
                    set(
                      'ageGroupIds',
                      on ? form.ageGroupIds.filter((x) => x !== b.id) : [...form.ageGroupIds, b.id],
                    )
                  }
                  className="accent-brand-700"
                />
                {b.key}
              </label>
            );
          })}
        </div>
        {form.ageGroupIds.length === 0 && (
          <p className="mt-1 text-xs text-muted">{t('admin.pregen.allBands')}</p>
        )}
      </fieldset>

      <div className="flex flex-wrap gap-2">
        <Button
          variant="soft"
          disabled={!form.categoryKey}
          onClick={() => run.mutate(true)}
          loading={run.isPending && run.variables === true}
        >
          {t('admin.pregen.preview')}
        </Button>
        <Button
          disabled={!plan || plan.started || plan.planned === 0 || status.data?.running}
          onClick={() => run.mutate(false)}
          loading={run.isPending && run.variables === false}
        >
          {t('admin.pregen.start')}
        </Button>
      </div>
      {run.isError && (
        <p role="alert" className="text-sm text-red-700">
          {run.error.message}
        </p>
      )}
      {status.data?.running && (
        <p className="text-sm font-semibold" role="status">
          {t('admin.pregen.running')}
        </p>
      )}
      {plan && (
        <div className="rounded-xl bg-subtle p-3 text-sm" role="status">
          {plan.planned === 0 ? (
            t('admin.pregen.nothing')
          ) : (
            <>
              <p className="font-semibold">
                {t('admin.pregen.planned', {
                  count: plan.planned,
                  gen: plan.generations,
                  tr: plan.translations,
                })}
              </p>
              <p>
                {plan.estimatedUsd == null
                  ? t('admin.pregen.noPricing')
                  : t('admin.pregen.cost', { usd: plan.estimatedUsd })}
              </p>
              {plan.started && (
                <p className="mt-1 font-semibold text-brand-700 dark:text-brand-200">
                  {t('admin.pregen.started')}
                </p>
              )}
              <ul className="mt-2 max-h-40 overflow-y-auto text-xs text-muted">
                {plan.items.map((it, i) => (
                  <li key={i}>
                    {it.topicKey} · {it.band}
                    {it.translate ? ' · translate' : ''}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </Card>
  );
}
