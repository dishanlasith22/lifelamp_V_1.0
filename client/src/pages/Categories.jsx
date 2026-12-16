import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, Plus, Search, X } from 'lucide-react';
import { Card } from '../components/ui/Card.jsx';
import { Button } from '../components/ui/Button.jsx';
import { Icon } from '../components/ui/Icon.jsx';
import { Modal } from '../components/ui/Modal.jsx';
import { CardSkeleton } from '../components/ui/Skeleton.jsx';
import { EmptyState, ErrorState } from '../components/ui/States.jsx';
import { endpoints } from '../api/endpoints.js';
import { pickLabel } from '../lib/languages.js';
import { useTopUp } from '../lib/topup.jsx';

/**
 * Sub categories of one category with ticks (all ticked by default). Only ticked sub categories are
 * used for the feed; at least one must stay ticked. Ticks can be changed once the category is added.
 */
function SubCategoryList({ c, lang }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const key = ['categoryTopics', c.id];
  const q = useQuery({ queryKey: key, queryFn: () => endpoints.categoryTopics(c.id) });
  const [error, setError] = useState(null);
  const save = useMutation({
    mutationFn: (excluded) => endpoints.setCategoryTopics(c.id, excluded),
    onMutate: async (excluded) => {
      setError(null);
      const before = qc.getQueryData(key);
      qc.setQueryData(key, (d) =>
        d ? { ...d, topics: d.topics.map((x) => ({ ...x, ticked: !excluded.includes(x.topicKey) })) } : d,
      );
      return { before };
    },
    onSuccess: (d) => {
      qc.setQueryData(key, d);
      qc.invalidateQueries({ queryKey: ['feedToday'] });
    },
    onError: (err, _v, ctx) => {
      qc.setQueryData(key, ctx?.before);
      setError(err.code === 'SUBCATEGORY_MIN_ONE' ? t('categories.subMinOne') : err.message || t('common.error'));
    },
  });

  if (q.isPending) return <p className="px-3 pb-3 text-sm text-muted">{t('common.loading')}</p>;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const { topics, added } = q.data;
  const excluded = topics.filter((x) => !x.ticked).map((x) => x.topicKey);
  const ticked = topics.length - excluded.length;
  const toggle = (k) =>
    save.mutate(excluded.includes(k) ? excluded.filter((x) => x !== k) : [...excluded, k]);

  return (
    <div className="border-t border-line px-3 pt-2 pb-3">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted">
          {added ? t('categories.subTicked', { count: ticked, total: topics.length }) : t('categories.subAddFirst')}
        </p>
        {added && excluded.length > 0 && (
          <button
            type="button"
            onClick={() => save.mutate([])}
            className="text-sm font-semibold text-brand-700 hover:underline dark:text-brand-200"
          >
            {t('categories.subTickAll')}
          </button>
        )}
      </div>
      <ul className="grid gap-x-4 sm:grid-cols-2">
        {topics.map((x) => (
          <li key={x.topicKey}>
            <label className={`flex min-h-10 items-center gap-2.5 text-sm ${added ? 'cursor-pointer' : 'opacity-70'}`}>
              <input
                type="checkbox"
                className="size-4 shrink-0 accent-brand-700"
                checked={x.ticked}
                disabled={!added}
                onChange={() => toggle(x.topicKey)}
              />
              {pickLabel(x.labels, lang) || x.topicKey}
            </label>
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="mt-1 text-sm text-amber-800 dark:text-amber-200">
          {error}
        </p>
      )}
    </div>
  );
}

function CategoryRow({ c, lang, onAdd, onRemove, busy }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const name = pickLabel(c.labels, lang);
  return (
    <li>
      <Card className="overflow-hidden">
        <div className="flex items-center gap-3 p-3">
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-label={t('categories.showSubs', { name })}
            className="flex min-w-0 flex-1 items-center gap-3 text-start"
          >
            {c.imageUrl ? (
              <img src={c.imageUrl} alt="" loading="lazy" className="size-11 shrink-0 rounded-full object-cover" />
            ) : (
              <span className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700 dark:bg-brand-800/30 dark:text-brand-100">
                <Icon name={c.icon} className="size-5" />
              </span>
            )}
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">{name}</span>
              <span className="block truncate text-sm text-muted">
                {c.alwaysOn ? t('categories.alwaysOn') : pickLabel(c.descriptions, lang)}
              </span>
              <span className="block text-xs text-muted">
                {t('categories.lessons', { count: c.topicCount })}
                {c.slotSource === 'paid' && ` · ${t('categories.paidSlot')}`}
                {c.status === 'paused' && ` · ${t('categories.paused')}`}
              </span>
            </span>
            <ChevronDown
              className={`size-5 shrink-0 text-muted transition-transform ${open ? 'rotate-180' : ''}`}
              aria-hidden
            />
          </button>
          {c.alwaysOn ? (
            <span className="inline-flex items-center gap-1 text-sm font-medium text-brand-700 dark:text-brand-200">
              <Check className="size-4" aria-hidden /> {t('categories.added')}
            </span>
          ) : c.added ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => onRemove(c)}
              loading={busy}
              aria-label={`${t('categories.remove')}: ${name}`}
            >
              <X className="size-4" aria-hidden /> {t('categories.remove')}
            </Button>
          ) : (
            <Button
              variant="soft"
              size="sm"
              onClick={() => onAdd(c)}
              loading={busy}
              aria-label={`${t('categories.add')}: ${name}`}
            >
              <Plus className="size-4" aria-hidden /> {t('categories.add')}
            </Button>
          )}
        </div>
        {open && <SubCategoryList c={c} lang={lang} />}
      </Card>
    </li>
  );
}

export default function Categories() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const welcome = params.get('welcome') === '1';
  const [query, setQuery] = useState(params.get('q') ?? '');
  const [tab, setTab] = useState(params.get('q') ? 'all' : 'recommended');
  const [limitInfo, setLimitInfo] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const { openTopUp } = useTopUp();

  const catalog = useQuery({ queryKey: ['catalog'], queryFn: endpoints.catalog });

  const onDone = () => {
    qc.invalidateQueries({ queryKey: ['catalog'] });
    qc.invalidateQueries({ queryKey: ['categoryTopics'] });
  };
  const onError = (err, c) => {
    if (err.code === 'CATEGORY_LIMIT_REACHED')
      setLimitInfo({ cost: err.details?.weeklyCost ?? 20, category: c });
    else if (err.code === 'INSUFFICIENT_POINTS')
      (setLimitInfo(null), openTopUp({ needed: err.details?.needed }));
    else if (err.code === 'CATEGORY_CHANGE_LIMIT') setNotice(t('categories.changeLimit'));
    else setNotice(err.message || t('common.error'));
  };
  const add = useMutation({
    mutationFn: (c) => endpoints.addCategory(c.id, { paid: Boolean(c.paid) }),
    onMutate: (c) => (setBusyId(c.id), setNotice(null)),
    onSuccess: () => (setLimitInfo(null), onDone()),
    onError,
    onSettled: () => setBusyId(null),
  });
  const remove = useMutation({
    mutationFn: (c) => endpoints.removeCategory(c.id),
    onMutate: (c) => (setBusyId(c.id), setNotice(null)),
    onSuccess: onDone,
    onError,
    onSettled: () => setBusyId(null),
  });

  const categories = useMemo(() => catalog.data?.categories ?? [], [catalog.data]);
  const usage = catalog.data?.usage;
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = categories;
    if (q) {
      list = list.filter((c) =>
        [pickLabel(c.labels, lang), pickLabel(c.descriptions, lang), c.labels?.en, c.key]
          .filter(Boolean)
          .some((s) => s.toLowerCase().includes(q)),
      );
    } else if (tab === 'recommended') {
      list = list.filter((c) => c.recommended || c.added);
    }
    // Added first, then recommended, then catalog order.
    return [...list].sort(
      (a, b) => Number(b.added) - Number(a.added) || Number(b.recommended) - Number(a.recommended),
    );
  }, [categories, query, tab, lang]);

  const pickedAny = categories.some((c) => c.added && !c.alwaysOn);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">{welcome ? t('categories.title') : t('categories.editTitle')}</h1>
        <p className="text-muted">{t('categories.subtitle')}</p>
      </div>

      {usage && (
        <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="min-w-48 flex-1">
            <p className="font-semibold">
              {t('categories.counter', { used: usage.used, limit: usage.freeLimit })}
            </p>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-line" aria-hidden>
              <div
                className="h-full bg-brand-600"
                style={{ width: `${Math.min(100, (usage.used / Math.max(1, usage.freeLimit)) * 100)}%` }}
              />
            </div>
          </div>
          <p className="text-sm text-muted">{t('categories.changesLeft', { count: usage.changesLeft })}</p>
        </Card>
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div role="tablist" className="inline-flex rounded-xl border border-line bg-card p-1">
          {['recommended', 'all'].map((k) => (
            <button
              key={k}
              role="tab"
              aria-selected={tab === k && !query}
              onClick={() => (setTab(k), setQuery(''))}
              className={`rounded-lg px-3 py-2 text-sm font-semibold ${
                tab === k && !query ? 'bg-brand-700 text-white' : 'text-muted hover:text-ink'
              }`}
            >
              {t(`categories.${k}`)}
            </button>
          ))}
        </div>
        <label className="relative flex-1">
          <span className="sr-only">{t('categories.searchPlaceholder')}</span>
          <Search
            className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted"
            aria-hidden
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('categories.searchPlaceholder')}
            className="h-11 w-full rounded-xl border border-line bg-card ps-9 pe-3"
          />
        </label>
      </div>

      {notice && (
        <p
          role="alert"
          className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-200"
        >
          {notice}
        </p>
      )}

      {catalog.isPending && [0, 1, 2, 3].map((i) => <CardSkeleton key={i} />)}
      {catalog.isError && <ErrorState error={catalog.error} onRetry={() => catalog.refetch()} />}
      {catalog.isSuccess && visible.length === 0 && <EmptyState title={t('categories.noResults')} />}

      <ul className="space-y-2">
        {visible.map((c) => (
          <CategoryRow
            key={c.id}
            c={c}
            lang={lang}
            busy={busyId === c.id}
            onAdd={(x) => add.mutate(x)}
            onRemove={(x) => remove.mutate(x)}
          />
        ))}
      </ul>

      {welcome && catalog.isSuccess && (
        <div className="sticky bottom-20 z-10 lg:bottom-4">
          <Card className="flex flex-col items-center gap-2 p-3 shadow-lg sm:flex-row sm:justify-between">
            {!pickedAny && <p className="text-sm text-muted">{t('categories.pickAtLeastOne')}</p>}
            <Button
              className="w-full sm:ms-auto sm:w-auto"
              disabled={!pickedAny}
              onClick={() => navigate('/home')}
            >
              {t('categories.continueToFeed')}
            </Button>
          </Card>
        </div>
      )}

      <Modal open={Boolean(limitInfo)} onClose={() => setLimitInfo(null)} title={t('categories.limitTitle')}>
        <p className="text-muted">{t('categories.limitBody', { cost: limitInfo?.cost })}</p>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={() => setLimitInfo(null)}>
            {t('common.close')}
          </Button>
          {limitInfo?.category && (
            <Button loading={add.isPending} onClick={() => add.mutate({ ...limitInfo.category, paid: true })}>
              {t('categories.addPaid', { cost: limitInfo.cost })}
            </Button>
          )}
        </div>
      </Modal>
    </div>
  );
}
