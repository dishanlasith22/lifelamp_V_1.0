import { useMemo, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, Image as ImageIcon, Plus } from 'lucide-react';
import { ArticlePhotos } from './FeedMedia.jsx';
import { endpoints } from '../../api/endpoints.js';
import { Button } from '../../components/ui/Button.jsx';
import { CardSkeleton } from '../../components/ui/Skeleton.jsx';
import { ErrorState } from '../../components/ui/States.jsx';
import { adminApi } from '../api.js';
import { useOptions } from '../ResourceTable.jsx';
import { Dialog, ErrorText, Pager, Panel, fmtDay, humanize, inputCls, useAdminT } from '../ui.jsx';

const STATUSES = ['all', 'approved', 'draft', 'rejected', 'archived'];
const FORMATS = ['profile', 'facts-list', 'myth-vs-fact', 'how-to', 'explainer', 'story'];
const DIMENSIONS = ['language', 'thinking', 'attitude', 'knowledge', 'skills', 'values'];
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
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState(null);
  const qc = useQueryClient();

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
          <Button
            className="ms-auto"
            onClick={() => {
              setAdded(null);
              setAdding(true);
            }}
            disabled={!cat || !topic}
            title={!topic ? t('catalog.add.pickSub') : undefined}
          >
            <Plus className="size-4" aria-hidden />
            {t('catalog.add.button')}
          </Button>
        </div>
        {cat && !topic && <p className="mt-2 text-xs text-muted">{t('catalog.add.pickSub')}</p>}
        {added && (
          <p className="mt-2 text-sm" role="status">
            {t(added.status === 'draft' ? 'catalog.add.savedDraft' : 'catalog.add.savedPublished')}
          </p>
        )}
      </Panel>
      {adding && (
        <Dialog
          title={t('catalog.add.title', { sub: topicLabel.get(topic) ?? topic })}
          onClose={() => setAdding(false)}
        >
          <AddArticle
            categoryId={cat}
            topicKey={topic}
            onClose={() => setAdding(false)}
            onDone={(r) => {
              setAdded(r);
              setAdding(false);
              qc.invalidateQueries({ queryKey: ['catalogArticles'] });
              qc.invalidateQueries({ queryKey: ['adminRows', 'category_topics'] });
              qc.invalidateQueries({ queryKey: ['adminArticles'] });
              for (const k of ['s2Options', 's2Subs', 's2Titles', 's2Dashboard'])
                qc.invalidateQueries({ queryKey: [k] });
            }}
          />
        </Dialog>
      )}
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
  const [photosOf, setPhotosOf] = useState(null);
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
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setPhotosOf(a)}
                aria-label={`${t('catalog.photos.button')}: ${a.title}`}
              >
                <ImageIcon className="size-4" aria-hidden /> {t('catalog.photos.button')}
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
      {photosOf && (
        <Dialog title={t('catalog.photos.title', { title: photosOf.title })} onClose={() => setPhotosOf(null)}>
          <ArticlePhotos id={photosOf.id} />
        </Dialog>
      )}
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

/** "Source title | Author or organisation | Year" per line → source_refs. */
function parseSources(text) {
  return text
    .split(/\r?\n/)
    .map((l) => l.split('|').map((x) => x.trim()))
    .filter((p) => p[0])
    .map(([title, author, year]) => ({
      title,
      author_or_org: author ?? '',
      ...(/^\d{4}$/.test(year ?? '') ? { year: Number(year) } : {}),
      type: 'other',
    }));
}

/** Catalog → Articles → Add article: write it by hand, or let the AI write it for a new title. */
function AddArticle({ categoryId, topicKey, onDone, onClose }) {
  const { t } = useAdminT();
  const [mode, setMode] = useState('manual');
  const [v, setV] = useState({
    title: '',
    format: '',
    summary: '',
    body_md: '',
    theory_name: '',
    sources: '',
    confidence: 'medium',
    action_step: '',
    q: '',
    options: '',
    answer: 1,
    explain: '',
    dims: ['knowledge'],
    tags: '',
  });
  const set = (k) => (e) => setV((s) => ({ ...s, [k]: e.target.value }));
  const options = v.options
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean);
  const save = useMutation({
    mutationFn: () =>
      adminApi.createCatalogArticle({
        categoryId,
        topicKey,
        title: v.title.trim(),
        ...(v.format ? { format: v.format } : {}),
        mode,
        ...(mode === 'manual'
          ? {
              article: {
                summary: v.summary.trim(),
                body_md: v.body_md.trim(),
                theory_name: v.theory_name.trim(),
                source_refs: parseSources(v.sources),
                confidence: v.confidence,
                quiz: v.q.trim()
                  ? [
                      {
                        q: v.q.trim(),
                        options,
                        answer_index: Math.min(Number(v.answer) - 1, options.length - 1),
                        explain: v.explain.trim(),
                      },
                    ]
                  : [],
                action_step: v.action_step.trim(),
                dimension_tags: v.dims,
                tags: v.tags
                  .split(',')
                  .map((x) => x.trim())
                  .filter(Boolean),
              },
            }
          : {}),
      }),
    onSuccess: onDone,
  });
  const field = (k, label, { rows, required, hint, mono } = {}) => {
    const id = `add-art-${k}`;
    return (
      <div>
        <label htmlFor={id} className="mb-1 block text-sm font-medium">
          {label}
          {required && <span aria-hidden> *</span>}
        </label>
        {rows ? (
          <textarea
            id={id}
            rows={rows}
            required={required}
            className={`${inputCls} ${mono ? 'font-mono text-xs' : ''}`}
            value={v[k]}
            onChange={set(k)}
          />
        ) : (
          <input id={id} required={required} className={inputCls} value={v[k]} onChange={set(k)} />
        )}
        {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
      </div>
    );
  };
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <fieldset className="flex flex-wrap gap-4">
        <legend className="mb-1 text-sm font-medium">{t('catalog.add.how')}</legend>
        {['manual', 'ai'].map((m) => (
          <label key={m} className="flex min-h-10 items-center gap-2 text-sm">
            <input
              type="radio"
              name="add-art-mode"
              className="size-4 accent-brand-700"
              checked={mode === m}
              onChange={() => setMode(m)}
            />
            {t(`catalog.add.mode.${m}`)}
          </label>
        ))}
      </fieldset>
      {field('title', t('catalog.add.f.title'), { required: true })}
      <label className="block text-sm font-medium">
        {t('catalog.add.f.format')}
        <select className={`${inputCls} mt-1`} value={v.format} onChange={set('format')}>
          <option value="">{t('catalog.add.formatAny')}</option>
          {FORMATS.map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </select>
      </label>
      {mode === 'ai' ? (
        <p className="rounded-lg bg-subtle p-3 text-sm">{t('catalog.add.aiNote')}</p>
      ) : (
        <>
          {field('summary', t('catalog.add.f.summary'), { rows: 2, required: true })}
          {field('body_md', t('catalog.add.f.body'), {
            rows: 12,
            required: true,
            mono: true,
            hint: t('catalog.add.bodyHint'),
          })}
          {field('theory_name', t('catalog.add.f.theory'), {
            required: true,
            hint: t('catalog.add.theoryHint'),
          })}
          {field('sources', t('catalog.add.f.sources'), {
            rows: 3,
            required: true,
            hint: t('catalog.add.sourcesHint'),
          })}
          <label className="block text-sm font-medium">
            {t('catalog.add.f.confidence')}
            <select className={`${inputCls} mt-1 w-40`} value={v.confidence} onChange={set('confidence')}>
              <option value="high">high</option>
              <option value="medium">medium</option>
            </select>
          </label>
          <fieldset className="space-y-2 rounded-lg border border-line p-3">
            <legend className="px-1 text-sm font-medium">{t('catalog.add.quiz')}</legend>
            {field('q', t('catalog.add.f.question'))}
            {field('options', t('catalog.add.f.options'), { rows: 4 })}
            <label className="block text-sm font-medium">
              {t('catalog.add.f.answer')}
              <select
                className={`${inputCls} mt-1 w-28`}
                value={v.answer}
                onChange={set('answer')}
                disabled={!options.length}
              >
                {options.map((o, i) => (
                  <option key={i} value={i + 1}>
                    {i + 1}
                  </option>
                ))}
              </select>
            </label>
            {field('explain', t('catalog.add.f.explain'))}
          </fieldset>
          {field('action_step', t('catalog.add.f.action'), { hint: t('catalog.add.actionHint') })}
          <fieldset>
            <legend className="mb-1 text-sm font-medium">{t('catalog.add.f.dimensions')}</legend>
            <div className="flex flex-wrap gap-3">
              {DIMENSIONS.map((d) => (
                <label key={d} className="flex min-h-9 items-center gap-1.5 text-sm">
                  <input
                    type="checkbox"
                    className="size-4 accent-brand-700"
                    checked={v.dims.includes(d)}
                    disabled={!v.dims.includes(d) && v.dims.length >= 3}
                    onChange={(e) =>
                      setV((s) => ({
                        ...s,
                        dims: e.target.checked ? [...s.dims, d] : s.dims.filter((x) => x !== d),
                      }))
                    }
                  />
                  {humanize(d)}
                </label>
              ))}
            </div>
          </fieldset>
          {field('tags', t('catalog.add.f.tags'), { hint: t('catalog.add.tagsHint') })}
        </>
      )}
      <p className="text-xs text-muted">{t('catalog.add.reviewNote')}</p>
      <ErrorText error={save.error} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" loading={save.isPending} disabled={mode === 'manual' && !v.dims.length}>
          {t(mode === 'ai' ? 'catalog.add.submitAi' : 'catalog.add.submit')}
        </Button>
      </div>
    </form>
  );
}
