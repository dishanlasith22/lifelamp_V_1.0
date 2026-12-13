import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Check, X } from 'lucide-react';
import { endpoints } from '../../api/endpoints.js';
import { Card } from '../ui/Card.jsx';
import { Button } from '../ui/Button.jsx';
import { CardSkeleton } from '../ui/Skeleton.jsx';
import { EmptyState, ErrorState } from '../ui/States.jsx';

/** Posts held for review by moderation (Section 11.4). Hidden from matching until approved. */
export function IntentReviewQueue() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['adminIntents'], queryFn: () => endpoints.adminIntents('needs_review') });
  const review = useMutation({
    mutationFn: ({ id, decision }) => endpoints.adminReviewIntent(id, decision),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['adminIntents'] }),
  });
  if (q.isPending) return <CardSkeleton />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data.intents.length) return <EmptyState title={t('admin.intents.empty')} />;
  return (
    <ul className="space-y-3">
      {q.data.intents.map((i) => (
        <li key={i.id}>
          <Card className="space-y-2 p-4">
            <div className="flex gap-3">
              {i.photoUrl && (
                <img src={i.photoUrl} alt="" className="size-28 shrink-0 rounded-lg object-cover" />
              )}
              <div className="min-w-0 flex-1 text-sm">
                <p className="text-xs font-semibold uppercase text-muted">
                  {t(`match.kind.${i.kind}`)} · {t(`match.categories.${i.itemCategory}`)} · {i.country}
                </p>
                <p className="font-semibold">{i.title}</p>
                {i.description && <p className="whitespace-pre-wrap">{i.description}</p>}
                <p className="text-xs text-muted">
                  @{i.piUsername} · {t('match.list.reputation', { score: i.reputation ?? 0 })}
                </p>
                {i.moderationReasons?.length > 0 && (
                  <p className="mt-1 text-xs">
                    {t('admin.intents.reasons')}: {i.moderationReasons.join(', ')}
                  </p>
                )}
              </div>
            </div>
            <div className="flex gap-2">
              <Button
                size="sm"
                onClick={() => review.mutate({ id: i.id, decision: 'approve' })}
                disabled={review.isPending}
              >
                <Check className="size-4" aria-hidden /> {t('admin.approve')}
              </Button>
              <Button
                size="sm"
                variant="danger"
                onClick={() => review.mutate({ id: i.id, decision: 'reject' })}
                disabled={review.isPending}
              >
                <X className="size-4" aria-hidden /> {t('admin.reject')}
              </Button>
            </div>
          </Card>
        </li>
      ))}
    </ul>
  );
}
