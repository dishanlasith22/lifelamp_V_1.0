import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Check, ChevronDown, Flag, Pencil, X } from 'lucide-react';
import { endpoints } from '../../api/endpoints.js';
import { Markdown } from '../../lib/markdown.jsx';
import { Card } from '../ui/Card.jsx';
import { Button } from '../ui/Button.jsx';
import { CardSkeleton } from '../ui/Skeleton.jsx';
import { EmptyState, ErrorState } from '../ui/States.jsx';

const EDIT_FIELDS = ['title', 'summary', 'theory_name', 'body_md', 'action_step'];

function ArticleDetail({ id, onChanged }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['adminArticle', id], queryFn: () => endpoints.adminArticle(id) });
  const [editing, setEditing] = useState(null);
  const save = useMutation({
    mutationFn: () => endpoints.adminEditArticle(id, editing),
    onSuccess: (a) => {
      qc.setQueryData(['adminArticle', id], a);
      setEditing(null);
      onChanged();
    },
  });
  if (q.isPending) return <CardSkeleton />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const a = q.data;
  if (editing) {
    return (
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        {EDIT_FIELDS.map((f) => (
          <label key={f} className="block">
            <span className="mb-1 block text-sm font-medium">{t(`admin.fields.${f}`)}</span>
            {f === 'body_md' ? (
              <textarea
                rows={10}
                value={editing[f]}
                onChange={(e) => setEditing({ ...editing, [f]: e.target.value })}
                className="w-full rounded-xl border border-line bg-card p-2 font-mono text-sm"
              />
            ) : (
              <input
                value={editing[f]}
                onChange={(e) => setEditing({ ...editing, [f]: e.target.value })}
                className="h-10 w-full rounded-xl border border-line bg-card px-3"
              />
            )}
          </label>
        ))}
        {save.isError && (
          <p role="alert" className="text-sm text-red-700">
            {save.error.message}
          </p>
        )}
        <div className="flex gap-2">
          <Button type="submit" size="sm" loading={save.isPending}>
            {t('admin.save')}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(null)}>
            {t('common.cancel')}
          </Button>
        </div>
      </form>
    );
  }
  return (
    <div className="space-y-3 text-[15px]">
      <Markdown text={a.body_md} />
      {a.action_step && (
        <p className="rounded-xl bg-amber-50 p-2 text-sm text-amber-950 dark:bg-amber-950/30 dark:text-amber-100">
          <strong>{t('admin.fields.action_step')}:</strong> {a.action_step}
        </p>
      )}
      <div className="text-sm">
        <p className="font-semibold">{t('admin.sources')}</p>
        <ul className="list-disc ps-5 text-muted">
          {(a.source_refs ?? []).map((r, i) => (
            <li key={i}>
              {r.title} — {r.author_or_org}
              {r.year ? ` (${r.year})` : ''} [{r.type}]
            </li>
          ))}
        </ul>
      </div>
      {(a.quiz ?? []).length > 0 && (
        <div className="text-sm">
          <p className="font-semibold">{t('admin.quiz')}</p>
          <ol className="list-decimal ps-5">
            {a.quiz.map((qz, i) => (
              <li key={i}>
                {qz.q}{' '}
                <span className="text-muted">
                  ({qz.options.map((o, oi) => (oi === qz.answer_index ? `✔ ${o}` : o)).join(' / ')})
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
      {a.reports?.length > 0 && (
        <ul className="space-y-1 rounded-xl bg-rose-50 p-2 text-sm dark:bg-rose-950/30">
          {a.reports.map((r, i) => (
            <li key={i}>
              <Flag className="me-1 inline size-3.5" aria-hidden />
              {r.reason}
              {r.details ? `: ${r.details}` : ''} <span className="text-muted">({r.status})</span>
            </li>
          ))}
        </ul>
      )}
      <Button
        size="sm"
        variant="ghost"
        onClick={() => setEditing(Object.fromEntries(EDIT_FIELDS.map((f) => [f, a[f] ?? ''])))}
      >
        <Pencil className="size-4" aria-hidden /> {t('admin.edit')}
      </Button>
    </div>
  );
}

function Row({ a, selected, onSelect, onDone }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const review = useMutation({ mutationFn: (d) => endpoints.adminReview(a.id, d), onSuccess: onDone });
  return (
    <li>
      <Card className="p-3">
        <div className="flex items-start gap-3">
          {onSelect && !a.sensitive && (
            <input
              type="checkbox"
              checked={selected}
              onChange={onSelect}
              className="mt-1.5 size-4 accent-brand-700"
              aria-label={a.title}
            />
          )}
          <div className="min-w-0 flex-1">
            <button
              onClick={() => setOpen((v) => !v)}
              className="flex w-full items-start justify-between gap-2 text-start"
              aria-expanded={open}
            >
              <span>
                <span className="font-semibold">{a.title}</span>
                <span className="block text-sm text-muted">{a.summary}</span>
              </span>
              <ChevronDown
                className={`mt-1 size-4 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
                aria-hidden
              />
            </button>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
              {t('admin.meta', {
                topic: a.topic_key,
                band: a.age_band,
                country: a.country,
                language: a.language,
                lesson: a.lesson_index,
              })}
              <span>
                · {a.discipline} · {a.theory_name} · {a.confidence}
              </span>
              {a.sensitive && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-900 dark:bg-amber-900/40 dark:text-amber-100">
                  <AlertTriangle className="size-3" aria-hidden /> {t('admin.sensitive')}
                </span>
              )}
              {a.machine_translated && <span>· MT</span>}
              {a.open_reports > 0 && (
                <span className="font-semibold text-rose-700">
                  · {t('admin.reports', { count: a.open_reports })}
                </span>
              )}
            </p>
          </div>
        </div>
        {open && (
          <div className="mt-3 border-t border-line pt-3">
            <ArticleDetail id={a.id} onChanged={onDone} />
          </div>
        )}
        <div className="mt-2 flex justify-end gap-2">
          {a.status !== 'approved' && (
            <Button
              size="sm"
              onClick={() => review.mutate('approve')}
              loading={review.isPending && review.variables === 'approve'}
            >
              <Check className="size-4" aria-hidden /> {t('admin.approve')}
            </Button>
          )}
          {a.status !== 'rejected' && (
            <Button
              size="sm"
              variant="danger"
              onClick={() => review.mutate('reject')}
              loading={review.isPending && review.variables === 'reject'}
            >
              <X className="size-4" aria-hidden /> {t('admin.reject')}
            </Button>
          )}
        </div>
      </Card>
    </li>
  );
}

/** jobId: show only the articles of one content-studio job; onClearJob removes that filter. */
export function ArticleReviewQueue({ status, jobId = null, onClearJob }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [language, setLanguage] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(new Set());
  const params = {
    status,
    page,
    ...(language ? { language } : {}),
    ...(categoryId ? { categoryId } : {}),
    ...(jobId ? { jobId } : {}),
  };
  const q = useQuery({ queryKey: ['adminArticles', params], queryFn: () => endpoints.adminArticles(params) });
  const options = useQuery({
    queryKey: ['adminOptions'],
    queryFn: endpoints.adminOptions,
    staleTime: 10 * 60_000,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['adminArticles'] });
  const bulk = useMutation({
    mutationFn: () => endpoints.adminBulkApprove([...selected]),
    onSuccess: () => {
      setSelected(new Set());
      refresh();
    },
  });
  const pages = Math.max(1, Math.ceil((q.data?.total ?? 0) / (q.data?.pageSize ?? 25)));
  const toggle = (id) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <label className="text-sm">
          {t('admin.filterLanguage')}{' '}
          <select
            value={language}
            onChange={(e) => {
              setLanguage(e.target.value);
              setPage(1);
            }}
            className="h-9 rounded-lg border border-line bg-card px-2"
          >
            <option value="">{t('admin.all')}</option>
            {(options.data?.languages ?? []).map((l) => (
              <option key={l.code} value={l.code}>
                {l.english_name}
              </option>
            ))}
          </select>
        </label>
        {(options.data?.categories ?? []).length > 0 && (
          <label className="text-sm">
            {t('admin.filterCategory')}{' '}
            <select
              value={categoryId}
              onChange={(e) => {
                setCategoryId(e.target.value);
                setPage(1);
              }}
              className="h-9 rounded-lg border border-line bg-card px-2"
            >
              <option value="">{t('admin.all')}</option>
              {options.data.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.labels?.en ?? c.key}
                </option>
              ))}
            </select>
          </label>
        )}
        {jobId && (
          <span className="inline-flex items-center gap-2 rounded-full bg-brand-50 px-3 py-1 text-sm text-brand-800 dark:bg-brand-800/30 dark:text-brand-100">
            {t('admin.jobFilter')}
            {onClearJob && (
              <button type="button" className="underline" onClick={onClearJob}>
                {t('admin.clearFilter')}
              </button>
            )}
          </span>
        )}
        {status === 'draft' && (q.data?.articles ?? []).length > 0 && (
          <Button
            size="sm"
            variant="secondary"
            onClick={() =>
              setSelected((s) =>
                s.size === q.data.articles.length ? new Set() : new Set(q.data.articles.map((a) => a.id)),
              )
            }
          >
            {selected.size === (q.data?.articles ?? []).length ? t('admin.selectNone') : t('admin.selectAll')}
          </Button>
        )}
        {status === 'draft' && selected.size > 0 && (
          <Button size="sm" onClick={() => bulk.mutate()} loading={bulk.isPending}>
            {t('admin.approveSelected', { count: selected.size })}
          </Button>
        )}
      </div>
      {status === 'draft' && <p className="text-xs text-muted">{t('admin.bulkNote')}</p>}
      {q.isPending && <CardSkeleton />}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.isSuccess && q.data.articles.length === 0 && <EmptyState title={t('admin.empty')} />}
      <ul className="space-y-2">
        {(q.data?.articles ?? []).map((a) => (
          <Row
            key={a.id}
            a={a}
            selected={selected.has(a.id)}
            onSelect={status === 'draft' ? () => toggle(a.id) : null}
            onDone={refresh}
          />
        ))}
      </ul>
      {pages > 1 && (
        <div className="flex items-center justify-center gap-3 text-sm">
          <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            {t('admin.prev')}
          </Button>
          {t('admin.page', { page, pages })}
          <Button size="sm" variant="ghost" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            {t('admin.next')}
          </Button>
        </div>
      )}
    </div>
  );
}
