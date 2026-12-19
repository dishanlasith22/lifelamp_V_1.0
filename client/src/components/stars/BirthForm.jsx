import { useEffect, useId, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Lock, MapPin, X } from 'lucide-react';
import { endpoints } from '../../api/endpoints.js';
import { useAuth } from '../../lib/auth.jsx';
import { toDateInput } from '../../lib/dates.js';
import { Card } from '../ui/Card.jsx';
import { Button } from '../ui/Button.jsx';

const TERMS = ['cultural', 'notAdvice', 'ownOnly', 'privacy', 'feed', 'jobs', 'visibility', 'edits'];
const INPUT = 'h-11 w-full rounded-xl border border-line bg-card px-3';

function useDebounced(value, ms) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

function PlacePicker({ value, onChange }) {
  const { t } = useTranslation();
  const { session } = useAuth();
  const country = session?.user?.country ?? null;
  const [q, setQ] = useState('');
  const [all, setAll] = useState(!country);
  const debounced = useDebounced(q.trim(), 300);
  const listId = useId();
  const places = useQuery({
    queryKey: ['stars-places', debounced, all ? null : country],
    queryFn: () => endpoints.starsPlaces(debounced, all ? null : country),
    enabled: debounced.length >= 2 && !value,
    staleTime: 5 * 60_000,
  });
  const label = (p) => [p.name, p.admin1, p.country].filter(Boolean).join(', ');

  if (value) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-line bg-chip px-3 py-2">
        <MapPin className="size-4 shrink-0 text-brand-700 dark:text-brand-200" aria-hidden />
        <span className="flex-1 text-sm">{t('stars.form.chosen', { place: label(value) })}</span>
        <Button type="button" variant="ghost" size="sm" onClick={() => onChange(null)}>
          <X className="size-4" aria-hidden /> {t('stars.form.change')}
        </Button>
      </div>
    );
  }
  const rows = places.data?.places ?? [];
  return (
    <div>
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={t('stars.form.placeHolder')}
        autoComplete="off"
        role="combobox"
        aria-expanded={rows.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        className={INPUT}
      />
      <p className="mt-1 text-xs text-muted">{t('stars.form.placeHint')}</p>
      {country && (
        <label className="mt-1 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
          {t('stars.form.allCountries')}
        </label>
      )}
      {debounced.length >= 2 && (
        <ul
          id={listId}
          role="listbox"
          className="mt-2 max-h-64 overflow-y-auto rounded-xl border border-line"
        >
          {places.isFetching && <li className="px-3 py-2 text-sm text-muted">{t('stars.form.searching')}</li>}
          {!places.isFetching && rows.length === 0 && (
            <li className="px-3 py-2 text-sm text-muted">{t('stars.form.noPlaces')}</li>
          )}
          {rows.map((p) => (
            <li key={p.id} role="option" aria-selected={false}>
              <button
                type="button"
                onClick={() => onChange(p)}
                className="flex w-full items-center gap-2 px-3 py-2 text-start text-sm hover:bg-hover"
              >
                <MapPin className="size-4 shrink-0 text-muted" aria-hidden />
                {label(p)}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Terms + birth details. The details live only in this component's state and the one PUT request.
 * @param {{termsVersion:string, maxEdits:number, correcting:boolean, onSaved:(data:any)=>void, onError?:(e:any)=>void, onCancel?:()=>void}} props
 */
export function BirthForm({ termsVersion, maxEdits, correcting, onSaved, onError, onCancel }) {
  const { t } = useTranslation();
  const [agree, setAgree] = useState(false);
  const [date, setDate] = useState('');
  const [accuracy, setAccuracy] = useState('exact');
  const [time, setTime] = useState('');
  const [place, setPlace] = useState(null);
  const [localError, setLocalError] = useState(null);

  const save = useMutation({
    mutationFn: () => {
      const [year, month, day] = date.split('-').map(Number);
      const [hour, minute] = time ? time.split(':').map(Number) : [null, null];
      return endpoints.saveStars({
        acceptTerms: agree,
        termsVersion,
        date: { year, month, day },
        timeAccuracy: accuracy,
        time: accuracy === 'unknown' ? null : { hour, minute },
        placeId: place.id,
      });
    },
    onSuccess: (data) => {
      // Forget the birth details on this screen too.
      setDate('');
      setTime('');
      setPlace(null);
      onSaved(data);
    },
    onError: (e) => onError?.(e),
  });

  const submit = (e) => {
    e.preventDefault();
    setLocalError(null);
    if (!agree) return setLocalError('TERMS_REQUIRED');
    if (!place) return setLocalError('pickPlace');
    save.mutate();
  };
  const errorCode = localError ?? save.error?.code;
  const errorText = errorCode
    ? t(`stars.errors.${errorCode}`, { defaultValue: t('stars.errors.INVALID_BIRTH_DETAILS') })
    : null;

  return (
    <form onSubmit={submit} className="space-y-4">
      <Card className="p-4">
        <h2 className="mb-2 font-semibold">{t('stars.termsTitle')}</h2>
        <ul className="list-disc space-y-1.5 ps-5 text-sm text-muted">
          {TERMS.map((k) => (
            <li key={k}>{t(`stars.terms.${k}`, { count: maxEdits })}</li>
          ))}
        </ul>
        <label className="mt-3 flex items-start gap-2 text-sm font-medium">
          <input
            type="checkbox"
            className="mt-0.5 size-5"
            checked={agree}
            onChange={(e) => setAgree(e.target.checked)}
          />
          {t('stars.agree')}
        </label>
      </Card>

      <Card className="space-y-4 p-4">
        <h2 className="font-semibold">{correcting ? t('stars.form.correctTitle') : t('stars.form.title')}</h2>
        {correcting && <p className="text-sm text-muted">{t('stars.form.reenter')}</p>}
        <label className="block">
          <span className="mb-1 block text-sm font-medium">{t('stars.form.date')}</span>
          <input
            type="date"
            required
            min="1900-01-01"
            max={toDateInput(new Date())}
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className={INPUT}
          />
        </label>
        <fieldset>
          <legend className="mb-1 text-sm font-medium">{t('stars.form.accuracy')}</legend>
          <div className="space-y-1.5">
            {['exact', 'about', 'unknown'].map((a) => (
              <label key={a} className="flex items-start gap-2 text-sm">
                <input
                  type="radio"
                  name="accuracy"
                  className="mt-0.5 size-4"
                  checked={accuracy === a}
                  onChange={() => setAccuracy(a)}
                />
                {t(`stars.form.${a}`)}
              </label>
            ))}
          </div>
          {accuracy === 'unknown' && <p className="mt-1 text-xs text-muted">{t('stars.form.unknownHint')}</p>}
        </fieldset>
        {accuracy !== 'unknown' && (
          <label className="block">
            <span className="mb-1 block text-sm font-medium">{t('stars.form.time')}</span>
            <input
              type="time"
              required
              value={time}
              onChange={(e) => setTime(e.target.value)}
              className={INPUT}
            />
          </label>
        )}
        <div>
          <span className="mb-1 block text-sm font-medium">{t('stars.form.place')}</span>
          <PlacePicker value={place} onChange={setPlace} />
        </div>

        {errorText && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            {errorText}
          </p>
        )}
        <p className="flex items-center gap-1.5 text-xs text-muted">
          <Lock className="size-3.5" aria-hidden /> {t('stars.form.privacyNote')}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" loading={save.isPending} disabled={!agree}>
            {t('stars.form.submit')}
          </Button>
          {onCancel && (
            <Button type="button" variant="secondary" onClick={onCancel}>
              {t('stars.form.cancel')}
            </Button>
          )}
        </div>
      </Card>
    </form>
  );
}
