import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Trash2, X } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { CardSkeleton } from '../../components/ui/Skeleton.jsx';
import { ErrorState } from '../../components/ui/States.jsx';
import { adminApi } from '../api.js';
import { ErrorText, Pager, Panel, Stat, Tabs, fmtDate, fmtDay, fmtNum, inputCls, useAdminT } from '../ui.jsx';

const PAGE = 20;
const label = (labels) => labels?.en ?? Object.values(labels ?? {})[0] ?? '';

function Summary() {
  const { t } = useAdminT();
  const q = useQuery({ queryKey: ['adminAdsSummary'], queryFn: adminApi.adsSummary });
  if (q.isPending) return <CardSkeleton />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const { summary: s, pointsPer1000, every, top } = q.data;
  const by = s.by_status ?? {};
  return (
    <Panel
      title={t('ads.summary')}
      description={t('ads.settingsNow', { points: pointsPer1000, every: every || t('ads.off') })}
    >
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <Stat
          label={t('ads.inReview')}
          value={fmtNum(by.pending ?? 0)}
          tone={by.pending ? 'warn' : undefined}
        />
        <Stat
          label={t('ads.live')}
          value={fmtNum((by.approved ?? 0) + (by.paused ?? 0))}
          sub={t('ads.advertisers', { n: s.advertisers })}
        />
        <Stat
          label={t('ads.views')}
          value={fmtNum(s.views)}
          sub={t('ads.last', { d7: fmtNum(s.views_7d), d30: fmtNum(s.views_30d) })}
        />
        <Stat
          label={t('ads.points')}
          value={fmtNum(s.points)}
          sub={t('ads.last', { d7: fmtNum(s.points_7d), d30: fmtNum(s.points_30d) })}
        />
      </div>
      {top.length > 0 && (
        <div className="mt-4 overflow-x-auto">
          <h3 className="mb-2 text-sm font-semibold">{t('ads.top')}</h3>
          <table className="w-full text-sm">
            <thead className="text-start text-xs text-muted">
              <tr>
                <th className="py-1 text-start">{t('ads.ad')}</th>
                <th className="py-1 text-start">{t('ads.owner')}</th>
                <th className="py-1 text-end">{t('ads.views')}</th>
                <th className="py-1 text-end">{t('ads.points')}</th>
                <th className="py-1 text-end">{t('ads.budget')}</th>
                <th className="py-1 text-start">{t('common.status')}</th>
              </tr>
            </thead>
            <tbody>
              {top.map((a) => (
                <tr key={a.id} className="border-t border-line">
                  <td className="py-1.5">{a.title}</td>
                  <td>@{a.owner}</td>
                  <td className="text-end tabular-nums">{fmtNum(a.views)}</td>
                  <td className="text-end tabular-nums">{fmtNum(a.pointsSpent)}</td>
                  <td className="text-end tabular-nums">{fmtNum(a.budgetPoints)}</td>
                  <td>{t(`ads.status.${a.status}`)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

function AdRow({ ad, onDone }) {
  const { t } = useAdminT();
  const [note, setNote] = useState('');
  const review = useMutation({
    mutationFn: (decision) => adminApi.reviewAd(ad.id, { decision, note: note.trim() || undefined }),
    onSuccess: onDone,
  });
  const pending = ad.status === 'pending';
  const live = ['approved', 'paused', 'ended'].includes(ad.status);
  return (
    <li className="grid gap-3 border-t border-line py-4 md:grid-cols-[220px_1fr]">
      <div>
        {ad.mediaUrl && ad.kind === 'image' && (
          <img
            src={ad.mediaUrl}
            alt={ad.title}
            className="max-h-56 w-full rounded-xl bg-subtle object-contain"
          />
        )}
        {ad.mediaUrl && ad.kind === 'video' && (
          // eslint-disable-next-line jsx-a11y/media-has-caption -- reviewing a user clip
          <video
            src={ad.mediaUrl}
            controls
            playsInline
            preload="metadata"
            className="max-h-56 w-full rounded-xl bg-black"
          />
        )}
        {!ad.mediaUrl && <p className="text-sm text-muted">{t('ads.noMedia')}</p>}
      </div>
      <div className="space-y-2 text-sm">
        <div>
          <p className="text-base font-semibold">{ad.title}</p>
          {ad.body && <p className="whitespace-pre-line">{ad.body}</p>}
        </div>
        <p className="text-xs text-muted">
          @{ad.owner} · {ad.country} · {label(ad.category?.labels)} · {t(`ads.kind.${ad.kind}`)}
          {ad.durationS ? ` (${ad.durationS}s)` : ''} · {t('ads.sent', { date: fmtDate(ad.createdAt) })}
        </p>
        <p className="text-xs">
          {t('ads.money', {
            rate: ad.pointsPer1000,
            budget: fmtNum(ad.budgetPoints),
            spent: fmtNum(ad.pointsSpent),
            views: fmtNum(ad.views),
            ends: fmtDay(ad.endsAt),
          })}
        </p>
        {ad.reports.length > 0 && (
          <p className="text-xs font-semibold text-red-700 dark:text-red-300">
            {t('ads.reports', { n: ad.reports.length, reasons: [...new Set(ad.reports)].join(', ') })}
          </p>
        )}
        {ad.reviewNote && <p className="text-xs text-muted">{t('ads.note', { note: ad.reviewNote })}</p>}
        {(pending || live) && (
          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-[200px] flex-1 text-xs text-muted">
              {t('ads.noteLabel')}
              <input
                className={`${inputCls} mt-0.5`}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={300}
              />
            </label>
            {pending && (
              <>
                <Button size="sm" loading={review.isPending} onClick={() => review.mutate('approve')}>
                  <Check className="size-4" aria-hidden /> {t('ads.approve')}
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  loading={review.isPending}
                  onClick={() => review.mutate('reject')}
                >
                  <X className="size-4" aria-hidden /> {t('ads.reject')}
                </Button>
              </>
            )}
            {live && (
              <Button
                size="sm"
                variant="danger"
                loading={review.isPending}
                onClick={() => {
                  if (window.confirm(t('ads.removeConfirm'))) review.mutate('remove');
                }}
              >
                <Trash2 className="size-4" aria-hidden /> {t('ads.remove')}
              </Button>
            )}
          </div>
        )}
        <ErrorText error={review.error} />
      </div>
    </li>
  );
}

/** User ads (0029): review queue, live ads, and a summary of views and points spent. */
export default function Ads() {
  const { t } = useAdminT();
  const qc = useQueryClient();
  const [status, setStatus] = useState('pending');
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['adminAds', status, page],
    queryFn: () => adminApi.ads({ status, limit: PAGE, offset: (page - 1) * PAGE }),
    placeholderData: keepPreviousData,
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['adminAds'] });
    qc.invalidateQueries({ queryKey: ['adminAdsSummary'] });
  };
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">{t('nav.ads')}</h1>
      <Summary />
      <Panel>
        <Tabs
          label={t('common.status')}
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
          tabs={['pending', 'live', 'ended', 'stopped', 'rejected', 'removed', 'all'].map((s) => [
            s,
            t(`ads.tabs.${s}`),
          ])}
        />
        {q.isPending && <CardSkeleton />}
        {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
        {q.isSuccess && !q.data.ads.length && <p className="text-sm text-muted">{t('ads.none')}</p>}
        {q.isSuccess && (
          <ul>
            {q.data.ads.map((ad) => (
              <AdRow key={ad.id} ad={ad} onDone={refresh} />
            ))}
          </ul>
        )}
        {q.isSuccess && q.data.total > PAGE && (
          <Pager page={page} pageSize={PAGE} total={q.data.total} onPage={setPage} />
        )}
      </Panel>
    </div>
  );
}
