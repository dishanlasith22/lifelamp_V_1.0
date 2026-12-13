import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '../../components/ui/Button.jsx';
import { adminApi } from '../api.js';
import { ErrorText, Panel, Stat, fmtNum, fmtUsd, inputCls, useAdminT } from '../ui.jsx';

const EXAMPLE = {
  defaults: { language: 'en', translateTo: ['si', 'ta'], lessons: [1, 2], words: [150, 300] },
  requests: [
    { note: 'Money basics for young adults', category: 'financial_literacy', ageBands: ['18-22', '23-27'] },
    { category: 'vehicles', topics: ['motorcycle_care'], ageBands: 'all', lessons: 1 },
  ],
};

const MAX_FILE_BYTES = 512 * 1024;

/** Parse pasted text as JSON; returns { spec } or { error }. */
export function parseBatchText(text) {
  try {
    return { spec: JSON.parse(text) };
  } catch (err) {
    return { error: err.message };
  }
}

/** JSON batch (admin): many generation requests at once, each becomes a queued job. */
export function BatchImport({ onStarted }) {
  const { t } = useAdminT();
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [jsonError, setJsonError] = useState(null);
  const check = useMutation({ mutationFn: adminApi.studioBatchPreview });
  const start = useMutation({
    mutationFn: adminApi.studioBatchStart,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['adminStudioJobs'] });
      onStarted();
    },
  });
  const change = (v) => {
    setText(v);
    setJsonError(null);
    check.reset();
    start.reset();
  };
  const run = (fn) => {
    const r = parseBatchText(text);
    if (r.error) return setJsonError(r.error);
    fn(r.spec);
  };
  const onFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) return setJsonError('file larger than 512 KB');
    change(await file.text());
  };

  // A rejected start returns the checked batch too (per-request errors).
  const b = check.data ?? (start.error?.details?.requests ? start.error.details : null);
  const jobs = b ? b.requests.filter((r) => r.counts && r.counts.generations + r.counts.translations) : [];

  return (
    <div className="space-y-4">
      <Panel title={t('studio.tabs.batch')}>
        <p className="text-sm text-muted">{t('studio.batch.intro')}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <label className="inline-flex h-9 cursor-pointer items-center rounded-xl border border-line px-3 text-sm font-semibold hover:bg-subtle">
            {t('studio.batch.upload')}
            <input type="file" accept=".json,application/json" className="sr-only" onChange={onFile} />
          </label>
          <Button variant="secondary" size="sm" onClick={() => change(JSON.stringify(EXAMPLE, null, 2))}>
            {t('studio.batch.template')}
          </Button>
        </div>
        <label className="mt-3 block text-sm font-medium">
          JSON
          <textarea
            className={`${inputCls} mt-1 h-64 font-mono text-xs`}
            dir="ltr"
            spellCheck={false}
            value={text}
            onChange={(e) => change(e.target.value)}
          />
        </label>
        {jsonError && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            {t('studio.batch.badJson', { msg: jsonError })}
          </p>
        )}
        <details className="mt-2 text-xs text-muted">
          <summary className="cursor-pointer font-medium">{t('studio.batch.format')}</summary>
          <pre className="mt-1 overflow-x-auto whitespace-pre-wrap" dir="ltr">
            {`{ "defaults": { ...any request field },
  "requests": [ {
    "category": "key" | "categories": ["key", ...],
    "topics": ["topic_key", ...]        (optional, default: all in the categories)
    "ageBands": "all" | ["18-22", ...]  (default: all)
    "country": "GLOBAL" | "LK" ...      (default: GLOBAL)
    "language": "en", "translateTo": ["si", "ta"] | "none"
    "lessons": 1 | [1, 3], "words": [150, 300]
    "budgetUsd": 0.5, "note": "label"
  } ] }`}
          </pre>
        </details>
        <div className="mt-3">
          <Button
            variant="secondary"
            loading={check.isPending}
            disabled={!text.trim()}
            onClick={() => run((spec) => check.mutate(spec))}
          >
            {t('studio.batch.check')}
          </Button>
        </div>
        <ErrorText error={check.error} />
      </Panel>

      {b && (
        <Panel title={t('studio.planTitle')}>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
            <Stat label={t('studio.batch.requests')} value={fmtNum(b.totals.requests)} />
            <Stat label={t('studio.batch.steps')} value={fmtNum(b.totals.steps)} />
            <Stat
              label={t('studio.planCost')}
              value={b.totals.estimatedUsd == null ? t('studio.noPrice') : fmtUsd(b.totals.estimatedUsd)}
            />
          </div>
          <ol className="mt-3 space-y-2">
            {b.requests.map((r) => (
              <li key={r.index} className="rounded-xl border border-line p-3 text-sm">
                <p className="font-medium">
                  {t('studio.batch.request', { n: r.index + 1 })}: {r.label}
                </p>
                {r.counts && (
                  <p className="text-muted tabular-nums">
                    {t('studio.batch.gen', { n: r.counts.generations })} ·{' '}
                    {t('studio.batch.tr', { n: r.counts.translations })} ·{' '}
                    {t('studio.batch.existing', { n: r.counts.existing })}
                    {r.estimatedUsd != null && ` · ${fmtUsd(r.estimatedUsd)}`}
                  </p>
                )}
                {r.errors.map((e, i) => (
                  <p key={`e${i}`} className="text-red-700 dark:text-red-300">
                    {e}
                  </p>
                ))}
                {r.warnings.map((w, i) => (
                  <p key={`w${i}`} className="text-amber-800 dark:text-amber-200">
                    {w}
                  </p>
                ))}
              </li>
            ))}
          </ol>
          {b.totals.errors > 0 ? (
            <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">
              {t('studio.batch.hasErrors')}
            </p>
          ) : b.totals.steps > b.totals.maxSteps ? (
            <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">
              {t('studio.batch.tooBig', { max: b.totals.maxSteps })}
            </p>
          ) : b.totals.steps === 0 ? (
            <p className="mt-3 text-sm">{t('studio.nothing')}</p>
          ) : (
            <div className="mt-4 space-y-2">
              <p className="text-xs text-muted">{t('studio.draftsNote')}</p>
              <Button
                loading={start.isPending}
                onClick={() =>
                  window.confirm(
                    t('studio.batch.confirm', {
                      jobs: jobs.length,
                      n: b.totals.steps,
                      usd: b.totals.estimatedUsd == null ? '?' : b.totals.estimatedUsd,
                    }),
                  ) && run((spec) => start.mutate(spec))
                }
              >
                {t('studio.batch.start', { n: jobs.length })}
              </Button>
              <ErrorText error={start.error} />
            </div>
          )}
        </Panel>
      )}
    </div>
  );
}
