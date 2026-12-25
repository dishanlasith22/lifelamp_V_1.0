import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Camera, Film, Megaphone, Pause, Pencil, Play, Square, X } from 'lucide-react';
import { endpoints } from '../api/endpoints.js';
import { Card } from '../components/ui/Card.jsx';
import { Button } from '../components/ui/Button.jsx';
import { CardSkeleton } from '../components/ui/Skeleton.jsx';
import { EmptyState, ErrorState } from '../components/ui/States.jsx';
import { useTopUp } from '../lib/topup.jsx';
import { pickLabel } from '../lib/languages.js';
import { shrinkImage } from '../lib/matching.js';

const MAX_VIDEO_MB = 20;
const field = 'w-full rounded-xl border border-line bg-card px-3 py-2';

function ErrorText({ error, vars }) {
  const { t } = useTranslation();
  if (!error) return null;
  return (
    <p role="alert" className="text-sm text-red-700 dark:text-red-300">
      {t(`ads.errors.${error.code}`, {
        seconds: 30,
        ...vars,
        defaultValue: error.status === 0 ? t('common.networkError') : error.message || t('common.error'),
      })}
    </p>
  );
}

/** Length of a video file in seconds (and whether this browser can play it), read in the browser. */
function readVideo(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.onloadedmetadata = () => {
      resolve({ ok: true, seconds: v.duration });
      URL.revokeObjectURL(url);
    };
    v.onerror = () => {
      resolve({ ok: false });
      URL.revokeObjectURL(url);
    };
    v.src = url;
  });
}

function CreateAd({ options, onDone }) {
  const { t, i18n } = useTranslation();
  const { openTopUp } = useTopUp();
  const [kind, setKind] = useState('image');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [endsOn, setEndsOn] = useState(options.maxEndDate > options.minEndDate ? options.minEndDate : '');
  const [budget, setBudget] = useState(String(options.pointsPer1000));
  const [image, setImage] = useState(null); // { data, preview }
  const [video, setVideo] = useState(null); // File
  const [mediaError, setMediaError] = useState('');

  const budgetN = Math.floor(Number(budget) || 0);
  const views = budgetN > 0 ? Math.floor((budgetN * 1000) / options.pointsPer1000) : 0;
  const startNeed = Math.min(options.pointsPer1000, budgetN || options.pointsPer1000);

  const submit = useMutation({
    mutationFn: async () => {
      const r = await endpoints.createAd({
        kind,
        title,
        body: body.trim() || undefined,
        categoryId,
        endsOn,
        budgetPoints: budgetN,
        image: kind === 'image' ? image?.data : undefined,
      });
      if (r.crisis) return r;
      if (kind === 'video') return endpoints.uploadAdVideo(r.ad.id, video);
      return r;
    },
    onSuccess: (r) => {
      if (!r.crisis) onDone();
    },
    onError: (err) => {
      if (err.code === 'INSUFFICIENT_POINTS') openTopUp({ needed: err.details?.needed });
    },
  });

  const pickImage = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setMediaError('');
    try {
      const data = await shrinkImage(file);
      setImage({ data, preview: `data:image/jpeg;base64,${data}` });
    } catch {
      setMediaError(t('ads.form.imageError'));
    }
  };
  const pickVideo = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setMediaError('');
    if (file.size > MAX_VIDEO_MB * 1024 * 1024) return setMediaError(t('ads.errors.VIDEO_TOO_BIG'));
    const info = await readVideo(file);
    if (!info.ok) return setMediaError(t('ads.errors.VIDEO_FORMAT'));
    if (info.seconds > options.maxVideoSeconds + 0.5)
      return setMediaError(t('ads.errors.VIDEO_TOO_LONG', { seconds: options.maxVideoSeconds }));
    setVideo(file);
  };

  const ready =
    title.trim().length >= 3 &&
    categoryId &&
    endsOn &&
    budgetN >= 1 &&
    (kind === 'image' ? Boolean(image) : Boolean(video));

  if (submit.data?.crisis) {
    return (
      <Card className="space-y-2 p-4" role="status">
        <p>{submit.data.crisis.reply}</p>
        <ul className="text-sm">
          {submit.data.crisis.helplines.map((h) => (
            <li key={h.id ?? h.name}>
              <strong>{h.name}</strong> {h.phone}
            </li>
          ))}
        </ul>
      </Card>
    );
  }

  return (
    <Card className="space-y-4 p-4">
      <h2 className="font-semibold">{t('ads.form.title')}</h2>
      <div className="rounded-xl bg-brand-50 p-3 text-sm dark:bg-brand-800/30">
        <p className="font-semibold">
          {t('ads.form.price', { points: Number(options.pointsPer1000).toLocaleString(i18n.language) })}
        </p>
        <p className="text-muted">
          {t('ads.form.balance', { points: Number(options.balance).toLocaleString(i18n.language) })}
        </p>
        <p className="mt-1 text-xs text-muted">{t('ads.form.howItWorks')}</p>
      </div>

      <div role="radiogroup" aria-label={t('ads.form.kind')} className="flex gap-2">
        {[
          ['image', Camera],
          ['video', Film],
        ].map(([k, Icon]) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={kind === k}
            onClick={() => {
              setKind(k);
              setMediaError('');
            }}
            className={`inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl border text-sm font-semibold ${
              kind === k ? 'border-brand-700 bg-brand-700 text-white' : 'border-line'
            }`}
          >
            <Icon className="size-4" aria-hidden /> {t(`ads.form.kinds.${k}`)}
          </button>
        ))}
      </div>

      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) submit.mutate();
        }}
      >
        <label className="block">
          <span className="mb-1 block text-sm font-medium">{t('ads.form.adTitle')}</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} className={field} />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium">{t('ads.form.text')}</span>
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            maxLength={300}
            rows={3}
            className={field}
          />
          <span className="mt-1 block text-xs text-muted">{t('ads.form.noContacts')}</span>
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium">{t('ads.form.category')}</span>
          <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={field}>
            <option value="">{t('ads.form.pickCategory')}</option>
            {options.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {pickLabel(c.labels, i18n.language)}
              </option>
            ))}
          </select>
          <span className="mt-1 block text-xs text-muted">{t('ads.form.audience')}</span>
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-sm font-medium">{t('ads.form.endsOn')}</span>
            <input
              type="date"
              value={endsOn}
              min={options.minEndDate}
              max={options.maxEndDate}
              onChange={(e) => setEndsOn(e.target.value)}
              className={field}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-medium">{t('ads.form.budget')}</span>
            <input
              type="number"
              inputMode="numeric"
              min={1}
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
              className={field}
            />
            <span className="mt-1 block text-xs text-muted">{t('ads.form.budgetViews', { views })}</span>
          </label>
        </div>

        {kind === 'image' &&
          (image ? (
            <div className="relative inline-block">
              <img src={image.preview} alt={t('ads.form.preview')} className="h-32 rounded-xl object-cover" />
              <button
                type="button"
                onClick={() => setImage(null)}
                className="absolute end-1 top-1 rounded-full bg-black/60 p-1 text-white"
                aria-label={t('ads.form.removeMedia')}
              >
                <X className="size-4" />
              </button>
            </div>
          ) : (
            <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-dashed border-line px-3 text-sm font-medium">
              <Camera className="size-4" aria-hidden /> {t('ads.form.addImage')}
              <input type="file" accept="image/*" className="sr-only" onChange={pickImage} />
            </label>
          ))}
        {kind === 'video' &&
          (video ? (
            <p className="flex items-center gap-2 text-sm">
              <Film className="size-4" aria-hidden /> {video.name}
              <button
                type="button"
                onClick={() => setVideo(null)}
                className="rounded-full p-1 hover:bg-hover"
                aria-label={t('ads.form.removeMedia')}
              >
                <X className="size-4" />
              </button>
            </p>
          ) : (
            <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-dashed border-line px-3 text-sm font-medium">
              <Film className="size-4" aria-hidden />{' '}
              {t('ads.form.addVideo', { seconds: options.maxVideoSeconds })}
              <input
                type="file"
                accept="video/mp4,video/webm,video/quicktime"
                className="sr-only"
                onChange={pickVideo}
              />
            </label>
          ))}
        {mediaError && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            {mediaError}
          </p>
        )}
        <p className="text-xs text-muted">{t('ads.form.mediaRules')}</p>

        <p className="text-sm">
          {t('ads.form.startNeed', { points: Number(startNeed).toLocaleString(i18n.language) })}
        </p>
        <ErrorText error={submit.error} vars={{ seconds: options.maxVideoSeconds }} />
        <Button type="submit" className="w-full" disabled={!ready} loading={submit.isPending}>
          {t('ads.form.send')}
        </Button>
        <p className="text-xs text-muted">{t('ads.form.reviewNote')}</p>
      </form>
    </Card>
  );
}

const STATUS_STYLE = {
  approved: 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200',
  pending: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100',
  uploading: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100',
  paused: 'bg-chip text-ink',
  ended: 'bg-chip text-ink',
  stopped: 'bg-chip text-ink',
  rejected: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200',
  removed: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200',
};

function EditAd({ ad, onClose }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { openTopUp } = useTopUp();
  const [endsOn, setEndsOn] = useState('');
  const [budget, setBudget] = useState(String(ad.budgetPoints));
  const save = useMutation({
    mutationFn: () =>
      endpoints.updateAd(ad.id, {
        ...(endsOn ? { endsOn } : {}),
        ...(Number(budget) !== ad.budgetPoints ? { budgetPoints: Math.floor(Number(budget)) } : {}),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['myAds'] });
      onClose();
    },
    onError: (err) => {
      if (err.code === 'INSUFFICIENT_POINTS') openTopUp({ needed: err.details?.needed });
    },
  });
  return (
    <form
      className="mt-3 grid gap-2 sm:grid-cols-3 sm:items-end"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <label className="block text-sm">
        <span className="mb-1 block font-medium">{t('ads.form.endsOn')}</span>
        <input type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} className={field} />
      </label>
      <label className="block text-sm">
        <span className="mb-1 block font-medium">{t('ads.form.budget')}</span>
        <input
          type="number"
          min={ad.pointsSpent || 1}
          value={budget}
          onChange={(e) => setBudget(e.target.value)}
          className={field}
        />
      </label>
      <div className="flex gap-2">
        <Button type="submit" loading={save.isPending}>
          {t('ads.mine.save')}
        </Button>
        <Button type="button" variant="secondary" onClick={onClose}>
          {t('common.cancel')}
        </Button>
      </div>
      <div className="sm:col-span-3">
        <ErrorText error={save.error} />
      </div>
    </form>
  );
}

function MyAdRow({ ad }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ['myAds'] });
  const { openTopUp } = useTopUp();
  const pause = useMutation({
    mutationFn: (paused) => endpoints.updateAd(ad.id, { paused }),
    onSuccess: refresh,
    onError: (err) => {
      if (err.code === 'INSUFFICIENT_POINTS') openTopUp({ needed: err.details?.needed });
    },
  });
  const stop = useMutation({ mutationFn: () => endpoints.stopAd(ad.id), onSuccess: refresh });
  const date = (d) => new Date(d).toLocaleDateString(i18n.language, { dateStyle: 'medium' });
  const used = ad.budgetPoints ? Math.min(100, Math.round((ad.pointsSpent / ad.budgetPoints) * 100)) : 0;
  const open = ['approved', 'paused', 'ended', 'pending', 'uploading'].includes(ad.status);

  return (
    <Card className="p-4">
      <div className="flex gap-3">
        {ad.mediaUrl && ad.kind === 'image' ? (
          <img src={ad.mediaUrl} alt="" className="size-16 shrink-0 rounded-xl object-cover" />
        ) : (
          <span className="inline-flex size-16 shrink-0 items-center justify-center rounded-xl bg-chip">
            {ad.kind === 'video' ? (
              <Film className="size-6" aria-hidden />
            ) : (
              <Megaphone className="size-6" aria-hidden />
            )}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="truncate font-semibold">{ad.title}</p>
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_STYLE[ad.status] ?? ''}`}
            >
              {t(`ads.status.${ad.status}`)}
            </span>
          </div>
          <p className="text-xs text-muted">
            {ad.category ? pickLabel(ad.category.labels, i18n.language) : ''} ·{' '}
            {t('ads.mine.until', { date: date(ad.endsAt) })} ·{' '}
            {t('ads.mine.rate', { points: Number(ad.pointsPer1000).toLocaleString(i18n.language) })}
          </p>
          {ad.reviewNote && <p className="mt-1 text-sm text-red-700 dark:text-red-300">{ad.reviewNote}</p>}
          {ad.reported && ad.status === 'pending' && (
            <p className="mt-1 text-sm text-muted">{t('ads.mine.reported')}</p>
          )}
        </div>
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
        <div className="rounded-xl bg-chip p-2">
          <dt className="text-xs text-muted">{t('ads.mine.views')}</dt>
          <dd className="text-lg font-bold">{ad.views.toLocaleString(i18n.language)}</dd>
        </div>
        <div className="rounded-xl bg-chip p-2">
          <dt className="text-xs text-muted">{t('ads.mine.spent')}</dt>
          <dd className="text-lg font-bold">
            {t('ads.mine.spentOf', {
              spent: Number(ad.pointsSpent).toLocaleString(i18n.language),
              budget: Number(ad.budgetPoints).toLocaleString(i18n.language),
            })}
          </dd>
        </div>
      </dl>
      <div
        className="mt-2 h-2 overflow-hidden rounded-full bg-chip"
        role="progressbar"
        aria-valuenow={used}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={t('ads.mine.budgetUsed')}
      >
        <div className="h-full bg-brand-700" style={{ width: `${used}%` }} />
      </div>

      {open && (
        <div className="mt-3 flex flex-wrap gap-2">
          {ad.status === 'approved' && (
            <Button
              size="sm"
              variant="secondary"
              loading={pause.isPending}
              onClick={() => pause.mutate(true)}
            >
              <Pause className="size-4" aria-hidden /> {t('ads.mine.pause')}
            </Button>
          )}
          {ad.status === 'paused' && (
            <Button
              size="sm"
              variant="secondary"
              loading={pause.isPending}
              onClick={() => pause.mutate(false)}
            >
              <Play className="size-4" aria-hidden /> {t('ads.mine.resume')}
            </Button>
          )}
          {['approved', 'paused', 'ended'].includes(ad.status) && !editing && (
            <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
              <Pencil className="size-4" aria-hidden /> {t('ads.mine.edit')}
            </Button>
          )}
          <Button
            size="sm"
            variant="danger"
            loading={stop.isPending}
            onClick={() => {
              if (window.confirm(t('ads.mine.stopConfirm'))) stop.mutate();
            }}
          >
            <Square className="size-4" aria-hidden /> {t('ads.mine.stop')}
          </Button>
        </div>
      )}
      {editing && <EditAd ad={ad} onClose={() => setEditing(false)} />}
      <ErrorText error={pause.error ?? stop.error} />
    </Card>
  );
}

/** "My ads": post an image or short video ad in the article feed; see views and points spent. */
export default function MyAds() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [creating, setCreating] = useState(false);
  const options = useQuery({ queryKey: ['adOptions'], queryFn: endpoints.adOptions });
  const mine = useQuery({ queryKey: ['myAds'], queryFn: endpoints.myAds });
  const ads = mine.data?.ads ?? [];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">{t('ads.title')}</h1>
        {!creating && options.isSuccess && (
          <Button onClick={() => setCreating(true)}>
            <Megaphone className="size-4" aria-hidden /> {t('ads.new')}
          </Button>
        )}
      </div>
      <p className="text-sm text-muted">{t('ads.intro')}</p>

      {options.isError && <ErrorState error={options.error} onRetry={() => options.refetch()} />}
      {creating && options.isSuccess && (
        <>
          <CreateAd
            options={options.data}
            onDone={() => {
              setCreating(false);
              qc.invalidateQueries({ queryKey: ['myAds'] });
              qc.invalidateQueries({ queryKey: ['adOptions'] });
            }}
          />
          <Button variant="secondary" className="w-full" onClick={() => setCreating(false)}>
            {t('common.cancel')}
          </Button>
        </>
      )}

      {mine.isPending && <CardSkeleton />}
      {mine.isError && <ErrorState error={mine.error} onRetry={() => mine.refetch()} />}
      {mine.isSuccess && !ads.length && !creating && (
        <EmptyState icon={Megaphone} title={t('ads.mine.emptyTitle')} body={t('ads.mine.emptyBody')} />
      )}
      {ads.map((ad) => (
        <MyAdRow key={ad.id} ad={ad} />
      ))}
    </div>
  );
}
