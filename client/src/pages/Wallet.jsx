import { useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Coins, ExternalLink } from 'lucide-react';
import { Card } from '../components/ui/Card.jsx';
import { Button } from '../components/ui/Button.jsx';
import { CardSkeleton } from '../components/ui/Skeleton.jsx';
import { EmptyState, ErrorState } from '../components/ui/States.jsx';
import { endpoints } from '../api/endpoints.js';
import { PI_NETWORK } from '../pi/network.js';
import { useTopUp } from '../lib/topup.jsx';

// DECISION: explorer URL is configurable; the default follows Pi's public block explorer layout.
const EXPLORER = (
  import.meta.env.VITE_PI_EXPLORER_TX_URL ?? `https://blockexplorer.minepi.com/${PI_NETWORK}/transactions/`
).replace(/\/?$/, '/');

const METERS = [
  ['voice_transcriptions', 'voice'],
  ['goods_searches', 'goods'],
  ['match_chats', 'match'],
];

function Meter({ label, used, free }) {
  const pct = free > 0 ? Math.min(100, (used / free) * 100) : 0;
  return (
    <div>
      <div className="flex justify-between text-sm">
        <span>{label}</span>
        <span className="text-muted tabular-nums">
          {used}/{free}
        </span>
      </div>
      <div
        className="mt-1 h-2 overflow-hidden rounded-full bg-line"
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={free}
        aria-valuenow={used}
      >
        <div
          className={`h-full ${pct >= 100 ? 'bg-amber-500' : 'bg-brand-600'}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

function Ledger() {
  const { t, i18n } = useTranslation();
  const q = useInfiniteQuery({
    queryKey: ['walletLedger'],
    queryFn: ({ pageParam }) => endpoints.walletLedger(pageParam),
    initialPageParam: null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  if (q.isPending) return <CardSkeleton />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const rows = q.data.pages.flatMap((p) => p.entries);
  if (!rows.length) return <EmptyState title={t('wallet.noHistory')} />;
  return (
    <>
      <ul className="divide-y divide-line">
        {rows.map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-3 py-2 text-sm">
            <span>
              <span className="block font-medium">
                {t(`wallet.reasons.${r.reason}`, { defaultValue: r.reason })}
              </span>
              <span className="text-xs text-muted">
                {new Date(r.createdAt).toLocaleString(i18n.language)}
              </span>
            </span>
            <span className="text-end tabular-nums">
              <span
                className={`block font-semibold ${r.delta > 0 ? 'text-emerald-700 dark:text-emerald-300' : ''}`}
              >
                {r.delta > 0 ? '+' : ''}
                {r.delta.toLocaleString(i18n.language)}
              </span>
              <span className="text-xs text-muted">
                {t('wallet.balanceAfter', { count: r.balanceAfter.toLocaleString(i18n.language) })}
              </span>
            </span>
          </li>
        ))}
      </ul>
      {q.hasNextPage && (
        <Button
          variant="secondary"
          size="sm"
          className="mt-2"
          onClick={() => q.fetchNextPage()}
          loading={q.isFetchingNextPage}
        >
          {t('wallet.loadMore')}
        </Button>
      )}
    </>
  );
}

function Payments() {
  const { t, i18n } = useTranslation();
  const q = useQuery({ queryKey: ['payments'], queryFn: endpoints.payments });
  if (q.isPending) return <CardSkeleton />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data.payments.length) return <EmptyState title={t('wallet.noPayments')} />;
  return (
    <ul className="divide-y divide-line">
      {q.data.payments.map((p) => (
        <li key={p.paymentId} className="flex items-center justify-between gap-3 py-2 text-sm">
          <span>
            <span className="block font-medium">
              {t('wallet.piAmount', { amount: p.amount })} →{' '}
              {t('wallet.pointsValue', { count: Number(p.points).toLocaleString(i18n.language) })}
            </span>
            <span className="text-xs text-muted">{new Date(p.createdAt).toLocaleString(i18n.language)}</span>
          </span>
          <span className="text-end">
            <span className="block">{t(`wallet.status.${p.status}`, { defaultValue: p.status })}</span>
            {p.txid && (
              <a
                href={`${EXPLORER}${encodeURIComponent(p.txid)}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs text-brand-700 underline dark:text-brand-200"
              >
                {t('wallet.viewTx')} <ExternalLink className="size-3" aria-hidden />
              </a>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Points wallet dashboard (Section 10.3). */
export default function Wallet() {
  const { t, i18n } = useTranslation();
  const { openTopUp } = useTopUp();
  const [tab, setTab] = useState('points');
  const w = useQuery({ queryKey: ['wallet'], queryFn: endpoints.wallet });
  const fmt = (n) => Number(n ?? 0).toLocaleString(i18n.language);

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">{t('nav.wallet')}</h1>
      {w.isPending && <CardSkeleton />}
      {w.isError && <ErrorState error={w.error} onRetry={() => w.refetch()} />}
      {w.isSuccess && (
        <>
          <Card className="space-y-3 p-5">
            <p className="text-sm text-muted">{t('wallet.balance')}</p>
            <p className="flex items-center gap-2 text-4xl font-bold tabular-nums">
              <Coins className="size-8 text-amber-600" aria-hidden /> {fmt(w.data.balance)}
            </p>
            <p className="text-sm text-muted">
              {w.data.weeksLeft === null
                ? t('wallet.weeksLeftUnknown')
                : t('wallet.weeksLeft', { count: w.data.weeksLeft })}
            </p>
            {w.data.lowBalance && (
              <p
                role="alert"
                className="flex items-center gap-2 rounded-xl bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-200"
              >
                <AlertTriangle className="size-4" aria-hidden /> {t('wallet.lowBalance')}
              </p>
            )}
            <Button onClick={() => openTopUp()}>{t('chat.topUp')}</Button>
            <p className="text-xs text-muted">{t('wallet.monthlyHint')}</p>
          </Card>

          <Card className="space-y-3 p-5">
            <h2 className="font-semibold">{t('wallet.freeChats')}</h2>
            <Meter
              label={t('wallet.meters.chat')}
              used={w.data.freeChat?.used ?? 0}
              free={w.data.freeChat?.limit ?? 0}
            />
            <p className="text-sm text-muted">{t('wallet.afterFree')}</p>
          </Card>

          <Card className="space-y-3 p-5">
            <h2 className="font-semibold">{t('wallet.thisWeek')}</h2>
            {METERS.map(([key, label]) => (
              <Meter
                key={key}
                label={t(`wallet.meters.${label}`)}
                used={w.data.usage?.[key] ?? 0}
                free={w.data.free?.[key] ?? 0}
              />
            ))}
          </Card>

          <Card className="space-y-1 p-5">
            <h2 className="font-semibold">{t('wallet.categoriesTitle')}</h2>
            <p className="text-sm">
              {t('wallet.paidCategories', {
                active: w.data.paidCategories.active,
                paused: w.data.paidCategories.paused,
              })}
            </p>
            {w.data.nextWeeklyCharge > 0 ? (
              <p className="text-sm text-muted">
                {t('wallet.upcomingCharge', {
                  points: fmt(w.data.nextWeeklyCharge),
                  date: new Date(`${w.data.nextWeekStart}T00:00:00`).toLocaleDateString(i18n.language, {
                    weekday: 'long',
                    month: 'short',
                    day: 'numeric',
                  }),
                })}
              </p>
            ) : (
              <p className="text-sm text-muted">{t('wallet.noUpcomingCharge')}</p>
            )}
          </Card>
        </>
      )}

      <Card className="p-5">
        <div role="tablist" className="mb-3 inline-flex rounded-xl border border-line p-1">
          {['points', 'payments'].map((k) => (
            <button
              key={k}
              role="tab"
              aria-selected={tab === k}
              onClick={() => setTab(k)}
              className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${tab === k ? 'bg-brand-700 text-white' : 'text-muted'}`}
            >
              {t(`wallet.tabs.${k}`)}
            </button>
          ))}
        </div>
        {tab === 'points' ? <Ledger /> : <Payments />}
      </Card>

      <p className="text-xs text-muted">{t('wallet.policy')}</p>
    </div>
  );
}
