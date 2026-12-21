import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Info,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  Square,
  Trash2,
  Wand2,
} from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { CardSkeleton } from '../../components/ui/Skeleton.jsx';
import { ErrorState } from '../../components/ui/States.jsx';
import { adminApi } from '../api.js';
import {
  Dialog,
  ErrorText,
  Panel,
  Stat,
  Tabs,
  fmtDate,
  fmtNum,
  fmtUsd,
  inputCls,
  useAdminT,
} from '../ui.jsx';

// Photo studio (admin): one AI photo per catalog article, made with a RunPod image model, one category at a time.
const ACTIVE = ['queued', 'running'];
const OPEN = [...ACTIVE, 'paused'];
const PAGE = 100;
// feed = 4:3, the shape of the feed photo box (PhotoGrid aspect-[4/3]): nothing is cropped.
const SIZES = { feed: [1024, 768], wide3x2: [1152, 768], wide: [1024, 576], square: [1024, 1024] };
const TONE = {
  queued: 'bg-subtle',
  running: 'bg-brand-50 text-brand-800 dark:bg-brand-800/30 dark:text-brand-100',
  paused: 'bg-amber-100 text-amber-950 dark:bg-amber-950/50 dark:text-amber-100',
  completed: 'bg-emerald-100 text-emerald-950 dark:bg-emerald-950/50 dark:text-emerald-100',
  cancelled: 'bg-subtle text-muted',
  failed: 'bg-red-100 text-red-950 dark:bg-red-950/50 dark:text-red-100',
};
const usd = (n) => (n == null ? '?' : fmtUsd(Number(n)));
const snap64 = (v) => Math.min(1536, Math.max(256, Math.round((Number(v) || 0) / 64) * 64));

function invalidate(qc) {
  for (const k of ['photoOptions', 'photoArticles', 'photoJobs', 'photoJob'])
    qc.invalidateQueries({ queryKey: [k] });
}

function Check({ checked, onChange, children, disabled }) {
  return (
    <label className={`flex min-h-9 items-start gap-2 text-sm ${disabled ? 'opacity-60' : 'cursor-pointer'}`}>
      <input
        type="checkbox"
        className="mt-0.5 size-4 shrink-0 accent-brand-700"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>{children}</span>
    </label>
  );
}

function SummaryTiles({ summary }) {
  const { t } = useAdminT();
  const s = summary ?? {};
  const tile = (k, label) => (
    <Stat
      label={label}
      value={fmtUsd(Number(s[k]?.cost_usd ?? 0))}
      sub={t('photos.images', { n: fmtNum(s[k]?.images ?? 0) })}
    />
  );
  return (
    <div className="grid gap-2 sm:grid-cols-4">
      {tile('today', t('photos.today'))}
      {tile('month', t('photos.month'))}
      {tile('all', t('photos.all'))}
      <Stat
        label={t('photos.coverage')}
        value={`${fmtNum(s.with_ai ?? 0)} / ${fmtNum(s.articles ?? 0)}`}
        sub={s.articles ? `${Math.round(((s.with_ai ?? 0) / s.articles) * 100)}%` : ''}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Settings for a job: common prompt, model, size, ...
// ---------------------------------------------------------------------------
function SettingsPanel({ opts, form, setForm }) {
  const { t } = useAdminT();
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const sizeKey =
    Object.entries(SIZES).find(([, [w, h]]) => w === form.width && h === form.height)?.[0] ?? 'custom';
  const ep = opts.endpoints.find((e) => e.id === form.endpoint);
  return (
    <Panel title={t('photos.settings')}>
      <div className="grid gap-3 lg:grid-cols-2">
        <fieldset className="lg:col-span-2">
          <legend className="text-sm font-medium">{t('photos.style')}</legend>
          <div className="mt-1 grid gap-2 sm:grid-cols-2">
            {(opts.styles ?? ['blend', 'simple']).map((k) => (
              <label
                key={k}
                aria-label={t(`photos.styles.${k}`)}
                className={`flex cursor-pointer gap-2 rounded-[10px] border p-3 text-sm ${
                  form.style === k ? 'border-brand-700 bg-brand-50 dark:bg-brand-800/30' : 'border-line'
                }`}
              >
                <input
                  type="radio"
                  name="photo-style"
                  value={k}
                  checked={form.style === k}
                  onChange={() => set('style')(k)}
                  className="mt-0.5"
                />
                <span>
                  <span className="block font-medium">{t(`photos.styles.${k}`)}</span>
                  <span className="block text-xs text-muted">{t(`photos.styles.${k}Help`)}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <label className="block text-sm font-medium lg:col-span-2">
          {t('photos.commonPrompt')}
          <textarea
            rows={3}
            className={`${inputCls} mt-1`}
            maxLength={1500}
            value={form.commonPrompt}
            onChange={(e) => set('commonPrompt')(e.target.value)}
          />
          <span className="mt-0.5 block text-xs font-normal text-muted">{t('photos.commonHelp')}</span>
        </label>
        <label className="block text-sm font-medium lg:col-span-2">
          {t('photos.negativePrompt')}
          <textarea
            rows={2}
            className={`${inputCls} mt-1`}
            maxLength={1000}
            value={form.negativePrompt}
            onChange={(e) => set('negativePrompt')(e.target.value)}
          />
          <span className="mt-0.5 block text-xs font-normal text-muted">{t('photos.negativeHelp')}</span>
        </label>
        <label className="block text-sm font-medium">
          {t('photos.endpoint')}
          <select
            className={`${inputCls} mt-1`}
            value={form.endpoint}
            onChange={(e) => set('endpoint')(e.target.value)}
          >
            {opts.endpoints.map((e) => (
              <option key={e.id} value={e.id} disabled={e.pod && !e.podReady}>
                {e.label && e.label !== e.id ? `${e.label} (${e.id})` : e.id}
                {e.pod && !e.podReady ? ` — ${t('photos.podNoPermissionShort')}` : ''}
              </option>
            ))}
          </select>
          {ep?.pricePerImage != null && (
            <span className="mt-0.5 block text-xs font-normal text-muted">
              {t('photos.perImage', { usd: fmtUsd(ep.pricePerImage) })}
            </span>
          )}
          {ep?.pod && (
            <span className="mt-0.5 block text-xs font-normal text-muted">{t('photos.podHelp')}</span>
          )}
          {opts.endpoints.some((e) => e.pod && !e.podReady) && (
            <span className="mt-1 block text-xs font-normal text-amber-800 dark:text-amber-200">
              {t('photos.podNoPermission')}
            </span>
          )}
        </label>
        <div>
          <label className="block text-sm font-medium">
            {t('photos.size')}
            <select
              className={`${inputCls} mt-1`}
              value={sizeKey}
              onChange={(e) => {
                const s = SIZES[e.target.value];
                if (s) setForm((f) => ({ ...f, width: s[0], height: s[1] }));
              }}
            >
              {['feed', 'wide3x2', 'wide', 'square', 'custom'].map((k) => (
                <option key={k} value={k}>
                  {t(`photos.sizes.${k}`)}
                </option>
              ))}
            </select>
          </label>
          {sizeKey === 'custom' && (
            <div className="mt-2 flex gap-2">
              {['width', 'height'].map((k) => (
                <label key={k} className="block flex-1 text-xs">
                  {t(`photos.${k}`)}
                  <input
                    type="number"
                    step={64}
                    min={256}
                    max={1536}
                    className={`${inputCls} mt-1`}
                    value={form[k]}
                    onChange={(e) => set(k)(Number(e.target.value))}
                    onBlur={(e) => set(k)(snap64(e.target.value))}
                  />
                </label>
              ))}
            </div>
          )}
        </div>
        <div className="flex gap-2">
          <label className="block flex-1 text-sm font-medium">
            {t('photos.steps')}
            <input
              type="number"
              min={1}
              max={50}
              className={`${inputCls} mt-1`}
              value={form.steps}
              onChange={(e) => set('steps')(Math.max(1, Math.min(50, Number(e.target.value) || 4)))}
            />
          </label>
          <label className="block flex-1 text-sm font-medium">
            {t('photos.concurrency')}
            <select
              className={`${inputCls} mt-1`}
              value={form.concurrency}
              onChange={(e) => set('concurrency')(Number(e.target.value))}
            >
              {[1, 2, 3, 4, 6].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="block text-sm font-medium">
          {t('photos.budget')}
          <input
            type="number"
            min={0}
            step="0.5"
            className={`${inputCls} mt-1`}
            value={form.budgetUsd}
            onChange={(e) => set('budgetUsd')(e.target.value)}
          />
          <span className="mt-0.5 block text-xs font-normal text-muted">{t('photos.budgetHelp')}</span>
        </label>
        <div className="space-y-1 lg:col-span-2">
          <Check checked={form.replaceStock} onChange={set('replaceStock')}>
            {t('photos.replaceStock')}
          </Check>
          <Check checked={form.overwriteAi} onChange={set('overwriteAi')}>
            {t('photos.overwriteAi')}
          </Check>
          <Check checked={form.rewritePrompts} onChange={set('rewritePrompts')}>
            {t('photos.rewritePrompts')}
          </Check>
          <Check checked={form.saveDefaults} onChange={set('saveDefaults')}>
            {t('photos.saveDefaults')}
          </Check>
        </div>
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------------------
// One article row: prompt, photo, actions
// ---------------------------------------------------------------------------
function PromptDialog({ article, onClose }) {
  const { t } = useAdminT();
  const qc = useQueryClient();
  const [text, setText] = useState(article.image_prompt ?? '');
  const save = useMutation({
    mutationFn: (v) => adminApi.photoSetPrompt(article.id, v),
    onSuccess: () => {
      invalidate(qc);
      onClose();
    },
  });
  return (
    <Dialog title={article.title} onClose={onClose}>
      <label className="block text-sm font-medium">
        {t('photos.promptLabel')}
        <textarea
          rows={6}
          maxLength={1200}
          className={`${inputCls} mt-1`}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <ErrorText error={save.error} />
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          loading={save.isPending}
          disabled={text.trim().length < 20}
          onClick={() => save.mutate(text.trim())}
        >
          {t('photos.savePrompt')}
        </Button>
        {article.image_prompt && (
          <Button variant="secondary" loading={save.isPending} onClick={() => save.mutate(null)}>
            {t('photos.clearPrompt')}
          </Button>
        )}
      </div>
    </Dialog>
  );
}

function ArticleRow({ a, picked, onPick, onEdit, disabled }) {
  const { t } = useAdminT();
  const qc = useQueryClient();
  const regen = useMutation({
    mutationFn: () => adminApi.photoRegenerate(a.id),
    onSuccess: () => invalidate(qc),
  });
  const remove = useMutation({
    mutationFn: () => adminApi.photoRemove(a.id),
    onSuccess: () => invalidate(qc),
  });
  return (
    <li className="flex gap-3 border-b border-line/60 p-2 last:border-b-0">
      <input
        type="checkbox"
        className="mt-1 size-4 shrink-0 accent-brand-700"
        checked={picked}
        disabled={disabled}
        onChange={(e) => onPick(e.target.checked)}
        aria-label={a.title}
      />
      {a.ai_url ? (
        <a href={a.ai_url} target="_blank" rel="noreferrer" className="shrink-0" title={t('photos.open')}>
          <img src={a.ai_url} alt="" loading="lazy" className="h-14 w-24 rounded-lg object-cover" />
        </a>
      ) : (
        <div className="h-14 w-24 shrink-0 rounded-lg bg-subtle" aria-hidden />
      )}
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">
          {a.title}
          {a.status === 'draft' && (
            <span className="ms-1 rounded bg-amber-100 px-1 text-xs text-amber-950 dark:bg-amber-950/50 dark:text-amber-100">
              {t('photos.draft')}
            </span>
          )}
          {a.in_job && (
            <span className="ms-1 rounded bg-brand-50 px-1 text-xs text-brand-800 dark:bg-brand-800/30 dark:text-brand-100">
              {t('photos.inJob')}
            </span>
          )}
        </p>
        <p className="text-xs text-muted">
          {a.sub_code} {a.sub_name}
          {a.stock_photos > 0 && ` · ${a.stock_photos} stock`}
        </p>
        <p className={`mt-0.5 line-clamp-2 text-xs ${a.image_prompt ? '' : 'italic text-muted'}`}>
          {a.image_prompt ?? t('photos.noPrompt')}
        </p>
        {a.last_error && !a.ai_url && (
          <p className="text-xs text-red-700 dark:text-red-300">
            {t('photos.lastError', { e: a.last_error })}
          </p>
        )}
        <div className="mt-1 flex flex-wrap gap-1">
          <Button size="sm" variant="ghost" onClick={onEdit}>
            <Pencil className="size-3.5" aria-hidden /> {t('photos.editPrompt')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            loading={regen.isPending}
            disabled={a.in_job}
            onClick={() => regen.mutate()}
          >
            <Wand2 className="size-3.5" aria-hidden /> {t('photos.makeAgain')}
          </Button>
          {a.ai_url && (
            <Button
              size="sm"
              variant="ghost"
              loading={remove.isPending}
              onClick={() => window.confirm(t('photos.confirmRemove')) && remove.mutate()}
            >
              <Trash2 className="size-3.5" aria-hidden /> {t('photos.removePhoto')}
            </Button>
          )}
        </div>
        <ErrorText error={regen.error ?? remove.error} />
      </div>
    </li>
  );
}

// ---------------------------------------------------------------------------
// Make photos tab
// ---------------------------------------------------------------------------
function GenerateTab({ opts, onStarted }) {
  const { t } = useAdminT();
  const qc = useQueryClient();
  const d = opts.defaults;
  const [form, setForm] = useState({
    style: d.style ?? 'blend',
    commonPrompt: d.commonPrompt,
    negativePrompt: d.negativePrompt,
    endpoint: d.endpoint ?? opts.endpoints[0]?.id ?? '',
    width: d.width,
    height: d.height,
    steps: d.steps,
    concurrency: 2,
    budgetUsd: '',
    replaceStock: true,
    overwriteAi: false,
    rewritePrompts: false,
    saveDefaults: false,
  });
  const [categoryId, setCategoryId] = useState('');
  const [filter, setFilter] = useState('no_ai');
  const [subId, setSubId] = useState('');
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [offset, setOffset] = useState(0);
  const [picked, setPicked] = useState([]);
  const [useAll, setUseAll] = useState(true);
  const [editing, setEditing] = useState(null);

  useEffect(() => {
    const h = setTimeout(() => setDebounced(search.trim()), 350);
    return () => clearTimeout(h);
  }, [search]);
  useEffect(() => {
    setOffset(0);
    setPicked([]);
  }, [categoryId, filter, subId, debounced]);
  useEffect(() => setSubId(''), [categoryId]);

  const list = useQuery({
    queryKey: ['photoArticles', categoryId, filter, subId, debounced, offset],
    queryFn: () =>
      adminApi.photoArticles({ categoryId, filter, subId, search: debounced, limit: PAGE, offset }),
    enabled: Boolean(categoryId),
  });
  const total = list.data?.total ?? 0;
  // "All matching" only when no sub category / search narrows it (the server re-selects by filter).
  const allPossible = !subId && !debounced;
  const all = useAll && allPossible && picked.length === 0;
  const count = all ? total : picked.length;
  const est = useQuery({
    queryKey: ['photoEstimate', form.endpoint, form.width, form.height, count],
    queryFn: () =>
      adminApi.photoEstimate({ endpoint: form.endpoint, width: form.width, height: form.height, count }),
    enabled: Boolean(form.endpoint) && count > 0,
  });
  const start = useMutation({
    mutationFn: () =>
      adminApi.photoCreateJob({
        categoryId,
        ...(all ? { filter } : { articleIds: picked }),
        endpoint: form.endpoint,
        commonPrompt: form.commonPrompt,
        negativePrompt: form.negativePrompt,
        width: form.width,
        height: form.height,
        steps: form.steps,
        concurrency: form.concurrency,
        replaceStock: form.replaceStock,
        overwriteAi: form.overwriteAi || filter === 'ai',
        style: form.style,
        rewritePrompts: form.rewritePrompts,
        budgetUsd: form.budgetUsd === '' ? null : Number(form.budgetUsd),
        saveDefaults: form.saveDefaults,
      }),
    onSuccess: () => {
      setPicked([]);
      invalidate(qc);
      onStarted?.();
    },
  });
  const cat = opts.categories.find((c) => c.id === categoryId);
  const rows = list.data?.articles ?? [];
  const pickable = rows.filter((r) => !r.in_job);

  return (
    <div className="space-y-4">
      <SettingsPanel opts={opts} form={form} setForm={setForm} />
      <Panel title={t('photos.category')}>
        <select className={inputCls} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
          <option value="">{t('photos.pickCategory')}</option>
          {opts.categories.map((c) => (
            <option key={c.id} value={c.id}>
              {t('photos.catLine', {
                code: c.code,
                name: c.name_en,
                ai: fmtNum(c.with_ai),
                n: fmtNum(c.articles),
              })}
            </option>
          ))}
        </select>
        {categoryId && (
          <div className="mt-3 space-y-3">
            <div role="radiogroup" aria-label={t('photos.category')} className="flex flex-wrap gap-1.5">
              {['no_ai', 'no_photo', 'ai', 'no_prompt', 'all'].map((k) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={filter === k}
                  onClick={() => setFilter(k)}
                  className={`min-h-9 rounded-full border px-3 text-sm ${
                    filter === k ? 'border-brand-700 bg-brand-700 text-white' : 'border-line hover:bg-subtle'
                  }`}
                >
                  {t(`photos.filters.${k}`)}
                </button>
              ))}
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <select className={inputCls} value={subId} onChange={(e) => setSubId(e.target.value)}>
                <option value="">{t('photos.allSubs')}</option>
                {(list.data?.subcategories ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} {s.name_en}
                  </option>
                ))}
              </select>
              <input
                type="search"
                className={inputCls}
                placeholder={t('photos.search')}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium tabular-nums">{t('photos.matching', { n: fmtNum(total) })}</span>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setPicked([...new Set([...picked, ...pickable.map((r) => r.id)])])}
              >
                {t('photos.selectPage')}
              </Button>
              {picked.length > 0 && (
                <Button size="sm" variant="ghost" onClick={() => setPicked([])}>
                  {t('photos.clear')}
                </Button>
              )}
            </div>
            {list.isPending ? (
              <CardSkeleton />
            ) : list.isError ? (
              <ErrorState error={list.error} onRetry={() => list.refetch()} />
            ) : rows.length === 0 ? (
              <p className="text-sm text-muted">{t('photos.noArticles')}</p>
            ) : (
              <ul className="max-h-[32rem] overflow-y-auto rounded-xl border border-line">
                {rows.map((a) => (
                  <ArticleRow
                    key={a.id}
                    a={a}
                    picked={picked.includes(a.id)}
                    disabled={a.in_job}
                    onPick={(v) => setPicked(v ? [...picked, a.id] : picked.filter((x) => x !== a.id))}
                    onEdit={() => setEditing(a)}
                  />
                ))}
              </ul>
            )}
            {total > PAGE && (
              <div className="flex items-center gap-2 text-sm">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={offset === 0}
                  onClick={() => setOffset(offset - PAGE)}
                >
                  ‹
                </Button>
                <span className="tabular-nums">
                  {offset + 1}–{Math.min(offset + PAGE, total)} / {fmtNum(total)}
                </span>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={offset + PAGE >= total}
                  onClick={() => setOffset(offset + PAGE)}
                >
                  ›
                </Button>
              </div>
            )}
          </div>
        )}
      </Panel>

      <Panel>
        {categoryId && allPossible && picked.length === 0 && (
          <div className="mb-2 flex flex-wrap gap-3 text-sm">
            <Check checked={useAll} onChange={setUseAll}>
              {t('photos.useAll', { n: fmtNum(total) })}
            </Check>
          </div>
        )}
        {categoryId && picked.length > 0 && (
          <p className="mb-2 text-sm">{t('photos.usePicked', { n: fmtNum(picked.length) })}</p>
        )}
        {count > 0 && est.data && (
          <p className="text-sm tabular-nums">
            {est.data.totalUsd == null
              ? t('photos.estimateUnknown')
              : t('photos.estimate', { usd: fmtUsd(est.data.totalUsd), per: fmtUsd(est.data.perImageUsd) })}
          </p>
        )}
        {count > 0 && est.data?.pod && (
          <p className="text-xs tabular-nums text-muted">
            {t('photos.podEstimate', {
              hourly: fmtUsd(est.data.pod.hourlyUsd),
              gpu: est.data.pod.gpu ?? t('photos.podGpuAny'),
              secs: est.data.pod.secondsPerImage,
              startup: fmtUsd(est.data.pod.startupUsd),
              startupMin: est.data.pod.startupMinutes,
              min: fmtNum(est.data.pod.minutes),
            })}
          </p>
        )}
        <p className="mt-1 flex items-start gap-1.5 text-xs text-muted">
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {t('photos.promptCostNote', { model: opts.promptModel || 'AI' })}
        </p>
        <ErrorText error={start.error} />
        <Button
          className="mt-3"
          disabled={!opts.configured || !categoryId || count === 0 || count > opts.maxItems}
          loading={start.isPending}
          onClick={() => start.mutate()}
        >
          <Wand2 className="size-4" aria-hidden />
          {categoryId && count > 0 ? t('photos.start', { n: fmtNum(count) }) : t('photos.startNone')}
        </Button>
        {cat && <span className="ms-2 text-xs text-muted">{cat.name_en}</span>}
      </Panel>
      {editing && <PromptDialog article={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// History: jobs with progress, cost, actions and the per-article results
// ---------------------------------------------------------------------------
function JobItems({ id }) {
  const { t } = useAdminT();
  const q = useQuery({
    queryKey: ['photoJob', id],
    queryFn: () => adminApi.photoJob(id),
    refetchInterval: 5000,
  });
  if (q.isPending) return <CardSkeleton />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  return (
    <ul className="mt-2 max-h-[28rem] overflow-y-auto rounded-xl border border-line">
      {q.data.items.map((i) => (
        <li key={i.id} className="flex gap-3 border-b border-line/60 p-2 text-sm last:border-b-0">
          {i.image_url ? (
            <a
              href={i.image_url}
              target="_blank"
              rel="noreferrer"
              className="shrink-0"
              title={t('photos.open')}
            >
              <img src={i.image_url} alt="" loading="lazy" className="h-12 w-20 rounded-md object-cover" />
            </a>
          ) : (
            <div className="h-12 w-20 shrink-0 rounded-md bg-subtle" aria-hidden />
          )}
          <div className="min-w-0 flex-1">
            <p className="font-medium">
              {i.article?.title ?? i.article_id}{' '}
              <span className="text-xs text-muted">
                · {t(`photos.is.${i.status}`)} · {usd(i.cost_usd)}
              </span>
            </p>
            {i.error && <p className="text-xs text-red-700 dark:text-red-300">{i.error}</p>}
            {i.prompt && (
              <details className="text-xs text-muted">
                <summary className="cursor-pointer">{t('photos.promptSent')}</summary>
                <p className="mt-1 whitespace-pre-wrap">{i.prompt}</p>
              </details>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Rented GPU of a job: starting (with its stage) / ready / stopped, the GPU, its price and the pod's total. */
function PodLine({ pod }) {
  const { t } = useAdminT();
  const state =
    pod.state === 'starting'
      ? t(`photos.podStage.${pod.stage}`, { defaultValue: t('photos.podStage.provisioning') })
      : t(`photos.podState.${pod.state}`, { defaultValue: pod.state });
  return (
    <p className="mt-1 text-xs tabular-nums text-muted">
      {t('photos.podLine', {
        state,
        gpu: pod.gpu ?? '?',
        hourly: pod.cost_hr != null ? `$${Number(pod.cost_hr).toFixed(2)}` : '?',
      })}
      {pod.state === 'stopped' &&
        pod.total_usd != null &&
        ` · ${t('photos.podTotal', { usd: `$${Number(pod.total_usd).toFixed(3)}`, min: pod.minutes ?? '?' })}`}
    </p>
  );
}

function JobCard({ j, open, onToggle }) {
  const { t } = useAdminT();
  const qc = useQueryClient();
  const [cap, setCap] = useState('');
  const act = useMutation({
    mutationFn: ({ action, body }) => adminApi.photoJobAction(j.id, action, body),
    onSuccess: () => invalidate(qc),
  });
  const pct = j.total ? Math.round((j.done / j.total) * 100) : 0;
  const busy = (a) => act.isPending && act.variables?.action === a;
  const name = j.category
    ? `${j.category.code} · ${j.category.name_en}`
    : j.source === 'growth'
      ? t('photos.jobGrowth')
      : j.params?.auto
        ? t('photos.jobAuto')
        : t('photos.jobSingle');
  const budgetHit = j.status === 'paused' && j.paused_reason === 'BUDGET_REACHED';
  return (
    <li className="rounded-2xl bg-card p-4 shadow-card dark:shadow-none dark:ring-1 dark:ring-line">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${TONE[j.status] ?? 'bg-subtle'}`}>
          {t(`photos.js.${j.status}`)}
        </span>
        <span className="text-sm font-medium">{name}</span>
        <span className="text-xs text-muted">
          {fmtDate(j.created_at)} · {j.endpoint} · {j.width}×{j.height} · ×{j.concurrency}
          {j.creator?.pi_username ? ` · @${j.creator.pi_username}` : ''}
        </span>
        <span className="ms-auto flex flex-wrap gap-1.5">
          {ACTIVE.includes(j.status) && (
            <Button
              size="sm"
              variant="secondary"
              loading={busy('pause')}
              onClick={() => act.mutate({ action: 'pause' })}
            >
              <Pause className="size-4" aria-hidden /> {t('photos.pause')}
            </Button>
          )}
          {j.status === 'paused' && !budgetHit && (
            <Button
              size="sm"
              variant="soft"
              loading={busy('resume')}
              onClick={() => act.mutate({ action: 'resume' })}
            >
              <Play className="size-4" aria-hidden /> {t('photos.resume')}
            </Button>
          )}
          {OPEN.includes(j.status) && (
            <Button
              size="sm"
              variant="danger"
              loading={busy('cancel')}
              onClick={() => window.confirm(t('photos.confirmCancel')) && act.mutate({ action: 'cancel' })}
            >
              <Square className="size-4" aria-hidden /> {t('photos.cancel')}
            </Button>
          )}
          {j.failed > 0 && j.status !== 'running' && (
            <Button
              size="sm"
              variant="soft"
              loading={busy('retry-failed')}
              onClick={() => act.mutate({ action: 'retry-failed' })}
            >
              <RotateCcw className="size-4" aria-hidden /> {t('photos.retryFailed', { n: j.failed })}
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
        aria-label={`${j.done} / ${j.total}`}
      >
        <div
          className="h-3 rounded-full bg-brand-600 transition-[width] duration-500"
          style={{ width: `${pct}%` }}
        />
      </div>
      <p className="mt-1 text-sm tabular-nums">
        {t('photos.progressLine', {
          done: fmtNum(j.done),
          total: fmtNum(j.total),
          pct,
          saved: fmtNum(j.saved),
          skipped: fmtNum(j.skipped),
          failed: fmtNum(j.failed),
        })}
      </p>
      <p className="text-xs tabular-nums text-muted">
        {t('photos.costLine', {
          usd: usd(j.cost_usd),
          est: usd(j.est_cost_usd),
          cap: j.budget_usd != null ? t('photos.capPart', { cap: usd(j.budget_usd) }) : '',
        })}
      </p>
      {j.params?.pod && <PodLine pod={j.params.pod} />}
      {j.status === 'paused' && j.paused_reason && !budgetHit && (
        <p className="mt-1 text-sm text-amber-800 dark:text-amber-200">{j.paused_reason}</p>
      )}
      {budgetHit && (
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <p className="w-full text-sm text-amber-800 dark:text-amber-200">{t('photos.budgetReached')}</p>
          <label className="text-xs">
            {t('photos.newCap')}
            <input
              type="number"
              min={0}
              step="0.5"
              className={`${inputCls} mt-1 w-32`}
              value={cap}
              onChange={(e) => setCap(e.target.value)}
            />
          </label>
          <Button
            size="sm"
            variant="soft"
            disabled={!(Number(cap) > Number(j.cost_usd))}
            loading={busy('resume')}
            onClick={() => act.mutate({ action: 'resume', body: { budgetUsd: Number(cap) } })}
          >
            <Play className="size-4" aria-hidden /> {t('photos.resume')}
          </Button>
        </div>
      )}
      {j.error && <p className="mt-1 text-sm text-red-700 dark:text-red-300">{j.error}</p>}
      {j.common_prompt && <p className="mt-1 line-clamp-2 text-xs text-muted">“{j.common_prompt}”</p>}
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
        {t('photos.details')}
      </button>
      {open && <JobItems id={j.id} />}
    </li>
  );
}

function JobsList({ activeOnly = false }) {
  const { t } = useAdminT();
  const [open, setOpen] = useState(null);
  const q = useQuery({
    queryKey: ['photoJobs'],
    queryFn: adminApi.photoJobs,
    refetchInterval: (query) =>
      query.state.data?.jobs?.some((j) => ACTIVE.includes(j.status)) ? 3000 : 15_000,
  });
  const jobs = useMemo(
    () => (q.data?.jobs ?? []).filter((j) => !activeOnly || OPEN.includes(j.status)),
    [q.data, activeOnly],
  );
  if (activeOnly && !jobs.length) return null;
  return (
    <Panel title={activeOnly ? t('photos.activeJobs') : t('photos.jobs')}>
      {q.isPending ? (
        <CardSkeleton />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : jobs.length === 0 ? (
        <p className="text-sm text-muted">{t('photos.noJobs')}</p>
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

export default function PhotoStudio() {
  const { t } = useAdminT();
  const [tab, setTab] = useState('generate');
  const q = useQuery({ queryKey: ['photoOptions'], queryFn: adminApi.photoOptions, refetchInterval: 30_000 });
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">{t('nav.photos')}</h1>
      <p className="text-sm text-muted">{t('photos.intro')}</p>
      {q.isPending ? (
        <CardSkeleton />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <>
          {!q.data.configured && (
            <p
              role="alert"
              className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100"
            >
              {t('photos.notConfigured')}{' '}
              <a
                href="https://console.runpod.io/user/settings"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-semibold underline"
              >
                RunPod <ExternalLink className="size-3.5" aria-hidden />
              </a>
            </p>
          )}
          <SummaryTiles summary={q.data.summary} />
          <Tabs
            label={t('nav.photos')}
            value={tab}
            onChange={setTab}
            tabs={['generate', 'history'].map((k) => [k, t(`photos.tabs.${k}`)])}
          />
          {tab === 'generate' && (
            <>
              <JobsList activeOnly />
              <GenerateTab opts={q.data} onStarted={() => setTab('history')} />
            </>
          )}
          {tab === 'history' && <JobsList />}
        </>
      )}
    </div>
  );
}
