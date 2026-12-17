// Content studio v2: one English article per catalog title (Generate), translations (Translate), and a
// Summary dashboard. Jobs run on the server (studioWorker.js) and are stored in the database, so closing the
// browser loses nothing: this page only starts, controls and watches them.
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, FileUp, ListPlus, Pause, Play, RotateCcw, Square } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { CardSkeleton } from '../../components/ui/Skeleton.jsx';
import { ErrorState } from '../../components/ui/States.jsx';
import { Markdown } from '../../lib/markdown.jsx';
import { adminApi } from '../api.js';
import { Dialog, ErrorText, Panel, Stat, fmtDate, fmtNum, fmtUsd, inputCls, useAdminT } from '../ui.jsx';

const ACTIVE = ['queued', 'running'];
const clampInt = (v, lo, hi, d) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};

function useOptions() {
  return useQuery({ queryKey: ['s2Options'], queryFn: adminApi.s2Options, staleTime: 30_000 });
}

function invalidateAll(qc) {
  for (const k of ['s2Options', 's2Subs', 's2Titles', 's2Translatable', 's2Jobs', 's2Dashboard'])
    qc.invalidateQueries({ queryKey: [k] });
}

// ---------------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------------
function Check({ checked, onChange, label, children, className = '', disabled = false }) {
  return (
    <label
      className={`flex min-h-10 items-start gap-2 rounded-lg px-2 py-1.5 ${disabled ? 'opacity-70' : 'cursor-pointer hover:bg-subtle'} ${className}`}
    >
      <input
        type="checkbox"
        className="mt-1 size-4 shrink-0 accent-brand-700"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        aria-label={label}
      />
      <span className="min-w-0 flex-1 text-sm">{children}</span>
    </label>
  );
}

function FilterChips({ value, onChange, items, label }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
      {items.map(([k, text]) => (
        <button
          key={k}
          type="button"
          role="radio"
          aria-checked={value === k}
          onClick={() => onChange(k)}
          className={`min-h-9 rounded-full border px-3 text-sm ${
            value === k ? 'border-brand-700 bg-brand-700 text-white' : 'border-line hover:bg-subtle'
          }`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

function CategorySelect({ categories, value, onChange }) {
  const { t } = useAdminT();
  return (
    <label className="block text-sm font-medium">
      {t('studio2.category')}
      <select className={`${inputCls} mt-1`} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{t('studio2.pickCategory')}</option>
        {categories.map((c) => (
          <option key={c.id} value={c.id}>
            {c.code} · {c.name_en} — {fmtNum(c.done)}/{fmtNum(c.titles)}
          </option>
        ))}
      </select>
    </label>
  );
}

function SubList({ subs, selected, onChange, render, action }) {
  const { t } = useAdminT();
  const all = subs.length > 0 && subs.every((s) => selected.includes(s.id));
  return (
    <div>
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <Check
          checked={all}
          onChange={(v) => onChange(v ? subs.map((s) => s.id) : [])}
          label={t('studio2.allSubs')}
          className="font-medium"
        >
          {t('studio2.allSubs')} ({subs.length})
        </Check>
      </div>
      <div className="max-h-80 overflow-y-auto rounded-xl border border-line">
        {subs.map((s) => (
          <div key={s.id} className="flex items-start border-b border-line/60 last:border-b-0">
            <Check
              checked={selected.includes(s.id)}
              onChange={(v) => onChange(v ? [...selected, s.id] : selected.filter((x) => x !== s.id))}
              label={`${s.code} ${s.name_en}`}
              className="min-w-0 flex-1"
            >
              <span className="font-medium">
                {s.code} {s.name_en}
              </span>
              {s.sensitive && (
                <span className="ms-1 rounded bg-amber-100 px-1 text-xs text-amber-950 dark:bg-amber-950/50 dark:text-amber-100">
                  {t('studio2.sensitive')}
                </span>
              )}
              <span className="block text-xs tabular-nums text-muted">{render(s)}</span>
            </Check>
            {action?.(s)}
          </div>
        ))}
      </div>
    </div>
  );
}

/** List with "select first N" / select all / clear. Rows are { id, label, sub, badge, selectable }. */
function PickList({ rows, selected, setSelected, isPending, truncated }) {
  const { t } = useAdminT();
  const [firstN, setFirstN] = useState(150);
  const [shown, setShown] = useState(300);
  useEffect(() => setShown(300), [rows]);
  const sel = new Set(selected);
  const pickable = rows.filter((r) => r.selectable !== false);
  const toggle = (id, v) => setSelected(v ? [...selected, id] : selected.filter((x) => x !== id));
  if (isPending) return <CardSkeleton />;
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-end gap-2">
        <label className="text-sm font-medium">
          {t('studio2.firstN')}
          <input
            type="number"
            min={1}
            max={2000}
            className={`${inputCls} mt-1 w-28`}
            value={firstN}
            onChange={(e) => setFirstN(e.target.value)}
          />
        </label>
        <Button
          size="sm"
          variant="soft"
          onClick={() => setSelected(pickable.slice(0, clampInt(firstN, 1, 2000, 150)).map((r) => r.id))}
          disabled={!pickable.length}
        >
          {t('studio2.selectFirst', { n: clampInt(firstN, 1, 2000, 150) })}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => setSelected(pickable.slice(0, 2000).map((r) => r.id))}
          disabled={!pickable.length}
        >
          {t('studio2.selectAll')}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setSelected([])} disabled={!selected.length}>
          {t('studio2.clear')}
        </Button>
        <span className="ms-auto text-sm tabular-nums text-muted">
          {t('studio2.selectedOf', { n: fmtNum(selected.length), total: fmtNum(pickable.length) })}
        </span>
      </div>
      {truncated && (
        <p className="mb-1 text-xs text-amber-800 dark:text-amber-200">{t('studio2.truncated')}</p>
      )}
      {rows.length === 0 ? (
        <p className="text-sm text-muted">{t('studio2.nothingHere')}</p>
      ) : (
        <div className="max-h-[28rem] overflow-y-auto rounded-xl border border-line">
          {rows.slice(0, shown).map((r) => (
            <Check
              key={r.id}
              checked={sel.has(r.id)}
              disabled={r.selectable === false}
              onChange={(v) => toggle(r.id, v)}
              label={r.label}
              className="border-b border-line/60 last:border-b-0"
            >
              <span>{r.label}</span>
              <span className="block text-xs text-muted">
                {r.sub}
                {r.badge && <span className="ms-1">· {r.badge}</span>}
              </span>
            </Check>
          ))}
          {rows.length > shown && (
            <div className="p-2 text-center">
              <Button size="sm" variant="ghost" onClick={() => setShown((n) => n + 500)}>
                {t('studio2.showMore', { n: fmtNum(rows.length - shown) })}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Model, concurrency, (words), estimate and Start. */
function StartPanel({ type, count, options, extra, onStart, starting, error }) {
  const { t } = useAdminT();
  const [model, setModel] = useState(options.defaultModels[type]);
  // DECISION: 2 by default (a free Gemini key gets 429 / 503 quickly with more); paid keys can use up to 10.
  const [concurrency, setConcurrency] = useState(2);
  // DECISION (Dec 2026, admin): Claude jobs run as a half-price Message Batch by default.
  const [batchOn, setBatchOn] = useState(true);
  const canBatch = Boolean(options.models.find((m) => m.id === model)?.batch);
  const batch = canBatch && batchOn;
  const est = useQuery({
    queryKey: ['s2Estimate', type, model, count, concurrency, batch],
    queryFn: () =>
      adminApi.s2Estimate({ type, model, count, concurrency: clampInt(concurrency, 1, 10, 2), batch }),
    enabled: count > 0,
    staleTime: 30_000,
  });
  const e = est.data;
  const priced = options.models.find((m) => m.id === model)?.priced;
  return (
    <div className="sticky bottom-0 z-10 -mx-4 -mb-4 mt-4 rounded-b-2xl border-t border-line bg-card p-4 md:static md:m-0 md:rounded-none md:border-0 md:p-0">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <label className="col-span-2 text-sm font-medium">
          {t('studio2.model')}
          <select className={`${inputCls} mt-1`} value={model} onChange={(ev) => setModel(ev.target.value)}>
            {options.models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label ?? m.id}
                {m.priced ? '' : ` (${t('studio2.noPrice')})`}
              </option>
            ))}
          </select>
        </label>
        {!batch && (
          <label className="text-sm font-medium">
            {t('studio2.concurrency')}
            <input
              type="number"
              min={1}
              max={10}
              className={`${inputCls} mt-1`}
              value={concurrency}
              onChange={(ev) => setConcurrency(ev.target.value)}
            />
          </label>
        )}
        {extra}
      </div>
      {canBatch && (
        <div className="mt-2">
          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              className="size-4"
              checked={batchOn}
              onChange={(ev) => setBatchOn(ev.target.checked)}
            />
            {t('studio2.batch')}
          </label>
          <p className="ms-6 text-xs text-muted">{t('studio2.batchHint')}</p>
        </div>
      )}
      {!batch && <p className="mt-1 text-xs text-muted">{t('studio2.concurrencyHint')}</p>}
      <p className="mt-2 text-sm tabular-nums" aria-live="polite">
        {count === 0
          ? t('studio2.selectSomething')
          : est.isPending
            ? t('studio2.estimating')
            : e
              ? t(batch ? 'studio2.estimateBatch' : 'studio2.estimate', {
                  n: fmtNum(count),
                  usd: e.totalUsd == null ? '?' : fmtUsd(e.totalUsd),
                  per: e.perItemUsd == null ? '?' : fmtUsd(e.perItemUsd),
                  min: fmtNum(e.minutes),
                })
              : ''}
      </p>
      {count > 0 && e && (
        <p className="text-xs text-muted">
          {e.fromHistory
            ? t('studio2.estimateFrom', {
                n: e.fromHistory,
                input: e.avgTokens.input,
                output: e.avgTokens.output,
              })
            : t('studio2.estimateDefault', { input: e.avgTokens.input, output: e.avgTokens.output })}
          {!priced && ` ${t('studio2.priceMissing')}`}
        </p>
      )}
      <Button
        className="mt-3 w-full sm:w-auto"
        loading={starting}
        disabled={count === 0}
        onClick={() =>
          window.confirm(
            t('studio2.confirmStart', {
              n: count,
              model,
              usd: e?.totalUsd == null ? '?' : fmtUsd(e.totalUsd),
            }),
          ) && onStart({ model, concurrency: clampInt(concurrency, 1, 10, 2), batch })
        }
      >
        {type === 'generate'
          ? t('studio2.startGenerate', { n: count })
          : t('studio2.startTranslate', { n: count })}
      </Button>
      <ErrorText error={error} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Generate tab
// ---------------------------------------------------------------------------
function PlanUpload({ onImported }) {
  const { t } = useAdminT();
  const qc = useQueryClient();
  const input = useRef(null);
  const [parseError, setParseError] = useState(null);
  const imp = useMutation({
    mutationFn: adminApi.s2ImportPlan,
    onSuccess: (r) => {
      invalidateAll(qc);
      onImported(r);
    },
  });
  const onFile = async (file) => {
    setParseError(null);
    imp.reset();
    if (!file) return;
    if (file.size > 2_000_000) return setParseError(t('studio2.fileTooBig'));
    try {
      imp.mutate(JSON.parse(await file.text()));
    } catch {
      setParseError(t('studio2.badJson'));
    }
    if (input.current) input.current.value = '';
  };
  const r = imp.data;
  return (
    <div className="rounded-xl border border-dashed border-line p-3">
      <p className="text-sm">{t('studio2.planIntro')}</p>
      <input
        ref={input}
        type="file"
        accept="application/json,.json"
        className="sr-only"
        id="s2-plan-file"
        onChange={(e) => onFile(e.target.files?.[0])}
      />
      <label
        htmlFor="s2-plan-file"
        className="mt-2 inline-flex h-9 cursor-pointer items-center gap-2 rounded-xl bg-chip px-3 text-sm font-semibold"
      >
        <FileUp className="size-4" aria-hidden />{' '}
        {imp.isPending ? t('studio2.importing') : t('studio2.uploadPlan')}
      </label>
      {parseError && (
        <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">
          {parseError}
        </p>
      )}
      <ErrorText error={imp.error} />
      {r && (
        <div className="mt-2 text-sm" role="status">
          <p>
            {t('studio2.imported', {
              code: r.code,
              subs: r.subcategories,
              inserted: r.inserted,
              updated: r.updated,
              unchanged: r.unchanged,
              todo: r.titleIds.length,
            })}
          </p>
          {r.conflictCount > 0 && (
            <details className="mt-1 text-amber-800 dark:text-amber-200">
              <summary className="cursor-pointer">{t('studio2.conflicts', { n: r.conflictCount })}</summary>
              <ul className="mt-1 list-disc ps-5 text-xs">
                {r.conflicts.map((c) => (
                  <li key={c.key}>
                    {c.key}: “{c.current}” ≠ “{c.file}”
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </div>
  );
}

/** Add titles to one sub category by hand: one title per line. */
function AddTitlesDialog({ sub, onClose, onAdded }) {
  const { t } = useAdminT();
  const [text, setText] = useState('');
  const [format, setFormat] = useState('');
  const titles = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const add = useMutation({
    mutationFn: () => adminApi.s2AddTitles(sub.id, { titles, ...(format ? { format } : {}) }),
    onSuccess: (r) => onAdded(r),
  });
  return (
    <Dialog title={t('studio2.addTitles.title', { sub: `${sub.code} ${sub.name_en}` })} onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        <label htmlFor="s2-add-titles" className="block text-sm font-medium">
          {t('studio2.addTitles.lines')}
        </label>
        <textarea
          id="s2-add-titles"
          rows={10}
          className={inputCls}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t('studio2.addTitles.placeholder')}
        />
        <label className="block text-sm font-medium">
          {t('studio2.addTitles.format')}
          <select className={`${inputCls} mt-1`} value={format} onChange={(e) => setFormat(e.target.value)}>
            <option value="">{t('studio2.addTitles.formatAny')}</option>
            {['profile', 'facts-list', 'myth-vs-fact', 'how-to', 'explainer', 'story'].map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </label>
        <p className="text-xs text-muted">{t('studio2.addTitles.note', { n: titles.length })}</p>
        {add.data && (
          <p className="text-sm" role="status">
            {t('studio2.addTitles.done', { added: add.data.added, skipped: add.data.skipped })}
          </p>
        )}
        <ErrorText error={add.error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" loading={add.isPending} disabled={!titles.length || titles.length > 500}>
            {t('studio2.addTitles.submit', { n: titles.length })}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function GenerateTab() {
  const { t } = useAdminT();
  const qc = useQueryClient();
  const options = useOptions();
  const [categoryId, setCategoryId] = useState('');
  const [subIds, setSubIds] = useState([]);
  const [status, setStatus] = useState('pending');
  const [selected, setSelected] = useState([]);
  // Starts from the admin setting article_word_range (Settings → Content studio & articles); editable per job.
  const [wordsEdit, setWords] = useState(null);
  const words = wordsEdit ?? options.data?.defaultWords ?? { min: 400, max: 600 };
  const [focus, setFocus] = useState(null);
  const [addTo, setAddTo] = useState(null);
  const pendingSelect = useRef(null);

  const subs = useQuery({
    queryKey: ['s2Subs', categoryId],
    queryFn: () => adminApi.s2Subs(categoryId),
    enabled: Boolean(categoryId),
  });
  const titles = useQuery({
    queryKey: ['s2Titles', subIds.join(','), status],
    queryFn: () => adminApi.s2Titles({ subcategoryIds: subIds.join(','), status }),
    enabled: subIds.length > 0,
  });
  const rows = useMemo(
    () =>
      (titles.data?.titles ?? []).map((x) => ({
        id: x.id,
        label: x.title,
        sub: `${x.key ?? `${x.sub_code}-${x.sort_order}`}${x.format ? ` · ${x.format}` : ''}`,
        badge:
          x.status === 'failed'
            ? `${t('studio2.st.failed')}: ${x.error ?? ''}`
            : x.status !== 'pending'
              ? t(`studio2.st.${x.status}`)
              : null,
        selectable: ['pending', 'failed'].includes(x.status),
      })),
    [titles.data, t],
  );
  const selectable = rows.filter((r) => r.selectable);
  // Keep the selection inside the visible list; apply a pending selection from a plan import.
  useEffect(() => {
    if (!titles.data) return;
    const ids = new Set(selectable.map((r) => r.id));
    if (pendingSelect.current) {
      setSelected(pendingSelect.current.filter((id) => ids.has(id)));
      pendingSelect.current = null;
    } else setSelected((s) => s.filter((id) => ids.has(id)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [titles.data]);

  const start = useMutation({
    mutationFn: (s) =>
      adminApi.s2CreateJob({
        type: 'generate',
        titleIds: selected,
        model: s.model,
        concurrency: s.concurrency,
        batch: s.batch,
        wordsMin: words.min,
        wordsMax: words.max,
      }),
    onSuccess: (r) => {
      setSelected([]);
      invalidateAll(qc);
      setFocus(r.jobId);
    },
  });

  if (options.isPending) return <CardSkeleton />;
  if (options.isError) return <ErrorState error={options.error} onRetry={() => options.refetch()} />;
  const o = options.data;

  return (
    <div className="space-y-4">
      <Panel title={t('studio2.gen.step1')} description={t('studio2.gen.step1Note')}>
        <div className="space-y-3">
          <CategorySelect
            categories={o.categories}
            value={categoryId}
            onChange={(v) => {
              setCategoryId(v);
              setSubIds([]);
              setSelected([]);
            }}
          />
          <PlanUpload
            onImported={(r) => {
              pendingSelect.current = r.titleIds.slice(0, 2000);
              setStatus('pending');
              setCategoryId(r.categoryId);
              setSubIds(r.subcategoryIds);
            }}
          />
        </div>
      </Panel>
      {categoryId && (
        <Panel title={t('studio2.gen.step2')}>
          {subs.isPending ? (
            <CardSkeleton />
          ) : subs.isError ? (
            <ErrorState error={subs.error} onRetry={() => subs.refetch()} />
          ) : (
            <SubList
              subs={subs.data.subcategories}
              selected={subIds}
              onChange={setSubIds}
              action={(s) => (
                <button
                  type="button"
                  className="m-1 inline-flex min-h-9 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium text-brand-700 hover:bg-subtle dark:text-brand-300"
                  onClick={() => setAddTo(s)}
                  aria-label={t('studio2.addTitles.buttonFor', { sub: `${s.code} ${s.name_en}` })}
                >
                  <ListPlus className="size-4" aria-hidden />
                  {t('studio2.addTitles.button')}
                </button>
              )}
              render={(s) =>
                t('studio2.subCounts', {
                  titles: s.titles,
                  done: s.done,
                  pending: s.pending,
                  queued: s.queued,
                  failed: s.failed,
                })
              }
            />
          )}
        </Panel>
      )}
      {addTo && (
        <AddTitlesDialog
          sub={addTo}
          onClose={() => setAddTo(null)}
          onAdded={(r) => {
            invalidateAll(qc);
            if (r.titleIds.length) {
              pendingSelect.current = r.titleIds;
              setStatus('pending');
              setSubIds((ids) => (ids.includes(addTo.id) ? ids : [...ids, addTo.id]));
              setAddTo(null);
            }
          }}
        />
      )}
      {subIds.length > 0 && (
        <Panel title={t('studio2.gen.step3')}>
          <div className="mb-3">
            <FilterChips
              label={t('studio2.filter')}
              value={status}
              onChange={setStatus}
              items={['pending', 'failed', 'queued', 'done', 'all'].map((k) => [
                k,
                t(`studio2.filters.${k}`),
              ])}
            />
          </div>
          {titles.isError ? (
            <ErrorState error={titles.error} onRetry={() => titles.refetch()} />
          ) : (
            <PickList
              rows={rows}
              selected={selected}
              setSelected={setSelected}
              isPending={titles.isPending}
              truncated={titles.data?.truncated}
            />
          )}
          <StartPanel
            type="generate"
            count={selected.length}
            options={o}
            starting={start.isPending}
            error={start.error}
            onStart={(s) => start.mutate(s)}
            extra={
              <label className="text-sm font-medium">
                {t('studio2.words')}
                <span className="mt-1 flex items-center gap-1">
                  <input
                    type="number"
                    min={80}
                    max={800}
                    aria-label={t('studio2.wordsMin')}
                    className={inputCls}
                    value={words.min}
                    onChange={(e) =>
                      setWords({ ...words, min: clampInt(e.target.value, 80, 800, words.min) })
                    }
                  />
                  –
                  <input
                    type="number"
                    min={80}
                    max={800}
                    aria-label={t('studio2.wordsMax')}
                    className={inputCls}
                    value={words.max}
                    onChange={(e) =>
                      setWords({ ...words, max: clampInt(e.target.value, 80, 800, words.max) })
                    }
                  />
                </span>
              </label>
            }
          />
          <p className="mt-2 text-xs text-muted">{t('studio2.gen.reviewNote')}</p>
        </Panel>
      )}
      <Jobs type="generate" focus={focus} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Translate tab
// ---------------------------------------------------------------------------
function TranslateTab() {
  const { t } = useAdminT();
  const qc = useQueryClient();
  const options = useOptions();
  const [lang, setLang] = useState('si');
  const [categoryId, setCategoryId] = useState('');
  const [subIds, setSubIds] = useState([]);
  const [show, setShow] = useState('missing');
  const [selected, setSelected] = useState([]);
  const [focus, setFocus] = useState(null);
  const subs = useQuery({
    queryKey: ['s2Subs', categoryId, lang],
    queryFn: () => adminApi.s2Subs(categoryId, lang),
    enabled: Boolean(categoryId),
  });
  const list = useQuery({
    queryKey: ['s2Translatable', subIds.join(','), lang, show],
    queryFn: () => adminApi.s2Translatable({ subcategoryIds: subIds.join(','), lang, show }),
    enabled: subIds.length > 0,
  });
  const rows = useMemo(
    () =>
      (list.data?.articles ?? []).map((a) => ({
        id: a.id,
        label: a.title,
        sub: `${a.sub_code} · ${t(`studio2.ast.${a.status}`)}`,
        badge: a.translation ? t('studio2.alreadyIn', { lang }) : null,
        selectable: !a.translation,
      })),
    [list.data, lang, t],
  );
  useEffect(() => {
    const ok = new Set(rows.filter((r) => r.selectable).map((r) => r.id));
    setSelected((s) => s.filter((id) => ok.has(id)));
  }, [rows]);
  const start = useMutation({
    mutationFn: (s) =>
      adminApi.s2CreateJob({
        type: 'translate',
        lang,
        articleIds: selected,
        model: s.model,
        concurrency: s.concurrency,
        batch: s.batch,
      }),
    onSuccess: (r) => {
      setSelected([]);
      invalidateAll(qc);
      setFocus(r.jobId);
    },
  });
  if (options.isPending) return <CardSkeleton />;
  if (options.isError) return <ErrorState error={options.error} onRetry={() => options.refetch()} />;
  const o = options.data;
  return (
    <div className="space-y-4">
      <Panel title={t('studio2.tr.step1')} description={t('studio2.tr.step1Note')}>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm font-medium">
            {t('studio2.language')}
            <select
              className={`${inputCls} mt-1`}
              value={lang}
              onChange={(e) => {
                setLang(e.target.value);
                setSelected([]);
              }}
            >
              {o.languages.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.name} · {l.native} ({l.code})
                </option>
              ))}
            </select>
          </label>
          <CategorySelect
            categories={o.categories}
            value={categoryId}
            onChange={(v) => {
              setCategoryId(v);
              setSubIds([]);
              setSelected([]);
            }}
          />
        </div>
      </Panel>
      {categoryId && (
        <Panel title={t('studio2.tr.step2')}>
          {subs.isPending ? (
            <CardSkeleton />
          ) : subs.isError ? (
            <ErrorState error={subs.error} onRetry={() => subs.refetch()} />
          ) : (
            <SubList
              subs={subs.data.subcategories}
              selected={subIds}
              onChange={setSubIds}
              render={(s) =>
                t('studio2.subTrCounts', { articles: s.articles, translated: s.translated, lang })
              }
            />
          )}
        </Panel>
      )}
      {subIds.length > 0 && (
        <Panel title={t('studio2.tr.step3', { lang })}>
          <div className="mb-3">
            <FilterChips
              label={t('studio2.filter')}
              value={show}
              onChange={setShow}
              items={['missing', 'translated', 'all'].map((k) => [k, t(`studio2.trFilters.${k}`)])}
            />
          </div>
          {list.isError ? (
            <ErrorState error={list.error} onRetry={() => list.refetch()} />
          ) : (
            <PickList
              rows={rows}
              selected={selected}
              setSelected={setSelected}
              isPending={list.isPending}
              truncated={list.data?.truncated}
            />
          )}
          <StartPanel
            type="translate"
            count={selected.length}
            options={o}
            starting={start.isPending}
            error={start.error}
            onStart={(s) => start.mutate(s)}
          />
          <p className="mt-2 text-xs text-muted">{t('studio2.tr.note')}</p>
        </Panel>
      )}
      <Jobs type="translate" focus={focus} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Jobs: live progress, pause / resume / cancel / retry failed, failed items, preview
// ---------------------------------------------------------------------------
const TONE = {
  running: 'bg-brand-50 text-brand-800 dark:bg-brand-800/30 dark:text-brand-100',
  queued: 'bg-subtle',
  completed: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-100',
  paused: 'bg-amber-100 text-amber-950 dark:bg-amber-950/50 dark:text-amber-100',
  cancelled: 'bg-subtle',
  failed: 'bg-red-100 text-red-900 dark:bg-red-950/50 dark:text-red-100',
};

function eta(j) {
  if (j.status !== 'running' || !j.run_started_at) return null;
  const doneNow = j.done - (j.run_base_done ?? 0);
  const secs = (Date.now() - new Date(j.run_started_at).getTime()) / 1000;
  if (doneNow < 1 || secs < 5) return null;
  const left = ((j.total - j.done) * secs) / doneNow;
  if (left < 60) return `${Math.max(1, Math.round(left))} s`;
  if (left < 3600) return `${Math.round(left / 60)} min`;
  return `${(left / 3600).toFixed(1)} h`;
}

function ArticlePreview({ id, onClose }) {
  const { t } = useAdminT();
  const q = useQuery({ queryKey: ['s2Article', id], queryFn: () => adminApi.s2Article(id) });
  const a = q.data?.translation ?? q.data?.article;
  const master = q.data?.article;
  return (
    <Dialog title={a?.title ?? t('studio2.preview')} onClose={onClose}>
      {q.isPending ? (
        <CardSkeleton />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <div className="space-y-3 text-sm">
          <p className="text-xs text-muted">
            {t(`studio2.ast.${a.status}`)} · {a.model} ·{' '}
            {fmtNum((a.input_tokens ?? 0) + (a.output_tokens ?? 0))} {t('studio2.tokens')} ·{' '}
            {fmtUsd(a.cost_usd)}
            {a.lang_code ? ` · ${a.lang_code}` : ''}
          </p>
          <p className="font-medium">{a.summary}</p>
          <Markdown text={a.body_md} />
          <div className="rounded-xl bg-subtle p-3">
            <p>
              <span className="font-semibold">{t('studio2.theory')}:</span> {master.theory_name} (
              {master.confidence})
            </p>
            <ul className="mt-1 list-disc ps-5 text-xs">
              {(master.source_refs ?? []).map((s, i) => (
                <li key={i}>
                  {s.title} — {s.author_or_org}
                  {s.year ? ` (${s.year})` : ''}
                </li>
              ))}
            </ul>
          </div>
          {(a.quiz ?? []).map((qz, i) => (
            <div key={i} className="rounded-xl border border-line p-3">
              <p className="font-medium">{qz.q}</p>
              <ol className="mt-1 list-[upper-alpha] ps-5">
                {qz.options.map((op, k) => (
                  <li
                    key={k}
                    className={
                      k === qz.answer_index ? 'font-semibold text-emerald-800 dark:text-emerald-200' : ''
                    }
                  >
                    {op}
                  </li>
                ))}
              </ol>
              <p className="mt-1 text-xs text-muted">{qz.explain}</p>
            </div>
          ))}
          <p>
            <span className="font-semibold">{t('studio2.action')}:</span> {a.action_step}
          </p>
          {!a.lang_code && master.tags?.length > 0 && (
            <p className="flex flex-wrap gap-1">
              {master.tags.map((g) => (
                <span key={g} className="rounded-full bg-chip px-2 py-0.5 text-xs">
                  {g}
                </span>
              ))}
            </p>
          )}
          {q.data.translations?.length > 0 && (
            <p className="text-xs text-muted">
              {t('studio2.translations')}:{' '}
              {q.data.translations.map((x) => `${x.lang_code} (${x.status})`).join(', ')}
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}

function JobDetail({ id }) {
  const { t } = useAdminT();
  const [preview, setPreview] = useState(null);
  const q = useQuery({ queryKey: ['s2Job', id], queryFn: () => adminApi.s2Job(id), refetchInterval: 5000 });
  if (q.isPending) return <CardSkeleton />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const item = (i) => (
    <li
      key={i.id}
      className="flex flex-wrap items-baseline gap-x-2 border-b border-line/60 py-1.5 last:border-b-0"
    >
      <span className="text-xs tabular-nums text-muted">#{i.position}</span>
      <span className="min-w-0 flex-1">{i.title}</span>
      {i.error && <span className="text-xs text-red-700 dark:text-red-300">{i.error}</span>}
      {i.costUsd != null && <span className="text-xs tabular-nums text-muted">{fmtUsd(i.costUsd)}</span>}
      {i.resultId && (
        <button
          type="button"
          className="text-xs font-semibold underline"
          onClick={() => setPreview(i.resultId)}
        >
          {t('studio2.preview')}
        </button>
      )}
    </li>
  );
  return (
    <div className="mt-3 grid gap-3 md:grid-cols-2">
      <div>
        <h3 className="text-sm font-semibold">{t('studio2.failedItems', { n: q.data.failed.length })}</h3>
        {q.data.failed.length ? (
          <ul className="mt-1 max-h-64 overflow-y-auto text-sm">{q.data.failed.map(item)}</ul>
        ) : (
          <p className="text-sm text-muted">{t('studio2.noFailed')}</p>
        )}
      </div>
      <div>
        <h3 className="text-sm font-semibold">{t('studio2.latest')}</h3>
        {q.data.recent.length ? (
          <ul className="mt-1 max-h-64 overflow-y-auto text-sm">{q.data.recent.map(item)}</ul>
        ) : (
          <p className="text-sm text-muted">{t('studio2.noneYet')}</p>
        )}
      </div>
      {preview && <ArticlePreview id={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}

function JobCard({ j, open, onToggle }) {
  const { t } = useAdminT();
  const qc = useQueryClient();
  const act = useMutation({
    mutationFn: (action) => adminApi.s2JobAction(j.id, action),
    onSuccess: () => invalidateAll(qc),
  });
  const pct = j.total ? Math.round((j.done / j.total) * 100) : 0;
  const left = eta(j);
  const busy = (a) => act.isPending && act.variables === a;
  return (
    <li className="rounded-2xl bg-card p-4 shadow-card dark:shadow-none dark:ring-1 dark:ring-line">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${TONE[j.status] ?? 'bg-subtle'}`}>
          {t(`studio2.js.${j.status}`)}
        </span>
        <span className="text-sm font-medium">
          {j.type === 'generate'
            ? t('studio2.jobGenerate')
            : t('studio2.jobTranslate', { lang: j.lang_code })}
        </span>
        <span className="text-xs text-muted">
          {fmtDate(j.created_at)} · {j.model} · {j.batch ? t('studio2.batchTag') : `×${j.concurrency}`}
          {j.creator?.pi_username ? ` · @${j.creator.pi_username}` : ''}
        </span>
        <span className="ms-auto flex flex-wrap gap-1.5">
          {ACTIVE.includes(j.status) && (
            <Button size="sm" variant="secondary" loading={busy('pause')} onClick={() => act.mutate('pause')}>
              <Pause className="size-4" aria-hidden /> {t('studio2.pause')}
            </Button>
          )}
          {j.status === 'paused' && (
            <Button size="sm" variant="soft" loading={busy('resume')} onClick={() => act.mutate('resume')}>
              <Play className="size-4" aria-hidden /> {t('studio2.resume')}
            </Button>
          )}
          {[...ACTIVE, 'paused'].includes(j.status) && (
            <Button
              size="sm"
              variant="danger"
              loading={busy('cancel')}
              onClick={() => window.confirm(t('studio2.confirmCancel')) && act.mutate('cancel')}
            >
              <Square className="size-4" aria-hidden /> {t('studio2.cancel')}
            </Button>
          )}
          {j.failed_count > 0 && !ACTIVE.includes(j.status) && (
            <Button
              size="sm"
              variant="soft"
              loading={busy('retry-failed')}
              onClick={() => act.mutate('retry-failed')}
            >
              <RotateCcw className="size-4" aria-hidden /> {t('studio2.retryFailed', { n: j.failed_count })}
            </Button>
          )}
        </span>
      </div>
      <div
        className="mt-3 h-3 overflow-hidden rounded-full bg-subtle"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={j.total}
        aria-valuenow={j.done}
        aria-label={t('studio2.progress', { done: j.done, total: j.total })}
      >
        <div
          className="h-3 rounded-full bg-brand-600 transition-[width] duration-500"
          style={{ width: `${pct}%` }}
        />
      </div>
      <p className="mt-1 text-sm tabular-nums">
        {t('studio2.progressLine', {
          done: fmtNum(j.done),
          total: fmtNum(j.total),
          pct,
          saved: fmtNum(j.created_count),
          skipped: fmtNum(j.skipped_count),
          failed: fmtNum(j.failed_count),
        })}
        {left && ` · ${t('studio2.eta', { left })}`}
      </p>
      <p className="text-xs tabular-nums text-muted">
        {t('studio2.costLine', {
          usd: fmtUsd(j.cost_usd),
          est: j.est_cost_usd == null ? '?' : fmtUsd(j.est_cost_usd),
          tokens: fmtNum(Number(j.input_tokens ?? 0) + Number(j.output_tokens ?? 0)),
        })}
      </p>
      {j.status === 'running' && j.current_item && (
        <p className="mt-1 truncate text-sm">{t('studio2.now', { item: j.current_item })}</p>
      )}
      {j.paused_reason && j.status === 'paused' && (
        <p className="mt-1 text-sm text-amber-800 dark:text-amber-200">{j.paused_reason}</p>
      )}
      {j.error && <p className="mt-1 text-sm text-red-700 dark:text-red-300">{j.error}</p>}
      <ErrorText error={act.error} />
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="mt-2 inline-flex items-center gap-1 text-sm font-semibold"
      >
        {open ? (
          <ChevronDown className="size-4" aria-hidden />
        ) : (
          <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
        )}
        {t('studio2.details')}
      </button>
      {open && <JobDetail id={j.id} />}
    </li>
  );
}

export function Jobs({ type, limit = 10, focus }) {
  const { t } = useAdminT();
  const [open, setOpen] = useState(null);
  useEffect(() => {
    if (focus) setOpen(focus);
  }, [focus]);
  const q = useQuery({
    queryKey: ['s2Jobs'],
    queryFn: adminApi.s2Jobs,
    refetchInterval: (query) =>
      query.state.data?.jobs?.some((j) => ACTIVE.includes(j.status)) ? 3000 : 15_000,
  });
  const jobs = (q.data?.jobs ?? []).filter((j) => !type || j.type === type).slice(0, limit);
  return (
    <Panel title={t('studio2.jobsTitle')} description={t('studio2.jobsNote')}>
      {q.isPending ? (
        <CardSkeleton />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : jobs.length === 0 ? (
        <p className="text-sm text-muted">{t('studio2.noJobs')}</p>
      ) : (
        <ul className="space-y-3">
          {jobs.map((j) => (
            <JobCard
              key={j.id}
              j={j}
              open={open === j.id}
              onToggle={() => setOpen(open === j.id ? null : j.id)}
            />
          ))}
        </ul>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------------------
// Summary tab
// ---------------------------------------------------------------------------
function langChips(obj) {
  const e = Object.entries(obj ?? {}).sort((a, b) => b[1] - a[1]);
  return e.length ? e.map(([k, n]) => `${k} ${fmtNum(n)}`).join(' · ') : '—';
}

function SubRows({ categoryId }) {
  const { t } = useAdminT();
  const q = useQuery({ queryKey: ['s2Subs', categoryId], queryFn: () => adminApi.s2Subs(categoryId) });
  if (q.isPending)
    return (
      <tr>
        <td colSpan={6} className="px-2 py-2 text-xs text-muted">
          {t('studio2.loading')}
        </td>
      </tr>
    );
  if (q.isError)
    return (
      <tr>
        <td colSpan={6}>
          <ErrorText error={q.error} />
        </td>
      </tr>
    );
  return q.data.subcategories.map((s) => (
    <tr key={s.id} className="border-b border-line/40 bg-subtle/50 text-xs">
      <td className="py-1 ps-8 pe-2">
        {s.code} {s.name_en}
      </td>
      <td className="px-2 text-end tabular-nums">{fmtNum(s.titles)}</td>
      <td className="px-2 text-end tabular-nums">{fmtNum(s.done)}</td>
      <td className="px-2 text-end tabular-nums">{s.titles ? Math.round((s.done / s.titles) * 100) : 0}%</td>
      <td className="px-2 text-end tabular-nums">{fmtNum(s.failed)}</td>
      <td className="px-2">{langChips(s.translations)}</td>
    </tr>
  ));
}

function SummaryTab() {
  const { t } = useAdminT();
  const [open, setOpen] = useState(() => new Set());
  const q = useQuery({ queryKey: ['s2Dashboard'], queryFn: adminApi.s2Dashboard, refetchInterval: 30_000 });
  if (q.isPending) return <CardSkeleton />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const { totals: tt, categories } = q.data;
  const toggle = (id) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const pct = tt.titles ? Math.round((tt.done / tt.titles) * 100) : 0;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
        <Stat label={t('studio2.sum.titles')} value={fmtNum(tt.titles)} />
        <Stat label={t('studio2.sum.generated')} value={fmtNum(tt.done)} sub={`${pct}%`} />
        <Stat
          label={t('studio2.sum.pending')}
          value={fmtNum(tt.pending)}
          sub={t('studio2.sum.queued', { n: fmtNum(tt.queued) })}
        />
        <Stat
          label={t('studio2.sum.failed')}
          value={fmtNum(tt.failed)}
          tone={tt.failed ? 'warn' : undefined}
        />
        <Stat
          label={t('studio2.sum.published')}
          value={fmtNum(tt.published)}
          sub={t('studio2.sum.drafts', { n: fmtNum(tt.drafts) })}
        />
        <Stat
          label={t('studio2.sum.cost')}
          value={fmtUsd(tt.cost_usd)}
          sub={t('studio2.sum.tokens', { n: fmtNum(Number(tt.tokens_in) + Number(tt.tokens_out)) })}
        />
      </div>

      <Panel title={t('studio2.sum.byCategory')} description={t('studio2.sum.byCategoryNote')}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] text-sm">
            <thead>
              <tr className="border-b border-line text-xs text-muted">
                <th scope="col" className="px-2 py-1.5 text-start font-medium">
                  {t('studio2.sum.category')}
                </th>
                <th scope="col" className="px-2 py-1.5 text-end font-medium">
                  {t('studio2.sum.titles')}
                </th>
                <th scope="col" className="px-2 py-1.5 text-end font-medium">
                  {t('studio2.sum.generated')}
                </th>
                <th scope="col" className="px-2 py-1.5 text-end font-medium">
                  %
                </th>
                <th scope="col" className="px-2 py-1.5 text-end font-medium">
                  {t('studio2.sum.failed')}
                </th>
                <th scope="col" className="px-2 py-1.5 text-start font-medium">
                  {t('studio2.sum.translated')}
                </th>
              </tr>
            </thead>
            <tbody>
              {categories.map((c) => (
                <Fragment key={c.id}>
                  <tr className="border-b border-line/60">
                    <td className="px-2 py-1.5">
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 text-start font-medium"
                        aria-expanded={open.has(c.id)}
                        onClick={() => toggle(c.id)}
                      >
                        {open.has(c.id) ? (
                          <ChevronDown className="size-4 shrink-0" aria-hidden />
                        ) : (
                          <ChevronRight className="size-4 shrink-0 rtl:rotate-180" aria-hidden />
                        )}
                        {c.code} {c.name_en}
                      </button>
                    </td>
                    <td className="px-2 text-end tabular-nums">{fmtNum(c.titles)}</td>
                    <td className="px-2 text-end tabular-nums">{fmtNum(c.done)}</td>
                    <td className="px-2 text-end tabular-nums">
                      {c.titles ? Math.round((c.done / c.titles) * 100) : 0}%
                    </td>
                    <td className="px-2 text-end tabular-nums">{fmtNum(c.failed)}</td>
                    <td className="px-2 text-xs">{langChips(c.translations)}</td>
                  </tr>
                  {open.has(c.id) && <SubRows categoryId={c.id} />}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title={t('studio2.sum.languages')} description={t('studio2.sum.languagesNote')}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-xs text-muted">
                <th scope="col" className="px-2 py-1.5 text-start font-medium">
                  {t('studio2.language')}
                </th>
                <th scope="col" className="px-2 py-1.5 text-end font-medium">
                  {t('studio2.sum.published')}
                </th>
                <th scope="col" className="px-2 py-1.5 text-end font-medium">
                  {t('studio2.sum.draftsCol')}
                </th>
                <th scope="col" className="px-2 py-1.5 text-end font-medium">
                  {t('studio2.sum.ofEnglish')}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-line/60 font-medium">
                <td className="px-2 py-1.5">English (en) · {t('studio2.sum.master')}</td>
                <td className="px-2 text-end tabular-nums">{fmtNum(tt.published)}</td>
                <td className="px-2 text-end tabular-nums">{fmtNum(tt.drafts)}</td>
                <td className="px-2 text-end tabular-nums">100%</td>
              </tr>
              {tt.languages.map((l) => (
                <tr key={l.code} className="border-b border-line/60">
                  <td className="px-2 py-1.5">
                    {l.name} · {l.native} ({l.code})
                  </td>
                  <td className="px-2 text-end tabular-nums">{fmtNum(l.published)}</td>
                  <td className="px-2 text-end tabular-nums">{fmtNum(l.drafts)}</td>
                  <td className="px-2 text-end tabular-nums">
                    {tt.articles ? Math.round((l.total / tt.articles) * 100) : 0}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Jobs limit={15} />
    </div>
  );
}

export { GenerateTab, TranslateTab, SummaryTab };
