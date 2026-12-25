import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '../../components/ui/Button.jsx';
import { CardSkeleton } from '../../components/ui/Skeleton.jsx';
import { ErrorState } from '../../components/ui/States.jsx';
import { adminApi } from '../api.js';
import { ErrorText, Panel, fmtDate, humanize, inputCls, useAdminT } from '../ui.jsx';

export const useSettings = () => useQuery({ queryKey: ['adminSettings'], queryFn: adminApi.settings });

// JSON settings get a real form when their shape is known: a map of numbers (weekly allowances,
// point costs) or a list of rows (top-up packages). Anything else falls back to a JSON editor.
const isNumberMap = (v) =>
  v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every((x) => typeof x === 'number');
const isRowList = (v) =>
  Array.isArray(v) && v.length > 0 && v.every((r) => r && typeof r === 'object' && !Array.isArray(r));
const shapeOf = (s) =>
  s.type !== 'json' ? s.type : isNumberMap(s.value) ? 'numberMap' : isRowList(s.value) ? 'rows' : 'json';

function NumberMapInput({ id, value, onChange, disabled, labelFor }) {
  return (
    <div id={id} className="grid gap-2 sm:grid-cols-2">
      {Object.entries(value).map(([k, v]) => (
        <label key={k} className="text-xs text-muted">
          {labelFor(k)}
          <input
            type="number"
            min={0}
            step={1}
            className={`${inputCls} mt-0.5`}
            value={v ?? ''}
            disabled={disabled}
            onChange={(e) => onChange({ ...value, [k]: e.target.value === '' ? '' : Number(e.target.value) })}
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
        {shape === 'numberMap' || shape === 'rows' ? (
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
        <p className="mb-1.5 text-xs text-muted">{t(`settings.help.${s.key}`)}</p>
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

export function SettingsGroups({ groups }) {
  const { t } = useAdminT();
  const q = useSettings();
  if (q.isPending) return <CardSkeleton />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  return groups.map((g) => {
    const items = q.data.settings.filter((s) => s.group === g);
    if (!items.length) return null;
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

export default function SettingsPage() {
  const { t } = useAdminT();
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">{t('nav.settings')}</h1>
      <SettingsGroups
        groups={[
          'pi',
          'feed',
          'studio',
          'categories',
          'retention',
          'safety',
          'matching',
          'ads',
          'unlock',
          'plan',
          'stars',
          'ai',
        ]}
      />
    </div>
  );
}
