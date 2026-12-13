import { useQuery } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import { Link } from 'react-router-dom';
import { CardSkeleton } from '../../components/ui/Skeleton.jsx';
import { ErrorState } from '../../components/ui/States.jsx';
import { adminApi } from '../api.js';
import { BarChart, HBarList, Panel, Stat, fmtDay, fmtNum, fmtUsd, useAdminT } from '../ui.jsx';

export default function Overview() {
  const { t } = useAdminT();
  const q = useQuery({ queryKey: ['adminOverview'], queryFn: adminApi.overview, refetchInterval: 60_000 });
  if (q.isPending) return <CardSkeleton />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const o = q.data;
  const hit = o.feed.deliveries_30d ? Math.max(0, 1 - o.feed.generations_30d / o.feed.deliveries_30d) : null;
  const queue = [
    ['draftArticles', o.queues.draft_articles, '/admin/articles'],
    ['articleReports', o.queues.article_reports, '/admin/articles'],
    ['openReports', o.queues.open_reports, '/admin/moderation'],
    ['intentsReview', o.queues.intents_review, '/admin/moderation'],
    ['frozenRooms', o.queues.frozen_rooms, '/admin/moderation'],
    ['ageReview', o.queues.age_review, '/admin/users'],
  ];
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">{t('nav.overview')}</h1>
      {o.ai_kill_switch && (
        <p
          role="status"
          className="flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100"
        >
          <AlertTriangle className="size-4 shrink-0" aria-hidden /> {t('overview.killOn')}
        </p>
      )}
      <Panel title={t('overview.users')}>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label={t('overview.total')} value={fmtNum(o.users.total)} />
          <Stat
            label={`${t('overview.new')} · ${t('overview.d7')}`}
            value={fmtNum(o.users.new_7d)}
            sub={`${t('overview.d1')}: ${fmtNum(o.users.new_1d)} · ${t('overview.d30')}: ${fmtNum(o.users.new_30d)}`}
          />
          <Stat label={`${t('overview.active')} · ${t('overview.d1')}`} value={fmtNum(o.users.active_1d)} />
          <Stat
            label={`${t('overview.active')} · ${t('overview.d7')}`}
            value={fmtNum(o.users.active_7d)}
            sub={`${t('overview.d30')}: ${fmtNum(o.users.active_30d)}`}
          />
        </div>
      </Panel>

      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title={t('overview.queues')}>
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {queue.map(([k, n, to]) => (
              <li key={k}>
                <Link to={to} className="block rounded-xl border border-line p-3 hover:bg-subtle">
                  <span className="block text-xs text-muted">{t(`overview.${k}`)}</span>
                  <span
                    className={`text-xl font-bold tabular-nums ${n > 0 ? 'text-amber-700 dark:text-amber-300' : ''}`}
                  >
                    {fmtNum(n)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title={t('overview.payments')}>
          <div className="grid grid-cols-3 gap-2">
            <Stat
              label={t('overview.failed')}
              value={fmtNum(o.payments.failed_7d)}
              tone={o.payments.failed_7d ? 'warn' : null}
            />
            <Stat label={t('overview.cancelled')} value={fmtNum(o.payments.cancelled_7d)} />
            <Stat
              label={t('overview.stuck')}
              value={fmtNum(o.payments.stuck)}
              tone={o.payments.stuck ? 'warn' : null}
            />
          </div>
        </Panel>
      </div>

      <Panel
        title={`${t('overview.piReceived')} · ${t('overview.pointsIssued')} · ${t('overview.pointsSpent')}`}
      >
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat
            label={`${t('overview.piReceived')} · ${t('overview.d1')}`}
            value={fmtNum(o.pi_received.d1, 4)}
            sub={`${t('overview.d7')}: ${fmtNum(o.pi_received.d7, 4)} · ${t('overview.d30')}: ${fmtNum(o.pi_received.d30, 4)}`}
          />
          <Stat
            label={`${t('overview.pointsIssued')} · ${t('overview.d30')}`}
            value={fmtNum(o.points.issued_30d)}
            sub={`${t('overview.d7')}: ${fmtNum(o.points.issued_7d)}`}
          />
          <Stat
            label={`${t('overview.pointsSpent')} · ${t('overview.d30')}`}
            value={fmtNum(o.points.spent_30d)}
            sub={`${t('overview.d7')}: ${fmtNum(o.points.spent_7d)}`}
          />
          <Stat label={t('overview.outstanding')} value={fmtNum(o.points.outstanding)} />
        </div>
      </Panel>

      <Panel title={t('overview.aiCalls')}>
        <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat
            label={`${t('overview.aiCalls')} · ${t('overview.d1')}`}
            value={fmtNum(o.ai.calls_1d)}
            sub={`${t('overview.d7')}: ${fmtNum(o.ai.calls_7d)} · ${t('overview.d30')}: ${fmtNum(o.ai.calls_30d)}`}
          />
          <Stat
            label={`${t('overview.aiTokens')} · ${t('overview.d30')}`}
            value={fmtNum(o.ai.tokens_30d)}
            sub={`${t('overview.d1')}: ${fmtNum(o.ai.tokens_1d)}`}
          />
          <Stat
            label={`${t('overview.aiCost')} · ${t('overview.d30')}`}
            value={fmtUsd(o.ai.cost_30d)}
            sub={`${t('overview.d1')}: ${fmtUsd(o.ai.cost_1d)} · ${t('overview.d7')}: ${fmtUsd(o.ai.cost_7d)}`}
          />
          <Stat
            label={t('overview.aiFailures')}
            value={fmtNum(o.ai.failures_7d)}
            tone={o.ai.failures_7d ? 'warn' : null}
          />
        </div>
        <h3 className="text-sm font-semibold">{t('overview.dailyCalls')}</h3>
        <p className="mb-2 text-xs text-muted">{t('overview.dailyCallsDesc')}</p>
        <BarChart
          data={o.ai_daily.map((d) => ({ ...d, day: fmtDay(d.day) }))}
          valueKey="calls"
          labelKey="day"
          label={t('overview.dailyCalls')}
        />
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <div>
            <h3 className="mb-2 text-sm font-semibold">{t('overview.byPurpose')}</h3>
            <HBarList data={o.ai_by_purpose} valueKey="cost" format={fmtUsd} />
          </div>
          <div>
            <h3 className="mb-2 text-sm font-semibold">{t('overview.byRole')}</h3>
            <HBarList data={o.ai_by_role} valueKey="calls" />
          </div>
        </div>
      </Panel>

      <Panel title={t('overview.feed')}>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label={t('overview.deliveries')} value={fmtNum(o.feed.deliveries_30d)} />
          <Stat label={t('overview.generations')} value={fmtNum(o.feed.generations_30d)} />
          <Stat label={t('overview.cacheHit')} value={hit == null ? '—' : `${Math.round(hit * 100)}%`} />
          <Stat label={t('overview.approvedArticles')} value={fmtNum(o.feed.approved_articles)} />
        </div>
      </Panel>

      <div className="grid gap-4 md:grid-cols-2">
        <Panel title={t('overview.byCountry')}>
          <HBarList data={o.by_country} />
        </Panel>
        <Panel title={t('overview.byLanguage')}>
          <HBarList data={o.by_language} />
        </Panel>
        <Panel title={t('overview.byBand')}>
          <HBarList data={o.by_age_band} />
        </Panel>
        <Panel title={t('overview.bySituation')}>
          <HBarList data={o.by_situation} />
        </Panel>
        <Panel title={t('overview.topCategories')} className="md:col-span-2">
          <HBarList data={o.top_categories} renderLabel={(d) => d.labels?.en ?? d.key} />
        </Panel>
      </div>
    </div>
  );
}
