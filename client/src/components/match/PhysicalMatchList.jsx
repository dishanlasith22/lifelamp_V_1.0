import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Flag, MapPin, Send, Star } from 'lucide-react';
import { Button } from '../ui/Button.jsx';
import { CardSkeleton } from '../ui/Skeleton.jsx';
import { EmptyState, ErrorState } from '../ui/States.jsx';
import { endpoints } from '../../api/endpoints.js';
import { pickLabel } from '../../lib/languages.js';
import { useTopUp } from '../../lib/topup.jsx';
import { ReportDialog } from './ReportDialog.jsx';
import { WhereToFind } from './WhereToFind.jsx';

/**
 * Matches for one of my posts: same country only, same region first. Shows only @username,
 * title, approved photo, region name and reputation (no contact details).
 */
export function PhysicalMatchList({ intent }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const { openTopUp } = useTopUp();
  const [reporting, setReporting] = useState(null);
  const [sentIds, setSentIds] = useState(() => new Set());
  const q = useQuery({
    queryKey: ['matches', intent.id],
    queryFn: () => endpoints.intentMatches(intent.id),
    staleTime: 10 * 60_000, // repeat views within the hour are free anyway; avoid re-fetching
    retry: false,
  });
  const request = useMutation({
    mutationFn: (m) => endpoints.createMatchRequest({ myIntentId: intent.id, theirIntentId: m.id }),
    onSuccess: (_r, m) => {
      setSentIds((s) => new Set(s).add(m.id));
      qc.invalidateQueries({ queryKey: ['matchRequests'] });
    },
    onError: (err) => err.code === 'INSUFFICIENT_POINTS' && openTopUp({ needed: err.details?.needed }),
  });

  if (q.isPending) return <CardSkeleton />;
  if (q.isError) {
    if (q.error?.code === 'INSUFFICIENT_POINTS') {
      return (
        <div className="space-y-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/30 dark:text-amber-100">
          <p>{t('match.list.searchCost')}</p>
          <Button size="sm" onClick={() => openTopUp({ needed: q.error.details?.needed })}>
            {t('chat.topUp')}
          </Button>
        </div>
      );
    }
    return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  }
  const list = q.data.matches;
  if (!list.length) {
    return (
      <div className="space-y-3">
        <EmptyState title={t('match.list.none')} body={t('match.list.noneBody')} />
        {intent.kind === 'need' && <WhereToFind title={intent.title} itemCategory={intent.itemCategory} />}
      </div>
    );
  }
  return (
    <>
      <ul className="space-y-2">
        {list.map((m) => {
          const status = sentIds.has(m.id) ? 'pending' : m.requestStatus;
          return (
            <li key={m.id} className="flex gap-3 rounded-xl border border-line bg-card p-3">
              {m.photoUrl && (
                <img
                  src={m.photoUrl}
                  alt=""
                  loading="lazy"
                  className="size-20 shrink-0 rounded-lg object-cover"
                />
              )}
              <div className="min-w-0 flex-1 space-y-1">
                <p className="font-semibold">{m.title}</p>
                {m.description && <p className="line-clamp-2 text-sm text-muted">{m.description}</p>}
                <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                  <span>@{m.piUsername}</span>
                  <span className="inline-flex items-center gap-0.5">
                    <Star className="size-3" aria-hidden />{' '}
                    {t('match.list.reputation', { score: m.reputation })}
                  </span>
                  {m.region && (
                    <span className="inline-flex items-center gap-0.5">
                      <MapPin className="size-3" aria-hidden />{' '}
                      {pickLabel(m.regionNames, i18n.language) || m.region}
                    </span>
                  )}
                  {m.sameRegion && (
                    <span className="rounded-full bg-emerald-100 px-2 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100">
                      {t('match.list.nearYou')}
                    </span>
                  )}
                </p>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {status ? (
                    <span className="text-sm font-medium text-muted">
                      {t(`match.requestStatus.${status}`)}
                    </span>
                  ) : (
                    <Button
                      size="sm"
                      onClick={() => request.mutate(m)}
                      loading={request.isPending && request.variables?.id === m.id}
                    >
                      <Send className="size-4 rtl:-scale-x-100" aria-hidden /> {t('match.list.request')}
                    </Button>
                  )}
                  <button
                    type="button"
                    onClick={() => setReporting({ type: 'intent', id: m.id })}
                    className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2 text-xs text-muted hover:bg-subtle"
                  >
                    <Flag className="size-3.5" aria-hidden /> {t('match.report.action')}
                  </button>
                </div>
                {request.isError &&
                  request.variables?.id === m.id &&
                  request.error?.code !== 'INSUFFICIENT_POINTS' && (
                    <p role="alert" className="text-sm text-red-700 dark:text-red-300">
                      {request.error.message}
                    </p>
                  )}
              </div>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-xs text-muted">{t('match.list.costNote')}</p>
      {reporting && (
        <ReportDialog target={reporting} onClose={() => setReporting(null)} onDone={() => q.refetch()} />
      )}
    </>
  );
}
