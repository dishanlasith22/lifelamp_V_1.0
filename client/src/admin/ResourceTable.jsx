import { useMemo, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, History, Plus, Search } from 'lucide-react';
import { Button } from '../components/ui/Button.jsx';
import { CardSkeleton } from '../components/ui/Skeleton.jsx';
import { ErrorState } from '../components/ui/States.jsx';
import { LANGUAGE_CODES } from '../lib/languages.js';
import { adminApi } from './api.js';
import { CsvButton, Dialog, ErrorText, Pager, Panel, fmtDate, humanize, inputCls, useAdminT } from './ui.jsx';

/** Option list for a ref field ({value, label}), shared through the query cache. */
export function useOptions(ref) {
  return useQuery({
    queryKey: ['adminOptions', ref],
    queryFn: () => adminApi.options(ref).then((r) => r.options),
    enabled: Boolean(ref),
    staleTime: 5 * 60_000,
  });
}

function display(field, value, optionLabels) {
  if (value == null || value === '') return '—';
  switch (field.type) {
    case 'labels':
      return value.en ?? Object.values(value)[0] ?? '—';
    case 'bool':
      return value ? '✓' : '—';
    case 'tags':
      return value.join(', ');
    case 'json':
      return JSON.stringify(value);
    case 'ref':
      return optionLabels?.get(value) ?? String(value);
    default:
      return String(value);
  }
}

function RefCell({ field, value }) {
  const opts = useOptions(field.ref);
  const map = useMemo(() => new Map((opts.data ?? []).map((o) => [o.value, o.label])), [opts.data]);
  return display(field, value, map);
}

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------
function LabelsInput({ value, onChange, disabled, id }) {
  const { t } = useAdminT();
  const [more, setMore] = useState(false);
  const v = value ?? {};
  const set = (lang, text) => {
    const next = { ...v, [lang]: text };
    if (!text) delete next[lang];
    onChange(next);
  };
  const others = LANGUAGE_CODES.filter((c) => c !== 'en');
  const filled = others.filter((c) => v[c]);
  const shown = more ? others : filled;
  return (
    <div className="space-y-1.5">
      <input
        id={id}
        className={inputCls}
        value={v.en ?? ''}
        onChange={(e) => set('en', e.target.value)}
        disabled={disabled}
        placeholder={t('common.english')}
      />
      {shown.map((c) => (
        <label key={c} className="flex items-center gap-2">
          <span className="w-9 shrink-0 text-xs font-semibold uppercase text-muted">{c}</span>
          <input
            className={inputCls}
            value={v[c] ?? ''}
            onChange={(e) => set(c, e.target.value)}
            disabled={disabled}
            lang={c}
          />
        </label>
      ))}
      {!more && (
        <button
          type="button"
          className="text-xs font-medium text-brand-700 underline dark:text-brand-200"
          onClick={() => setMore(true)}
        >
          {t('common.moreLanguages')} ({filled.length}/{others.length})
        </button>
      )}
    </div>
  );
}

function JsonInput({ value, onChange, disabled, id, onValidity }) {
  const { t } = useAdminT();
  const [text, setText] = useState(() => (value == null ? '' : JSON.stringify(value, null, 2)));
  const [bad, setBad] = useState(false);
  return (
    <div>
      <textarea
        id={id}
        rows={5}
        className={`${inputCls} font-mono text-xs`}
        value={text}
        disabled={disabled}
        onChange={(e) => {
          setText(e.target.value);
          try {
            onChange(e.target.value.trim() ? JSON.parse(e.target.value) : null);
            setBad(false);
            onValidity?.(true);
          } catch {
            setBad(true);
            onValidity?.(false);
          }
        }}
      />
      {bad && <p className="text-xs text-red-700 dark:text-red-300">{t('common.jsonInvalid')}</p>}
    </div>
  );
}

export const NEW_OPTION = '__new__';

function RefSelect({ field, value, onChange, disabled, id, allowNew }) {
  const { t } = useAdminT();
  const opts = useOptions(field.ref);
  return (
    <select
      id={id}
      className={inputCls}
      value={value ?? ''}
      disabled={disabled || opts.isPending}
      onChange={(e) => onChange(e.target.value || null)}
    >
      <option value="">{field.required ? '' : '—'}</option>
      {allowNew && <option value={NEW_OPTION}>{t('common.newSubcategory')}</option>}
      {(opts.data ?? []).map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function FieldInput({ field, value, onChange, disabled, id, onValidity, allowNew }) {
  const common = { id, disabled };
  switch (field.type) {
    case 'bool':
      return (
        <input
          {...common}
          type="checkbox"
          className="size-5 accent-brand-700"
          checked={Boolean(value)}
          onChange={(e) => onChange(e.target.checked)}
        />
      );
    case 'int':
    case 'number':
      return (
        <input
          {...common}
          type="number"
          className={inputCls}
          min={field.min}
          max={field.max}
          step={field.type === 'int' ? 1 : 'any'}
          value={value ?? ''}
          onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
        />
      );
    case 'enum':
      return (
        <select
          {...common}
          className={inputCls}
          value={value ?? ''}
          onChange={(e) => onChange(e.target.value || null)}
        >
          {!field.required && <option value="">—</option>}
          {field.required && value == null && <option value="" />}
          {field.options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      );
    case 'labels':
      return <LabelsInput {...common} value={value} onChange={onChange} />;
    case 'json':
      return <JsonInput {...common} value={value} onChange={onChange} onValidity={onValidity} />;
    case 'longtext':
      return (
        <textarea
          {...common}
          rows={8}
          className={inputCls}
          maxLength={field.maxLength}
          value={value ?? ''}
          onChange={(e) => onChange(e.target.value)}
        />
      );
    case 'tags':
      return (
        <input
          {...common}
          className={inputCls}
          defaultValue={(value ?? []).join(', ')}
          onChange={(e) =>
            onChange(
              e.target.value
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean),
            )
          }
        />
      );
    case 'ref':
      return <RefSelect {...common} field={field} value={value} onChange={onChange} allowNew={allowNew} />;
    case 'date':
      return (
        <input
          {...common}
          type="date"
          className={inputCls}
          value={value ?? ''}
          onChange={(e) => onChange(e.target.value || null)}
        />
      );
    default: {
      const listId = field.suggestions ? `${id}-list` : undefined;
      return (
        <>
          <input
            {...common}
            className={inputCls}
            maxLength={field.maxLength}
            list={listId}
            value={value ?? ''}
            onChange={(e) => onChange(e.target.value)}
          />
          {listId && (
            <datalist id={listId}>
              {field.suggestions.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          )}
        </>
      );
    }
  }
}

function RowForm({ meta, row, fixed, onDone, onClose }) {
  const { t } = useAdminT();
  const creating = !row;
  const [values, setValues] = useState(() => {
    if (row) return Object.fromEntries(meta.fields.map((f) => [f.name, row[f.name]]));
    return Object.fromEntries(
      meta.fields.map((f) => [f.name, fixed?.[f.name] ?? f.default ?? (f.type === 'bool' ? false : null)]),
    );
  });
  const [jsonOk, setJsonOk] = useState(true);
  // "+ New sub category": a typed name instead of picking an existing topic (creatable ref fields).
  const [newTopic, setNewTopic] = useState({ label_en: '', label_si: '' });
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: () => {
      const body = {};
      for (const f of meta.fields) {
        if (!creating && f.immutable) continue;
        const v = values[f.name];
        if (creating && (v === null || v === undefined || v === '')) continue;
        if (!creating && JSON.stringify(v) === JSON.stringify(row[f.name])) continue;
        if (v === NEW_OPTION) {
          body.new_topic = {
            label_en: newTopic.label_en.trim(),
            ...(newTopic.label_si.trim() ? { label_si: newTopic.label_si.trim() } : {}),
          };
          continue;
        }
        body[f.name] = v;
      }
      return creating ? adminApi.createRow(meta.name, body) : adminApi.updateRow(meta.name, row._id, body);
    },
    onSuccess: () => {
      if (Object.values(values).includes(NEW_OPTION)) qc.invalidateQueries({ queryKey: ['adminOptions'] });
      onDone();
      onClose();
    },
  });
  const readOnly = !meta.canEdit;
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      {readOnly && <p className="text-sm text-muted">{t('common.readOnly')}</p>}
      {meta.fields.map((f) => {
        const id = `f-${meta.name}-${f.name}`;
        const locked = readOnly || (!creating && f.immutable) || (creating && fixed?.[f.name] !== undefined);
        return (
          <div key={f.name} className={f.type === 'bool' ? 'flex items-center gap-2' : ''}>
            <label
              htmlFor={id}
              className={`text-sm font-medium ${f.type === 'bool' ? 'order-2' : 'mb-1 block'}`}
            >
              {humanize(f.name)}
              {f.required && f.type !== 'bool' && <span aria-hidden> *</span>}
            </label>
            <FieldInput
              field={f}
              id={id}
              value={values[f.name]}
              disabled={locked}
              allowNew={creating && f.creatable}
              onValidity={setJsonOk}
              onChange={(v) => setValues((s) => ({ ...s, [f.name]: v }))}
            />
            {creating && f.creatable && values[f.name] === NEW_OPTION && (
              <div className="mt-2 space-y-2 rounded-lg border border-line p-3">
                <label htmlFor={`${id}-new-en`} className="block text-sm font-medium">
                  {t('common.newNameEn')} <span aria-hidden>*</span>
                </label>
                <input
                  id={`${id}-new-en`}
                  className={inputCls}
                  required
                  minLength={2}
                  maxLength={120}
                  value={newTopic.label_en}
                  onChange={(e) => setNewTopic((s) => ({ ...s, label_en: e.target.value }))}
                />
                <label htmlFor={`${id}-new-si`} className="block text-sm font-medium">
                  {t('common.newNameSi')}
                </label>
                <input
                  id={`${id}-new-si`}
                  className={inputCls}
                  maxLength={120}
                  value={newTopic.label_si}
                  onChange={(e) => setNewTopic((s) => ({ ...s, label_si: e.target.value }))}
                />
                <p className="text-xs text-muted">{t('common.newSubcategoryHelp')}</p>
              </div>
            )}
            {f.help && <p className="mt-0.5 text-xs text-muted">{t(`help.${f.help}`)}</p>}
          </div>
        );
      })}
      <ErrorText error={save.error} />
      {!readOnly && (
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" loading={save.isPending} disabled={!jsonOk}>
            {t('common.save')}
          </Button>
        </div>
      )}
    </form>
  );
}

function HistoryList({ name, id }) {
  const { t } = useAdminT();
  const q = useQuery({ queryKey: ['adminHistory', name, id], queryFn: () => adminApi.history(name, id) });
  if (q.isPending) return <CardSkeleton />;
  if (q.isError) return <ErrorState error={q.error} />;
  if (!q.data.history.length) return <p className="text-sm text-muted">{t('common.noHistory')}</p>;
  return (
    <ol className="space-y-3">
      {q.data.history.map((h) => (
        <li key={h.id} className="rounded-xl border border-line p-3 text-sm">
          <p className="text-xs text-muted">
            {fmtDate(h.created_at)} · {h.action}
          </p>
          {h.metadata?.after &&
            Object.entries(h.metadata.after).map(([k, v]) => (
              <div key={k} className="mt-1">
                <p className="font-medium">{humanize(k)}</p>
                <pre className="whitespace-pre-wrap break-words rounded bg-subtle p-2 text-xs">
                  {typeof v === 'string' ? v : JSON.stringify(v, null, 2)}
                </pre>
              </div>
            ))}
        </li>
      ))}
    </ol>
  );
}

/**
 * Generic searchable / filterable / sortable / paginated editor for one admin resource.
 * `fixed`: filters locked by the page (e.g. a category's topics) and prefilled on create.
 */
export function ResourceTable({ name, title, description, fixed, pageSize = 25 }) {
  const { t } = useAdminT();
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState({});
  const [sort, setSort] = useState(null);
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState(null); // row | 'new'
  const [history, setHistory] = useState(null);
  const fixedParams = Object.fromEntries(Object.entries(fixed ?? {}).map(([k, v]) => [`f_${k}`, v]));
  const params = { q: search, ...filters, ...fixedParams, sort: sort?.col, dir: sort?.dir, page, pageSize };
  const list = useQuery({
    queryKey: ['adminRows', name, params],
    queryFn: () => adminApi.rows(name, params),
    placeholderData: keepPreviousData,
  });
  const remove = useMutation({
    mutationFn: (row) => adminApi.removeRow(name, row._id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['adminRows', name] }),
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['adminRows', name] });
    qc.invalidateQueries({ queryKey: ['adminOptions'] });
  };

  if (list.isPending) return <CardSkeleton />;
  if (list.isError) return <ErrorState error={list.error} onRetry={() => list.refetch()} />;
  const { meta, rows, total } = list.data;
  const cols = meta.fields.filter((f) => f.list && !(fixed && f.name in fixed));
  const filterFields = meta.fields.filter((f) => f.filter && !(fixed && f.name in fixed));
  const sortable = (f) => !['labels', 'json', 'tags'].includes(f.type);

  return (
    <Panel
      title={title}
      description={description}
      actions={
        <>
          <CsvButton
            name={name}
            columns={['_id', ...meta.fields.map((f) => f.name)]}
            getRows={() => adminApi.rows(name, { ...params, page: 1, pageSize: 1000 }).then((r) => r.rows)}
          />
          {meta.canCreate && (
            <Button size="sm" onClick={() => setEditing('new')}>
              <Plus className="size-4" aria-hidden /> {t('common.add')}
            </Button>
          )}
        </>
      }
    >
      <div className="mb-3 flex flex-wrap items-end gap-2">
        {meta.search && (
          <form
            className="flex gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              setSearch(q);
              setPage(1);
            }}
          >
            <label className="sr-only" htmlFor={`s-${name}`}>
              {t('common.search')}
            </label>
            <input
              id={`s-${name}`}
              className={`${inputCls} w-48`}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t('common.search')}
            />
            <Button size="sm" variant="secondary" type="submit" aria-label={t('common.search')}>
              <Search className="size-4" aria-hidden />
            </Button>
          </form>
        )}
        {filterFields.map((f) => (
          <FilterSelect
            key={f.name}
            field={f}
            value={filters[`f_${f.name}`] ?? ''}
            onChange={(v) => {
              setFilters((s) => ({ ...s, [`f_${f.name}`]: v }));
              setPage(1);
            }}
          />
        ))}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line text-xs text-muted">
              {cols.map((f) => (
                <th
                  key={f.name}
                  scope="col"
                  className="px-2 py-1.5 text-start font-medium"
                  aria-sort={
                    sort?.col === f.name ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined
                  }
                >
                  {sortable(f) ? (
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 hover:text-ink"
                      onClick={() =>
                        setSort((s) => ({
                          col: f.name,
                          dir: s?.col === f.name && s.dir === 'asc' ? 'desc' : 'asc',
                        }))
                      }
                    >
                      {humanize(f.name)}
                      {sort?.col === f.name &&
                        (sort.dir === 'asc' ? (
                          <ArrowUp className="size-3" aria-hidden />
                        ) : (
                          <ArrowDown className="size-3" aria-hidden />
                        ))}
                    </button>
                  ) : (
                    humanize(f.name)
                  )}
                </th>
              ))}
              <th scope="col" className="px-2 py-1.5 text-end font-medium">
                {t('common.actions')}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r._id} className={`border-b border-line/60 ${r.active === false ? 'opacity-60' : ''}`}>
                {cols.map((f) => (
                  <td
                    key={f.name}
                    className="max-w-[16rem] truncate px-2 py-1.5"
                    title={typeof r[f.name] === 'string' ? r[f.name] : undefined}
                  >
                    {f.type === 'ref' ? <RefCell field={f} value={r[f.name]} /> : display(f, r[f.name])}
                    {f.badge && r[f.badge] != null && (
                      <span className="ms-2 rounded-full bg-subtle px-1.5 py-0.5 text-[11px] text-muted">
                        {t(`catalog.${f.badge === 'article_count' ? 'articleCount' : f.badge}`, {
                          count: r[f.badge],
                        })}
                      </span>
                    )}
                  </td>
                ))}
                <td className="whitespace-nowrap px-2 py-1 text-end">
                  <Button size="sm" variant="ghost" onClick={() => setEditing(r)}>
                    {meta.canEdit ? t('common.edit') : t('common.details')}
                  </Button>
                  {meta.history && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setHistory(r)}
                      aria-label={t('common.history')}
                    >
                      <History className="size-4" aria-hidden />
                    </Button>
                  )}
                  {meta.remove && r.active !== false && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        window.confirm(
                          t(meta.remove === 'hard' ? 'common.confirmRemove' : 'common.confirmDeactivate'),
                        ) && remove.mutate(r)
                      }
                    >
                      {meta.remove === 'hard' ? t('common.remove') : t('common.deactivate')}
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p className="p-3 text-sm text-muted">{t('common.empty')}</p>}
      </div>
      <ErrorText error={remove.error} />
      <Pager page={page} pageSize={pageSize} total={total} onPage={setPage} />
      {editing && (
        <Dialog
          title={editing === 'new' ? `${t('common.add')} · ${title}` : `${title}`}
          onClose={() => setEditing(null)}
        >
          <RowForm
            meta={meta}
            row={editing === 'new' ? null : editing}
            fixed={fixed}
            onDone={refresh}
            onClose={() => setEditing(null)}
          />
        </Dialog>
      )}
      {history && (
        <Dialog title={`${t('common.history')} · ${history._id}`} onClose={() => setHistory(null)}>
          <HistoryList name={name} id={history._id} />
        </Dialog>
      )}
    </Panel>
  );
}

function FilterSelect({ field, value, onChange }) {
  const { t } = useAdminT();
  const opts = useOptions(field.type === 'ref' ? field.ref : null);
  const id = `flt-${field.name}`;
  let options = [];
  if (field.type === 'bool')
    options = [
      ['true', t('common.yes')],
      ['false', t('common.no')],
    ];
  else if (field.type === 'enum') options = field.options.map((o) => [o, o]);
  else if (field.type === 'ref') options = (opts.data ?? []).map((o) => [o.value, o.label]);
  else if (field.suggestions) options = field.suggestions.map((o) => [o, o]);
  return (
    <label htmlFor={id} className="text-xs text-muted">
      {humanize(field.name)}
      <select
        id={id}
        className={`${inputCls} mt-0.5 w-40`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">{t('common.all')}</option>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );
}
