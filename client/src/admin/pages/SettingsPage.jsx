import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '../../components/ui/Button.jsx';
import { CardSkeleton } from '../../components/ui/Skeleton.jsx';
import { ErrorState } from '../../components/ui/States.jsx';
import { adminApi } from '../api.js';
import { ErrorText, Panel, fmtDate, humanize, inputCls, useAdminT } from '../ui.jsx';

export const useSettings = () => useQuery({ queryKey: ['adminSettings'], queryFn: adminApi.settings });

/** One setting with a type-appropriate input; validated again on the server. */
export function SettingEditor({ setting: s, compact = false }) {
  const { t } = useAdminT();
  const qc = useQueryClient();
  const isText = s.type === 'longtext';
  const [value, setValue] = useState(() =>
    s.type === 'json' && !isText
      ? JSON.stringify(s.value, null, 2)
      : (s.value ?? (s.type === 'bool' ? false : '')),
  );
  const [jsonError, setJsonError] = useState(false);
  const m = useMutation({
    mutationFn: () => {
      let v = value;
      if (s.type === 'int' || s.type === 'number') v = value === '' || value === null ? null : Number(value);
      if (s.type === 'json' && !isText) v = JSON.parse(value);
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
        <label htmlFor={id} className="text-sm font-semibold">
          {humanize(s.key)} <code className="text-xs font-normal text-muted">{s.key}</code>
        </label>
        <span className="text-xs text-muted">
          {s.role === 'super_admin' && `${t('settings.superOnly')} · `}
          {s.updated_at && t('settings.lastChanged', { date: fmtDate(s.updated_at) })}
        </span>
      </div>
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
      <SettingsGroups groups={['feed', 'categories', 'retention', 'safety', 'matching', 'plan', 'ai']} />
    </div>
  );
}
