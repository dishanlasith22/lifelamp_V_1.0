import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Eye, EyeOff, Trash2 } from 'lucide-react';
import { endpoints } from '../api/endpoints.js';
import { useAuth } from '../lib/auth.jsx';
import { pickLabel } from '../lib/languages.js';
import { Card } from './ui/Card.jsx';
import { Button } from './ui/Button.jsx';
import { CardSkeleton } from './ui/Skeleton.jsx';
import { EmptyState, ErrorState } from './ui/States.jsx';
import { LifeTraitText } from './stars/LifeTraitText.jsx';

/** Transparency & control: see, mute and delete what LifeLamp noted; switch auto-tagging off. */
export function GrowthKeysManager() {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const { session } = useAuth();
  const keys = useQuery({ queryKey: ['growthKeys'], queryFn: endpoints.growthKeys });
  const setKeys = (data) => qc.setQueryData(['growthKeys'], data);
  const mute = useMutation({
    mutationFn: ({ key, muted }) => endpoints.muteKey(key, muted),
    onSuccess: setKeys,
  });
  const del = useMutation({ mutationFn: (key) => endpoints.deleteKey(key), onSuccess: setKeys });
  const tagging = useMutation({
    mutationFn: (enabled) => endpoints.setAutoTagging(enabled),
    onSuccess: (r) =>
      qc.setQueryData(['me'], (me) =>
        me ? { ...me, user: { ...me.user, autoTaggingEnabled: r.autoTaggingEnabled } } : me,
      ),
  });
  const enabled = session?.user?.autoTaggingEnabled ?? true;

  return (
    <div className="space-y-4">
      <Card className="flex items-start justify-between gap-4 p-4">
        <div>
          <p className="font-semibold" id="tagging-label">
            {t('privacy.autoTagging')}
          </p>
          <p className="text-sm text-muted">{t('privacy.autoTaggingHelp')}</p>
        </div>
        <button
          role="switch"
          aria-checked={enabled}
          aria-labelledby="tagging-label"
          onClick={() => tagging.mutate(!enabled)}
          disabled={tagging.isPending}
          className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${enabled ? 'bg-brand-700' : 'bg-line'}`}
        >
          <span
            className={`absolute top-1 size-5 rounded-full bg-white shadow transition-all ${enabled ? 'start-6' : 'start-1'}`}
          />
        </button>
      </Card>

      {keys.isPending && <CardSkeleton />}
      {keys.isError && <ErrorState error={keys.error} onRetry={() => keys.refetch()} />}
      {keys.isSuccess && keys.data.keys.length === 0 && <EmptyState title={t('privacy.empty')} />}
      <ul className="space-y-2">
        {(keys.data?.keys ?? []).map((k) => (
          <li key={k.topicKey}>
            <Card className={`flex flex-wrap items-center gap-3 p-3 ${k.muted ? 'opacity-70' : ''}`}>
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{pickLabel(k.labels, i18n.language)}</p>
                <p className="text-sm text-muted">
                  {t(`privacy.signals.${k.signal}`)} · {t('privacy.strength', { count: k.strength })}
                  {k.source === 'stars' && ` · ${t('privacy.fromStars')}`}
                  {k.source === 'job' && ` · ${t('privacy.fromJobs')}`}
                  {k.muted && ` · ${t('privacy.muted')}`}
                </p>
              </div>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => mute.mutate({ key: k.topicKey, muted: !k.muted })}
              >
                {k.muted ? <Eye className="size-4" aria-hidden /> : <EyeOff className="size-4" aria-hidden />}
                {k.muted ? t('privacy.unmute') : t('privacy.mute')}
              </Button>
              <Button
                size="sm"
                variant="danger"
                onClick={() => del.mutate(k.topicKey)}
                aria-label={`${t('privacy.delete')}: ${pickLabel(k.labels, i18n.language)}`}
              >
                <Trash2 className="size-4" aria-hidden /> {t('privacy.delete')}
              </Button>
            </Card>
          </li>
        ))}
      </ul>
      <LifeTraits />
    </div>
  );
}

/** Real-life traits and work likes the chat noticed (used by My Stars job matching): mute or delete each. */
function LifeTraits() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['lifeTraits'], queryFn: endpoints.lifeTraits });
  const set = (data) => {
    qc.setQueryData(['lifeTraits'], data);
    qc.invalidateQueries({ queryKey: ['starsJobs'] });
    qc.invalidateQueries({ queryKey: ['starsJob'] });
  };
  const mute = useMutation({ mutationFn: ({ trait, muted }) => endpoints.muteLifeTrait(trait, muted), onSuccess: set });
  const del = useMutation({ mutationFn: (trait) => endpoints.deleteLifeTrait(trait), onSuccess: set });
  if (!q.data?.traits?.length) return null;
  return (
    <section className="space-y-2">
      <h2 className="font-semibold">{t('privacy.lifeTraitsTitle')}</h2>
      <p className="text-sm text-muted">{t('privacy.lifeTraitsHelp')}</p>
      <ul className="space-y-2">
        {q.data.traits.map((r) => (
          <li key={r.trait}>
            <Card className={`flex flex-wrap items-center gap-3 p-3 ${r.muted ? 'opacity-70' : ''}`}>
              <div className="min-w-0 flex-1">
                <p className="font-semibold">
                  <LifeTraitText trait={r.trait} kind={r.kind} value={r.value} />
                </p>
                <p className="text-sm text-muted">
                  {t('privacy.strength', { count: r.strength })}
                  {r.muted && ` · ${t('privacy.muted')}`}
                </p>
              </div>
              <Button size="sm" variant="ghost" onClick={() => mute.mutate({ trait: r.trait, muted: !r.muted })}>
                {r.muted ? <Eye className="size-4" aria-hidden /> : <EyeOff className="size-4" aria-hidden />}
                {r.muted ? t('privacy.unmute') : t('privacy.mute')}
              </Button>
              <Button size="sm" variant="danger" onClick={() => del.mutate(r.trait)}>
                <Trash2 className="size-4" aria-hidden /> {t('privacy.delete')}
              </Button>
            </Card>
          </li>
        ))}
      </ul>
    </section>
  );
}
