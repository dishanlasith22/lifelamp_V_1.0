import { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Plus, X } from 'lucide-react';
import { LANGUAGES, getLanguage } from '../lib/languages.js';
import { adminApi } from './api.js';
import { humanize, inputCls, useAdminT } from './ui.jsx';

// Forms for the settings whose value is a structure (so admins never edit JSON).

const useOptions = (ref) =>
  useQuery({
    queryKey: ['adminOptions', ref],
    queryFn: () => adminApi.options(ref).then((r) => r.options),
    staleTime: 5 * 60_000,
  });

/** "Anger management (anger_management)" → "Anger management" */
const nameOf = (o) => o.label.replace(` (${o.value})`, '');

/** A list of keys shown by name: remove with ×, add by searching. `source` = an admin option list. */
export function KeyPicker({ value, onChange, disabled, source, label, max = 30 }) {
  const { t } = useAdminT();
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState('');
  const options = useOptions(source);
  const list = options.data ?? [];
  const names = new Map(list.map((o) => [o.value, nameOf(o)]));
  const show = (k) => names.get(k) ?? humanize(k);
  const needle = q.trim().toLowerCase();
  const found = list
    .filter((o) => !value.includes(o.value) && o.label.toLowerCase().includes(needle))
    .slice(0, 8);
  return (
    <div>
      <ul className="flex flex-wrap gap-1.5">
        {value.map((k) => (
          <li
            key={k}
            className="inline-flex items-center gap-1 rounded-full bg-brand-50 py-1 ps-3 pe-1.5 text-sm dark:bg-brand-800/30"
          >
            {show(k)}
            {!disabled && (
              <button
                type="button"
                className="inline-flex size-7 items-center justify-center rounded-full hover:bg-black/10"
                aria-label={t('settings.removeItem', { name: show(k) })}
                onClick={() => onChange(value.filter((x) => x !== k))}
              >
                <X className="size-3.5" aria-hidden />
              </button>
            )}
          </li>
        ))}
        {value.length === 0 && <li className="py-1 text-sm text-muted">{t('settings.noneChosen')}</li>}
        {!disabled && !adding && value.length < max && (
          <li>
            <button
              type="button"
              className="inline-flex min-h-9 items-center gap-1 rounded-full border border-line px-3 text-sm font-semibold"
              aria-label={t('settings.addTo', { name: label })}
              onClick={() => setAdding(true)}
            >
              <Plus className="size-3.5" aria-hidden /> {t('common.add')}
            </button>
          </li>
        )}
      </ul>
      {adding && !disabled && value.length < max && (
        <div className="mt-2 rounded-lg border border-line p-2">
          <div className="flex gap-2">
            <input
              type="search"
              className={inputCls}
              aria-label={t('settings.searchIn', { name: label })}
              placeholder={t('settings.typeToSearch')}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
            />
            <button
              type="button"
              className="px-2 text-sm font-semibold"
              onClick={() => (setAdding(false), setQ(''))}
            >
              {t('settings.done')}
            </button>
          </div>
          <ul className="mt-1">
            {found.map((o) => (
              <li key={o.value}>
                <button
                  type="button"
                  className="w-full rounded px-2 py-2 text-start text-sm hover:bg-black/5 dark:hover:bg-white/10"
                  onClick={() => (onChange([...value, o.value]), setQ(''))}
                >
                  {nameOf(o)}
                </button>
              </li>
            ))}
            {options.isError && <li className="p-2 text-sm text-muted">{t('settings.listFailed')}</li>}
            {options.isSuccess && found.length === 0 && (
              <li className="p-2 text-sm text-muted">{t('settings.nothingFound')}</li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

/** One text per language: { en: '...', si: '...' }. English always shows; others can be added or emptied. */
export function LanguageTexts({ value, onChange, disabled }) {
  const { t } = useAdminT();
  const id = useId();
  const codes = LANGUAGES.map((l) => l.code).filter((c) => c === 'en' || c in value);
  const rest = LANGUAGES.filter((l) => !codes.includes(l.code));
  return (
    <div className="space-y-2">
      {codes.map((c) => (
        <div key={c}>
          <label htmlFor={`${id}-${c}`} className="text-xs text-muted">
            {getLanguage(c).native}
          </label>
          <textarea
            id={`${id}-${c}`}
            rows={4}
            dir="auto"
            className={inputCls}
            value={value[c] ?? ''}
            disabled={disabled}
            onChange={(e) => onChange({ ...value, [c]: e.target.value })}
          />
        </div>
      ))}
      {!disabled && rest.length > 0 && (
        <select
          className={`${inputCls} w-auto`}
          aria-label={t('settings.addLanguage')}
          value=""
          onChange={(e) => e.target.value && onChange({ ...value, [e.target.value]: '' })}
        >
          <option value="">{t('settings.addLanguage')}</option>
          {rest.map((l) => (
            <option key={l.code} value={l.code}>
              {l.native}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

/** Languages left empty are not saved (they fall back to English). */
export const cleanTexts = (v) => Object.fromEntries(Object.entries(v).filter(([, s]) => s.trim()));

/** My Stars trait → the lessons a weak rating feeds. A trait that was never changed shows its default. */
export function TraitTopics({ value, defaults, onChange, disabled }) {
  const { t: tApp } = useTranslation();
  const keys = [...new Set([...Object.keys(defaults ?? {}), ...Object.keys(value)])];
  return (
    <ul className="max-h-96 divide-y divide-line overflow-y-auto rounded-lg border border-line px-3">
      {keys.map((k) => {
        const name = tApp(`stars.traits.name.${k}`, { defaultValue: humanize(k) });
        return (
          <li key={k} className="py-2">
            <p className="mb-1 text-sm font-medium">{name}</p>
            <KeyPicker
              source="taxonomy"
              label={name}
              max={4}
              value={value[k] ?? defaults?.[k] ?? []}
              disabled={disabled}
              onChange={(v) => onChange({ ...value, [k]: v })}
            />
          </li>
        );
      })}
    </ul>
  );
}
