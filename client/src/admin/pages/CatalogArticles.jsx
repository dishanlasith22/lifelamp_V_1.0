import { useMemo, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye } from 'lucide-react';
import { endpoints } from '../../api/endpoints.js';
import { Button } from '../../components/ui/Button.jsx';
import { CardSkeleton } from '../../components/ui/Skeleton.jsx';
import { ErrorState } from '../../components/ui/States.jsx';
import { adminApi } from '../api.js';
import { useOptions } from '../ResourceTable.jsx';
import { Dialog, ErrorText, Pager, Panel, fmtDay, humanize, inputCls, useAdminT } from '../ui.jsx';

const STATUSES = ['all', 'approved', 'draft', 'rejected', 'archived'];
const EDIT_FIELDS = ['title', 'summary', 'theory_name', 'body_md', 'action_step'];

/** Catalog → Articles: pick a category and a sub category, then edit / deactivate / remove its articles. */
export default function CatalogArticles() {
  const { t } = useAdminT();
  const cats = useOptions('categories');
  const topicsOpt = useOptions('taxonomy');
  const [cat, setCat] = useState('');
  const [topic, setTopic] = useState('');
  const [status, setStatus] = useState('all');
  const [page, setPage] = useState(1);

  const subs = useQuery({
    queryKey: ['adminRows', 'category_topics', { f_category_id: cat, pageSize: 1000 }],
    queryFn: () => adminApi.rows('category_topics', { f_category_id: cat, pageSize: 1000 }),
    enabled: Boolean(cat),
  });
  const topicLabel = useMemo(
    () => new Map((topicsOpt.data ?? []).map((o) => [o.value, o.label])),
    [topicsOpt.data],
  );

  return (
    <div className="space-y-4">
      <Panel>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-sm font-medium" htmlFor="art-cat">
            {humanize('category')}
            <select
              id="art-cat"
              className={`${inputCls} mt-1 w-64`}
              value={cat}
              onChange={(e) => {
                setCat(e.target.value);
                setTopic('');
                setPage(1);
              }}
            >
              <option value="" />
              {(cats.data ?? []).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm font-medium" htmlFor="art-sub">
            {t('catalog.subCategory')}
            <select
              id="art-sub"
              className={`${inputCls} mt-1 w-64`}
              value={topic}
              disabled={!cat || subs.isPending}
              onChange={(e) => {
                setTopic(e.target.value);
                setPage(1);
              }}
            >
              <option value="">{t('catalog.allSubCategories')}</option>
              {(subs.data?.rows ?? []).map((r) => (
                <option key={r.topic_key} value={r.topic_key}>
                  {topicLabel.get(r.topic_key) ?? r.topic_key}
                  {r.active === false ? ` (${t('catalog.inactive')})` : ''} ·{' '}
                  {t('catalog.articleCount', { count: r.article_count ?? 0 })}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm font-medium" htmlFor="art-status">
            {t('catalog.status')}
            <select
              id="art-status"
              className={`${inputCls} mt-1 w-40`}
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
            >
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s === 'all' ? t('common.all') : humanize(s)}
                </option>
              ))}
            </select>
          </label>
        </div>
      </Panel>
      {cat ? (
        <ArticleList
          categoryId={cat}
          topicKey={topic}
          status={status}
          page={page}
          onPage={setPage}
          topicLabel={topicLabel}
        />
      ) : (
        <p className="text-sm text-muted">{t('catalog.pickCategory')}</p>
      )}
    </div>
  );
}

function ArticleList({ categoryId, topicKey, status, page, onPage, topicLabel }) {
  const { t } = useAdminT();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(null);
  const params = { status, categoryId, topicKey, page };
  const list = useQuery({
    queryKey: ['catalogArticles', params],
    queryFn: () => endpoints.adminArticles({ status, categoryId, topicKey: topicKey || '', page }),
    placeholderData: keepPreviousData,
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['catalogArticles'] });
    qc.invalidateQueries({ queryKey: ['adminRows', 'category_topics'] });
    qc.invalidateQueries({ queryKey: ['adminArticles'] });
  };
  const act = useMutation({
    mutationFn: ({ kind, id }) =>
      kind === 'remove'
        ? adminApi.removeArticle(id)
        : kind === 'activate'
          ? adminApi.activateArticle(id)
          : adminApi.deactivateArticle(id),
    onSuccess: refresh,
  });
  const confirmKey = {
    remove: 'catalog.confirmRemoveArticle',
    activate: 'catalog.confirmActivateArticle',
    deactivate: 'catalog.confirmDeactivateArticle',
  };
  const run = (kind, id) => window.confirm(t(confirmKey[kind])) && act.mutate({ kind, id });

  if (list.isPending) return <CardSkeleton />;
  if (list.isError) return <ErrorState error={list.error} onRetry={() => list.refetch()} />;
  const { articles, total, pageSize } = list.data;

  return (
    <Panel title={t('catalog.articles')} description={t('catalog.viewsHelp')}>
      <ul className="divide-y divide-line">
        {articles.map((a) => (
          <li
            key={a.id}
            className={`flex flex-wrap items-start gap-3 py-2.5 ${a.status === 'archived' ? 'opacity-60' : ''}`}
          >
            <div className="min-w-0 flex-1">
              <p className="font-medium">
                {a.title}
                <span
                  className="ms-2 inline-flex items-center gap-1 rounded-full bg-subtle px-1.5 py-0.5 align-middle text-[11px] font-normal text-muted"
                  title={t('catalog.viewsHelp')}
                >
                  <Eye className="size-3" aria-hidden />
                  {t('catalog.views', { count: a.views ?? 0 })}
                </span>
              </p>
              <p className="text-xs text-muted">
                {topicLabel.get(a.topic_key) ?? a.topic_key} · {a.age_band} · {a.language} · {a.country} ·{' '}
                {t('catalog.lesson', { n: a.lesson_index })} · {humanize(a.status)} · {fmtDay(a.created_at)}
              </p>
            </div>
            <div className="flex shrink-0 gap-1">
              <Button size="sm" variant="ghost" onClick={() => setEditing(a.id)}>
                {t('common.edit')}
              </Button>
              {a.status === 'archived' ? (
                <Button size="sm" variant="ghost" onClick={() => run('activate', a.id)}>
                  {t('catalog.activate')}
                </Button>
              ) : (
                <Button size="sm" variant="ghost" onClick={() => run('deactivate', a.id)}>
                  {t('common.deactivate')}
                </Button>
              )}
              <Button size="sm" variant="ghost" onClick={() => run('remove', a.id)}>
                {t('common.remove')}
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {!articles.length && <p className="p-3 text-sm text-muted">{t('common.empty')}</p>}
      <ErrorText error={act.error} />
      <Pager page={page} pageSize={pageSize} total={total} onPage={onPage} />
      {editing && (
        <Dialog title={t('common.edit')} onClose={() => setEditing(null)}>
          <EditArticle
            id={editing}
            onDone={() => {
              refresh();
              setEditing(null);
            }}
            onClose={() => setEditing(null)}
          />
        </Dialog>
      )}
    </Panel>
  );
}

function EditArticle({ id, onDone, onClose }) {
  const { t } = useAdminT();
  const q = useQuery({ queryKey: ['adminArticle', id], queryFn: () => endpoints.adminArticle(id) });
  const [values, setValues] = useState(null);
  const save = useMutation({
    mutationFn: () => {
      const body = {};
      for (const f of EDIT_FIELDS) if ((values[f] ?? '') !== (q.data[f] ?? '')) body[f] = values[f];
      return Object.keys(body).length ? endpoints.adminEditArticle(id, body) : Promise.resolve(null);
    },
    onSuccess: onDone,
  });
  if (q.isPending) return <CardSkeleton />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const v = values ?? Object.fromEntries(EDIT_FIELDS.map((f) => [f, q.data[f] ?? '']));
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!values) return onClose();
        save.mutate();
      }}
    >
      {EDIT_FIELDS.map((f) => {
        const fid = `edit-art-${f}`;
        const onChange = (e) => setValues({ ...v, [f]: e.target.value });
        return (
          <div key={f}>
            <label htmlFor={fid} className="mb-1 block text-sm font-medium">
              {humanize(f)}
            </label>
            {f === 'body_md' ? (
              <textarea
                id={fid}
                rows={12}
                className={`${inputCls} font-mono text-xs`}
                value={v[f]}
                onChange={onChange}
              />
            ) : (
              <input id={fid} className={inputCls} value={v[f]} onChange={onChange} />
            )}
          </div>
        );
      })}
      <ErrorText error={save.error} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" loading={save.isPending}>
          {t('common.save')}
        </Button>
      </div>
    </form>
  );
}
