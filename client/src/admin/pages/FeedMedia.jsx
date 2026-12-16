import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw, Trash2, Upload } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { Icon } from '../../components/ui/Icon.jsx';
import { CardSkeleton } from '../../components/ui/Skeleton.jsx';
import { ErrorState } from '../../components/ui/States.jsx';
import { adminApi } from '../api.js';
import { ErrorText, Panel, useAdminT } from '../ui.jsx';

const MAX_BYTES = 6 * 1024 * 1024;

/** File → base64 (without the data: prefix). */
function readBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

/** Catalog → Categories: the round picture shown on feed cards for each main category. */
export function CategoryPictures() {
  const { t } = useAdminT();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['categoryImages'], queryFn: adminApi.categoryImages });
  const [notice, setNotice] = useState(null);
  const done = () => {
    qc.invalidateQueries({ queryKey: ['categoryImages'] });
    setNotice(t('catalog.pictures.saved'));
  };
  const upload = useMutation({
    mutationFn: async ({ id, file }) => adminApi.setCategoryImage(id, await readBase64(file)),
    onMutate: () => setNotice(null),
    onSuccess: done,
  });
  const remove = useMutation({
    mutationFn: (id) => adminApi.removeCategoryImage(id),
    onMutate: () => setNotice(null),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['categoryImages'] }),
  });

  if (list.isPending) return <CardSkeleton />;
  if (list.isError) return <ErrorState error={list.error} onRetry={() => list.refetch()} />;

  return (
    <Panel title={t('catalog.pictures.title')} description={t('catalog.pictures.help')}>
      <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {list.data.categories.map((c) => {
          const name = c.labels?.en ?? c.key;
          const busy =
            (upload.isPending && upload.variables?.id === c.id) ||
            (remove.isPending && remove.variables === c.id);
          return (
            <li key={c.id} className="flex items-center gap-3 rounded-lg border border-line p-2">
              {c.imageUrl ? (
                <img src={c.imageUrl} alt="" className="size-12 shrink-0 rounded-full object-cover" />
              ) : (
                <span
                  className="inline-flex size-12 shrink-0 items-center justify-center rounded-full bg-subtle text-muted"
                  title={t('catalog.pictures.none')}
                >
                  <Icon name={c.icon} className="size-5" />
                </span>
              )}
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{name}</span>
              <label
                className={`inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-md px-2 text-xs font-semibold text-brand-700 hover:bg-subtle dark:text-brand-300 ${busy ? 'pointer-events-none opacity-60' : ''}`}
              >
                <Upload className="size-3.5" aria-hidden />
                {c.imageUrl ? t('catalog.pictures.change') : t('catalog.pictures.upload')}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="sr-only"
                  aria-label={`${t('catalog.pictures.upload')}: ${name}`}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    if (file.size > MAX_BYTES) return setNotice(t('catalog.pictures.tooBig'));
                    upload.mutate({ id: c.id, file });
                  }}
                />
              </label>
              {c.imageUrl && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => remove.mutate(c.id)}
                  aria-label={`${t('catalog.pictures.remove')}: ${name}`}
                >
                  <Trash2 className="size-4" aria-hidden />
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {notice && (
        <p role="status" className="mt-2 text-sm text-muted">
          {notice}
        </p>
      )}
      <ErrorText error={upload.error ?? remove.error} />
    </Panel>
  );
}

/** Catalog → Articles → Photos: the Pexels / Unsplash photos of one article. */
export function ArticlePhotos({ id }) {
  const { t } = useAdminT();
  const qc = useQueryClient();
  const key = ['articlePhotos', id];
  const q = useQuery({ queryKey: key, queryFn: () => adminApi.articlePhotos(id) });
  const set = (data) => qc.setQueryData(key, data);
  const refresh = useMutation({ mutationFn: () => adminApi.refreshArticlePhotos(id), onSuccess: set });
  const remove = useMutation({ mutationFn: (pos) => adminApi.removeArticlePhoto(id, pos), onSuccess: set });

  if (q.isPending) return <CardSkeleton />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const { photos, configured, state } = q.data;

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">{t('catalog.photos.help')}</p>
      {!configured && <p className="text-sm text-amber-700">{t('catalog.photos.notConfigured')}</p>}
      {photos.length ? (
        <ul className="grid grid-cols-2 gap-2">
          {photos.map((p) => (
            <li key={p.position} className="relative overflow-hidden rounded-lg border border-line">
              <img
                src={p.url}
                alt={p.alt ?? ''}
                className="aspect-video w-full object-cover"
                referrerPolicy="no-referrer"
              />
              <p className="truncate px-2 py-1 text-xs text-muted">
                {t('catalog.photos.by', {
                  name: p.photographer,
                  provider: p.provider === 'unsplash' ? 'Unsplash' : 'Pexels',
                })}
              </p>
              <Button
                size="sm"
                variant="secondary"
                className="absolute end-1 top-1"
                disabled={remove.isPending}
                onClick={() => remove.mutate(p.position)}
                aria-label={t('catalog.photos.remove', { n: p.position })}
              >
                <Trash2 className="size-4" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm">
          {state?.status === 'none'
            ? t('catalog.photos.stateNone')
            : state?.status === 'error'
              ? t('catalog.photos.stateError', { error: state.error ?? '' })
              : t('catalog.photos.none')}
        </p>
      )}
      <Button
        variant="soft"
        disabled={!configured}
        loading={refresh.isPending}
        onClick={() => refresh.mutate()}
      >
        <RefreshCw className="size-4" aria-hidden /> {t('catalog.photos.findAgain')}
      </Button>
      <ErrorText error={refresh.error ?? remove.error} />
    </div>
  );
}
