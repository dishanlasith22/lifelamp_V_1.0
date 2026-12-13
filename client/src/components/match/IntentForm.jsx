import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Camera, CheckCircle2, Clock, X, XCircle } from 'lucide-react';
import { Button } from '../ui/Button.jsx';
import { Card } from '../ui/Card.jsx';
import { CrisisSupportCard } from '../CrisisSupportCard.jsx';
import { VoiceInputButton } from '../VoiceInputButton.jsx';
import { endpoints } from '../../api/endpoints.js';
import { HELP_CATEGORIES, ITEM_CATEGORIES, shrinkImage } from '../../lib/matching.js';
import { WhereToFind } from './WhereToFind.jsx';

const inputCls = 'w-full rounded-xl border border-line bg-card p-2.5';

/** New need / offer (giveaways and free help only). Every post goes through moderation. */
export function IntentForm({ initial = {}, onPosted }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [kind, setKind] = useState(initial.kind === 'offer' ? 'offer' : 'need');
  const [type, setType] = useState(HELP_CATEGORIES.includes(initial.category) ? 'help' : 'item');
  const cats = type === 'help' ? HELP_CATEGORIES : ITEM_CATEGORIES;
  const [category, setCategory] = useState(cats.includes(initial.category) ? initial.category : cats[0]);
  const [title, setTitle] = useState(initial.title ?? '');
  const [description, setDescription] = useState('');
  const [photo, setPhoto] = useState(null); // { data, preview }
  const [photoError, setPhotoError] = useState(false);

  const submit = useMutation({
    mutationFn: () =>
      endpoints.createIntent({
        kind,
        type,
        itemCategory: category,
        title: title.trim(),
        description: description.trim() || undefined,
        photo: photo?.data,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['myIntents'] }),
  });

  const pickPhoto = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPhotoError(false);
    try {
      const data = await shrinkImage(file);
      setPhoto({ data, preview: `data:image/jpeg;base64,${data}` });
    } catch {
      setPhotoError(true);
    }
  };

  const r = submit.data;
  if (r) {
    const icon = { approved: CheckCircle2, needs_review: Clock, rejected: XCircle }[r.status];
    const Icon = icon ?? Clock;
    return (
      <Card className="space-y-3 p-4" role="status">
        {r.crisis ? (
          <>
            <p>{r.crisis.reply}</p>
            <CrisisSupportCard helplines={r.crisis.helplines} />
          </>
        ) : (
          <>
            <p className="flex items-center gap-2 text-lg font-semibold">
              <Icon className="size-5" aria-hidden /> {t(`match.result.${r.status}`)}
            </p>
            {r.status === 'rejected' && r.categories?.length > 0 && (
              <p className="text-sm">
                {t('match.result.prohibited', {
                  categories: r.categories
                    .map((c) => t(`match.prohibited.${c}`, { defaultValue: c }))
                    .join(', '),
                })}
              </p>
            )}
            {r.contactMasked && <p className="text-sm text-muted">{t('match.result.contactMasked')}</p>}
          </>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            onClick={() => {
              submit.reset();
              setTitle('');
              setDescription('');
              setPhoto(null);
            }}
          >
            {t('match.form.another')}
          </Button>
          {r.status === 'approved' && (
            <Button onClick={() => onPosted?.(r.intent)}>{t('match.form.seeMatches')}</Button>
          )}
        </div>
      </Card>
    );
  }

  const err = submit.error;
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit.mutate();
      }}
    >
      <fieldset className="grid grid-cols-2 gap-2">
        <legend className="sr-only">{t('match.form.kind')}</legend>
        {['need', 'offer'].map((k) => (
          <label
            key={k}
            className={`flex min-h-12 cursor-pointer items-center justify-center rounded-xl border p-2 text-center text-sm font-semibold ${
              kind === k ? 'border-brand-700 bg-brand-50 dark:bg-brand-800/20' : 'border-line'
            }`}
          >
            <input
              type="radio"
              name="kind"
              className="sr-only"
              checked={kind === k}
              onChange={() => setKind(k)}
            />
            {t(`match.kind.${k}`)}
          </label>
        ))}
      </fieldset>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-sm font-medium">{t('match.form.type')}</span>
          <select
            className={inputCls}
            value={type}
            onChange={(e) => {
              const v = e.target.value;
              setType(v);
              setCategory((v === 'help' ? HELP_CATEGORIES : ITEM_CATEGORIES)[0]);
            }}
          >
            <option value="item">{t('match.type.item')}</option>
            <option value="help">{t('match.type.help')}</option>
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium">{t('match.form.category')}</span>
          <select className={inputCls} value={category} onChange={(e) => setCategory(e.target.value)}>
            {cats.map((c) => (
              <option key={c} value={c}>
                {t(`match.categories.${c}`)}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className="block">
        <span className="mb-1 block text-sm font-medium">{t('match.form.title')}</span>
        <input
          className={inputCls}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={80}
          minLength={3}
          required
          placeholder={t(`match.form.titlePlaceholder.${kind}`)}
        />
      </label>
      <div>
        <label className="block">
          <span className="mb-1 block text-sm font-medium">
            {t('match.form.description')} <span className="text-muted">({t('common.optional')})</span>
          </span>
          <textarea
            className={inputCls}
            rows={3}
            maxLength={600}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        <div className="mt-1 flex justify-end">
          <VoiceInputButton
            onText={(txt) => setDescription((d) => `${d}${d ? ' ' : ''}${txt}`.slice(0, 600))}
          />
        </div>
      </div>

      <div className="space-y-2">
        {photo ? (
          <div className="relative inline-block">
            <img
              src={photo.preview}
              alt={t('match.form.photoPreview')}
              className="h-32 rounded-xl object-cover"
            />
            <button
              type="button"
              onClick={() => setPhoto(null)}
              className="absolute end-1 top-1 rounded-full bg-black/60 p-1 text-white"
              aria-label={t('match.form.removePhoto')}
            >
              <X className="size-4" />
            </button>
          </div>
        ) : (
          <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-dashed border-line px-3 text-sm font-medium">
            <Camera className="size-4" aria-hidden /> {t('match.form.addPhoto')}
            <input type="file" accept="image/*" className="sr-only" onChange={pickPhoto} />
          </label>
        )}
        <p className="text-xs text-muted">{t('match.form.photoRules')}</p>
        {photoError && <p className="text-sm text-red-700 dark:text-red-300">{t('match.form.photoError')}</p>}
      </div>

      <p className="rounded-xl bg-subtle p-3 text-xs text-muted">{t('match.form.rules')}</p>

      {err && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {err.message || t('common.error')}
        </p>
      )}
      <Button type="submit" className="w-full" loading={submit.isPending} disabled={title.trim().length < 3}>
        {submit.isPending ? t('match.form.checking') : t('match.form.submit')}
      </Button>

      {kind === 'need' && <WhereToFind title={title} itemCategory={category} />}
    </form>
  );
}
