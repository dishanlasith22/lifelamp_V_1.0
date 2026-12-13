import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle } from 'lucide-react';
import { CardSkeleton } from '../../components/ui/Skeleton.jsx';
import { ErrorState } from '../../components/ui/States.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { adminApi } from '../api.js';
import {
  BarChart,
  HBarList,
  Panel,
  SimpleTable,
  Stat,
  fmtDay,
  fmtNum,
  fmtUsd,
  inputCls,
  useAdminT,
} from '../ui.jsx';

const isoDay = (d) => d.toISOString().slice(0, 10);

/** Date window: "from" and "to" as dates; defaults to the last 30 days. */
export function useWindow() {
  const [win, setWin] = useState(() => {
    const to = new Date();
    return {
      from: isoDay(new Date(to.getTime() - 30 * 86400_000)),
      to: isoDay(new Date(to.getTime() + 86400_000)),
    };
  });
  return [win, setWin];
}

export function WindowPicker({ value, onChange }) {
  const { t } = useAdminT();
  const [draft, setDraft] = useState(value);
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        onChange(draft);
      }}
    >
      <label className="text-xs text-muted">
        {t('common.from')}
        <input
          type="date"
          className={`${inputCls} mt-0.5`}
          value={draft.from}
          onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value }))}
        />
      </label>
      <label className="text-xs text-muted">
        {t('common.to')}
        <input
          type="date"
          className={`${inputCls} mt-0.5`}
          value={draft.to}
          onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))}
        />
      </label>
      <Button size="sm" variant="secondary" type="submit">
        {t('common.apply')}
      </Button>
    </form>
  );
}

/** Per-user AI usage with cost vs revenue (Section 13.2). Used here and on the user page. */
export function UserAiUsage({ userId, win }) {
  const { t } = useAdminT();
  const q = useQuery({
    queryKey: ['adminAiUser', userId, win],
    queryFn: () => adminApi.aiUsage(userId, win),
  });
  if (q.isPending) return <CardSkeleton />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const u = q.data;
  const revenue = u.pi_usd_estimate ? Number(u.pi_paid) * Number(u.pi_usd_estimate) : null;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat
          label={t('aiUsage.calls')}
          value={fmtNum(u.totals.calls)}
          sub={t('aiUsage.callsToday', { n: fmtNum(u.calls_today) })}
        />
        <Stat
          label={t('aiUsage.tokens')}
          value={fmtNum(u.totals.total_tokens)}
          sub={`${t('aiUsage.input')}: ${fmtNum(u.totals.input_tokens)} · ${t('aiUsage.output')}: ${fmtNum(u.totals.output_tokens)}`}
        />
        <Stat label={t('aiUsage.cost')} value={fmtUsd(u.totals.cost_usd)} />
        <Stat
          label={t('aiUsage.piPaid')}
          value={fmtNum(u.pi_paid, 4)}
          sub={
            revenue == null
              ? null
              : `${t('aiUsage.revenue')} ${fmtUsd(revenue)} · ${t('aiUsage.pointsSpent')}: ${fmtNum(u.points_spent)}`
          }
          tone={revenue != null && revenue < Number(u.totals.cost_usd) ? 'warn' : null}
        />
      </div>
      {revenue == null && <p className="text-xs text-muted">{t('aiUsage.revenueUnknown')}</p>}
      <div>
        <h3 className="mb-1 text-sm font-semibold">{t('aiUsage.byDay')}</h3>
        <BarChart
          data={u.by_day.map((d) => ({ ...d, day: fmtDay(d.day) }))}
          valueKey="calls"
          labelKey="day"
          label={t('aiUsage.byDay')}
          height={120}
        />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <h3 className="mb-1 text-sm font-semibold">{t('aiUsage.byPurpose')}</h3>
          <SimpleTable
            rows={u.by_purpose}
            columns={['key', 'calls', 'input_tokens', 'output_tokens', 'cost']}
            labels={{
              key: t('ai.purpose'),
              calls: t('aiUsage.calls'),
              input_tokens: t('aiUsage.input'),
              output_tokens: t('aiUsage.output'),
              cost: t('aiUsage.cost'),
            }}
            format={{ calls: fmtNum, input_tokens: fmtNum, output_tokens: fmtNum, cost: fmtUsd }}
          />
        </div>
        <div>
          <h3 className="mb-1 text-sm font-semibold">{t('aiUsage.byRole')}</h3>
          <HBarList data={u.by_role} valueKey="calls" />
        </div>
      </div>
    </div>
  );
}

export default function AiUsage() {
  const { t } = useAdminT();
  const [win, setWin] = useWindow();
  const [params, setParams] = useSearchParams();
  const selected = params.get('user');
  const top = useQuery({ queryKey: ['adminAiTop', win], queryFn: () => adminApi.aiTop(win) });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h1 className="text-2xl font-bold">{t('nav.aiUsage')}</h1>
        <WindowPicker value={win} onChange={setWin} />
      </div>
      <Panel
        title={t('aiUsage.top')}
        description={top.data ? t('aiUsage.average', { avg: fmtNum(top.data.average_tokens) }) : null}
      >
        {top.isPending ? (
          <CardSkeleton />
        ) : top.isError ? (
          <ErrorState error={top.error} onRetry={() => top.refetch()} />
        ) : (
          <SimpleTable
            rows={top.data.rows}
            columns={['pi_username', 'calls', 'tokens', 'cost_usd', 'pi_paid', 'flagged']}
            labels={{
              pi_username: t('aiUsage.user'),
              calls: t('aiUsage.calls'),
              tokens: t('aiUsage.tokens'),
              cost_usd: t('aiUsage.cost'),
              pi_paid: t('aiUsage.piPaid'),
              flagged: '',
            }}
            format={{
              pi_username: (v, r) => (
                <button
                  type="button"
                  className="font-medium text-brand-700 underline dark:text-brand-200"
                  onClick={() => setParams({ user: r.user_id })}
                >
                  @{v}
                </button>
              ),
              calls: fmtNum,
              tokens: fmtNum,
              cost_usd: fmtUsd,
              pi_paid: (v) => fmtNum(v, 4),
              flagged: (v) =>
                v ? (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800 dark:text-amber-200">
                    <AlertTriangle className="size-3.5" aria-hidden /> {t('aiUsage.flagged')}
                  </span>
                ) : null,
            }}
          />
        )}
      </Panel>
      <Panel
        title={
          selected
            ? `${t('aiUsage.user')}: @${top.data?.rows.find((r) => r.user_id === selected)?.pi_username ?? '…'}`
            : t('aiUsage.user')
        }
        actions={
          selected && (
            <Link className="text-sm underline" to={`/admin/users/${selected}`}>
              {t('users.profile')}
            </Link>
          )
        }
      >
        {selected ? (
          <UserAiUsage userId={selected} win={win} />
        ) : (
          <p className="text-sm text-muted">{t('aiUsage.pickUser')}</p>
        )}
      </Panel>
    </div>
  );
}
