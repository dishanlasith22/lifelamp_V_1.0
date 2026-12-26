import { useState } from 'react';
import { Plus, Search, Trash2 } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '../../components/ui/Button.jsx';
import { CardSkeleton } from '../../components/ui/Skeleton.jsx';
import { ErrorState } from '../../components/ui/States.jsx';
import { adminApi } from '../api.js';
import { KeyPicker, LanguageTexts, TraitTopics, cleanTexts } from '../SettingInputs.jsx';
import { ErrorText, Panel, fmtDate, humanize, inputCls, useAdminT } from '../ui.jsx';

export const useSettings = () => useQuery({ queryKey: ['adminSettings'], queryFn: adminApi.settings });

// JSON settings get a real form when their shape is known: a map of numbers (weekly allowances,
// point costs), a list of rows (top-up packages), or one of the settings in FORMS. Anything else falls back to a
// JSON editor.
const FORMS = {
  feed_skill_categories: 'categories',
  feed_unlock_message: 'texts',
  horoscope_trait_topics: 'traits',
};
// Saved values that no longer do anything (every category is free since 0032): kept, but not shown.
const UNUSED = new Set(['extra_category_per_week']);
const isNumberMap = (v) =>
  v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every((x) => typeof x === 'number');
const isRowList = (v) =>
  Array.isArray(v) && v.length > 0 && v.every((r) => r && typeof r === 'object' && !Array.isArray(r));
const shapeOf = (s) =>
  FORMS[s.key] ??
  (s.type !== 'json' ? s.type : isNumberMap(s.value) ? 'numberMap' : isRowList(s.value) ? 'rows' : 'json');
const CUSTOM = new Set(Object.values(FORMS));

function NumberMapInput({ id, value, onChange, disabled, labelFor }) {
  return (
    <div id={id} className="grid gap-2 sm:grid-cols-2">
      {Object.entries(value)
        .filter(([k]) => !UNUSED.has(k))
        .map(([k, v]) => (
          <label key={k} className="text-xs text-muted">
            {labelFor(k)}
            <input
              type="number"
              min={0}
              step={1}
              className={`${inputCls} mt-0.5`}
              value={v ?? ''}
              disabled={disabled}
              onChange={(e) =>
                onChange({ ...value, [k]: e.target.value === '' ? '' : Number(e.target.value) })
              }
            />
          </label>
        ))}
    </div>
  );
}

function RowsInput({ id, value, onChange, disabled, labelFor }) {
  const { t } = useAdminT();
  const cols = Object.keys(value[0] ?? {});
  const set = (i, k, v) => onChange(value.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  return (
    <div id={id} className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-xs text-muted">
            {cols.map((c) => (
              <th key={c} scope="col" className="px-1 py-1 text-start font-medium">
                {labelFor(c)}
              </th>
            ))}
            <th scope="col" className="sr-only">
              {t('common.actions')}
            </th>
          </tr>
        </thead>
        <tbody>
          {value.map((r, i) => (
            <tr key={i}>
              {cols.map((c) => (
                <td key={c} className="px-1 py-0.5">
                  <input
                    aria-label={`${labelFor(c)} ${i + 1}`}
                    type={typeof value[0][c] === 'number' ? 'number' : 'text'}
                    min={0}
                    step="any"
                    className={inputCls}
                    value={r[c] ?? ''}
                    disabled={disabled}
                    onChange={(e) =>
                      set(
                        i,
                        c,
                        typeof value[0][c] === 'number'
                          ? e.target.value === ''
                            ? ''
                            : Number(e.target.value)
                          : e.target.value,
                      )
                    }
                  />
                </td>
              ))}
              <td className="px-1">
                {!disabled && value.length > 1 && (
                  <Button
                    size="sm"
                    variant="ghost"
                    type="button"
                    aria-label={t('common.remove')}
                    onClick={() => onChange(value.filter((_, j) => j !== i))}
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!disabled && (
        <Button
          size="sm"
          variant="secondary"
          type="button"
          className="mt-2"
          onClick={() =>
            onChange([
              ...value,
              Object.fromEntries(cols.map((c) => [c, typeof value[0][c] === 'number' ? 0 : ''])),
            ])
          }
        >
          <Plus className="size-4" aria-hidden /> {t('common.add')}
        </Button>
      )}
    </div>
  );
}

/** One setting with a type-appropriate input; validated again on the server. */
export function SettingEditor({ setting: s, compact = false }) {
  const { t } = useAdminT();
  const qc = useQueryClient();
  const isText = s.type === 'longtext';
  const shape = shapeOf(s);
  const labelFor = (k) => t(`settings.labels.${k}`, { defaultValue: humanize(k) });
  const [value, setValue] = useState(() =>
    shape === 'json'
      ? JSON.stringify(s.value, null, 2)
      : CUSTOM.has(shape)
        ? structuredClone(s.value ?? (shape === 'categories' ? [] : {}))
        : shape === 'numberMap' || shape === 'rows'
          ? structuredClone(s.value)
          : (s.value ?? (s.type === 'bool' ? false : '')),
  );
  const [jsonError, setJsonError] = useState(false);
  const m = useMutation({
    mutationFn: () => {
      let v = value;
      if (s.type === 'int' || s.type === 'number') v = value === '' || value === null ? null : Number(value);
      if (shape === 'json') v = JSON.parse(value);
      if (shape === 'texts') v = cleanTexts(value);
      if (s.type === 'select') v = value || null;
      return adminApi.saveSetting(s.key, v);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['adminSettings'] }),
  });
  const id = `set-${s.key}`;
  const disabled = !s.editable;
  let input;
  if (s.type === 'bool') {
    input = (
      <input
        id={id}
        type="checkbox"
        className="size-5 accent-brand-700"
        checked={Boolean(value)}
        disabled={disabled}
        onChange={(e) => setValue(e.target.checked)}
      />
    );
  } else if (s.type === 'select') {
    // Empty = null = the server default.
    input = (
      <select
        id={id}
        className={`${inputCls} w-auto`}
        value={value ?? ''}
        disabled={disabled}
        onChange={(e) => setValue(e.target.value || null)}
      >
        <option value="">{t('settings.defaultOption')}</option>
        {(s.options ?? []).map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    );
  } else if (s.type === 'int' || s.type === 'number') {
    input = (
      <input
        id={id}
        type="number"
        step={s.type === 'int' ? 1 : 'any'}
        className={`${inputCls} w-40`}
        value={value ?? ''}
        disabled={disabled}
        onChange={(e) => setValue(e.target.value)}
      />
    );
  } else if (shape === 'numberMap') {
    input = (
      <NumberMapInput id={id} value={value} onChange={setValue} disabled={disabled} labelFor={labelFor} />
    );
  } else if (shape === 'rows') {
    input = <RowsInput id={id} value={value} onChange={setValue} disabled={disabled} labelFor={labelFor} />;
  } else if (shape === 'categories') {
    input = (
      <KeyPicker
        source="life_category_keys"
        label={labelFor(s.key)}
        value={value}
        onChange={setValue}
        disabled={disabled}
      />
    );
  } else if (shape === 'texts') {
    input = <LanguageTexts value={value} onChange={setValue} disabled={disabled} />;
  } else if (shape === 'traits') {
    input = <TraitTopics value={value} defaults={s.defaults} onChange={setValue} disabled={disabled} />;
  } else if (isText) {
    input = (
      <textarea
        id={id}
        rows={6}
        className={inputCls}
        value={value}
        disabled={disabled}
        onChange={(e) => setValue(e.target.value)}
      />
    );
  } else {
    input = (
      <textarea
        id={id}
        rows={compact ? 4 : 6}
        className={`${inputCls} font-mono text-xs`}
        value={value}
        disabled={disabled}
        onChange={(e) => {
          setValue(e.target.value);
          try {
            JSON.parse(e.target.value);
            setJsonError(false);
          } catch {
            setJsonError(true);
          }
        }}
      />
    );
  }
  return (
    <form
      className="rounded-xl border border-line p-3"
      onSubmit={(e) => {
        e.preventDefault();
        m.mutate();
      }}
    >
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
        {shape === 'numberMap' || shape === 'rows' || CUSTOM.has(shape) ? (
          <span className="text-sm font-semibold">{labelFor(s.key)}</span>
        ) : (
          <label htmlFor={id} className="text-sm font-semibold">
            {labelFor(s.key)}
          </label>
        )}
        <span className="text-xs text-muted">
          {s.role === 'super_admin' && `${t('settings.superOnly')} · `}
          {s.updated_at && t('settings.lastChanged', { date: fmtDate(s.updated_at) })}
        </span>
      </div>
      {t(`settings.help.${s.key}`, { defaultValue: '' }) && (
        <p className="mb-1.5 text-xs text-muted">
          {t(`settings.help.${s.key}`, { skipInterpolation: true })}
        </p>
      )}
      {input}
      {jsonError && <p className="text-xs text-red-700 dark:text-red-300">{t('common.jsonInvalid')}</p>}
      <ErrorText error={m.error} />
      {s.editable && (
        <div className="mt-2 flex justify-end">
          <Button size="sm" type="submit" loading={m.isPending} disabled={jsonError}>
            {m.isSuccess ? t('common.saved') : t('common.save')}
          </Button>
        </div>
      )}
    </form>
  );
}

export function SettingsGroups({ groups, search = '' }) {
  const { t } = useAdminT();
  const q = useSettings();
  if (q.isPending) return <CardSkeleton />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (s) => {
    const text = [
      s.key,
      t(`settings.labels.${s.key}`, { defaultValue: humanize(s.key) }),
      t(`settings.help.${s.key}`, { defaultValue: '' }),
      t(`settings.groups.${s.group}`),
    ]
      .join(' ')
      .toLowerCase();
    return words.every((w) => text.includes(w));
  };
  const shown = groups
    .map((g) => [g, q.data.settings.filter((s) => s.group === g && matches(s))])
    .filter(([, items]) => items.length);
  if (!shown.length) return <p className="text-sm text-muted">{t('settings.nothingFound')}</p>;
  return shown.map(([g, items]) => {
    return (
      <Panel key={g} title={t(`settings.groups.${g}`)}>
        <div className="grid gap-3 lg:grid-cols-2">
          {items.map((s) => (
            <SettingEditor key={`${s.key}-${s.updated_at}`} setting={s} compact />
          ))}
        </div>
      </Panel>
    );
  });
}

const PAGE_GROUPS = [
  'pi',
  'feed',
  'studio',
  'retention',
  'safety',
  'matching',
  'ads',
  'unlock',
  'plan',
  'stars',
  'ai',
];
// Shown on their own pages (Tokens & pricing, Photo studio), but the search here finds them too.
const OTHER_GROUPS = ['pricing', 'photos'];

export default function SettingsPage() {
  const { t } = useAdminT();
  const [search, setSearch] = useState('');
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">{t('nav.settings')}</h1>
      <label className="relative block max-w-xl">
        <span className="sr-only">{t('settings.search')}</span>
        <Search
          className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted"
          aria-hidden
        />
        <input
          type="search"
          className={`${inputCls} h-11 ps-9`}
          placeholder={t('settings.search')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </label>
      <SettingsGroups
        search={search}
        groups={search.trim() ? [...PAGE_GROUPS, ...OTHER_GROUPS] : PAGE_GROUPS}
      />
    </div>
  );
}
