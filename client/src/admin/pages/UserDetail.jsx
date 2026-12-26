import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Lock } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { CardSkeleton } from '../../components/ui/Skeleton.jsx';
import { ErrorState } from '../../components/ui/States.jsx';
import { adminApi } from '../api.js';
import { ErrorText, Panel, SimpleTable, Stat, fmtDate, fmtDay, fmtNum, inputCls, useAdminT } from '../ui.jsx';
import { UserAiUsage, WindowPicker, useWindow } from './AiUsage.jsx';
import { StatusBadge } from './Users.jsx';

const RANK = { user: 0, reviewer: 1, moderator: 2, admin: 3, super_admin: 4 };

export default function UserDetail({ role }) {
  const { t } = useAdminT();
  const { id } = useParams();
  const qc = useQueryClient();
  const [win, setWin] = useWindow();
  const q = useQuery({ queryKey: ['adminUser', id], queryFn: () => adminApi.user(id) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['adminUser', id] });
  if (q.isPending) return <CardSkeleton />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const { user: u, wallet, categories, counts, payments, ledger, reports } = q.data;
  const canAct = RANK[u.role] < RANK[role];
  return (
    <div className="space-y-4">
      <Link to="/admin/users" className="inline-flex items-center gap-1 text-sm underline">
        <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden /> {t('nav.users')}
      </Link>
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-2xl font-bold">@{u.pi_username}</h1>
        <StatusBadge status={u.status} />
        <span className="rounded-full bg-subtle px-2 py-0.5 text-xs">{u.role}</span>
      </div>
      <p className="flex items-center gap-1.5 text-xs text-muted">
        <Lock className="size-3.5" aria-hidden /> {t('users.noChat')}
      </p>

      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title={t('users.profile')}>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
            {[
              ['band', u.age_band],
              [
                'situation',
                [(u.life_situations ?? [u.life_situation]).join(' + '), u.study_field, u.work_field]
                  .filter(Boolean)
                  .join(' · '),
              ],
              ['language', u.preferred_language],
            ].map(([k, v]) => (
              <Row key={k} label={t(`users.${k}`)} value={v} />
            ))}
            <Row label={t('common.country')} value={[u.country, u.region].filter(Boolean).join(' · ')} />
            <Row label="Gender" value={u.gender} />
            <Row label="Timezone" value={u.timezone} />
            <Row label={t('users.reputation')} value={u.reputation_score} />
            <Row label={t('users.joined')} value={fmtDate(u.created_at)} />
            <Row label={t('users.lastSeen')} value={fmtDate(u.last_seen_at)} />
            <Row label="18+ confirmed" value={fmtDate(u.adult_confirmed_at)} />
          </dl>
        </Panel>
        <Panel title={t('users.counts')}>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
            {Object.entries(counts).map(([k, v]) => (
              <Row key={k} label={t(`users.countsLabels.${k}`)} value={fmtNum(v)} />
            ))}
          </dl>
        </Panel>
      </div>

      {canAct && <StatusActions user={u} onDone={refresh} />}
      {canAct && <AiLimits user={u} onDone={refresh} />}
      {role === 'super_admin' && u.id && <RoleAndPoints user={u} onDone={refresh} />}

      <Panel title={t('users.wallet')}>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label={t('users.balance')} value={fmtNum(wallet?.balance ?? 0)} />
          <Stat label="Lifetime topped up" value={fmtNum(wallet?.lifetime_topped_up ?? 0)} />
          <Stat label="Lifetime spent" value={fmtNum(wallet?.lifetime_spent ?? 0)} />
          <Stat label="Last top-up" value={fmtDay(wallet?.last_topup_at)} />
        </div>
        <h3 className="mb-1 mt-4 text-sm font-semibold">{t('users.ledger')}</h3>
        <SimpleTable
          rows={ledger}
          columns={['created_at', 'reason', 'delta', 'balance_after', 'ref_type']}
          format={{ created_at: fmtDate }}
        />
        <h3 className="mb-1 mt-4 text-sm font-semibold">{t('users.payments')}</h3>
        <SimpleTable
          rows={payments}
          columns={['created_at', 'package_id', 'amount', 'points_to_credit', 'status', 'credited', 'txid']}
          format={{ created_at: fmtDate, credited: (v) => (v ? '✓' : '—') }}
        />
      </Panel>

      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title={t('users.categories')}>
          <SimpleTable
            rows={categories}
            columns={['key', 'slot_source', 'status', 'added_at']}
            format={{ added_at: fmtDay }}
          />
        </Panel>
        <Panel title={t('users.reports')}>
          <SimpleTable
            rows={reports}
            columns={['created_at', 'target_type', 'reason', 'status']}
            format={{ created_at: fmtDay }}
          />
        </Panel>
      </div>

      <Panel title={t('users.aiUsage')} actions={<WindowPicker value={win} onChange={setWin} />}>
        <UserAiUsage userId={u.id} win={win} />
      </Panel>
    </div>
  );
}

function Row({ label, value }) {
  return (
    <>
      <dt className="text-muted">{label}</dt>
      <dd className="truncate">
        {value === null || value === undefined || value === '' ? '—' : String(value)}
      </dd>
    </>
  );
}

function StatusActions({ user, onDone }) {
  const { t } = useAdminT();
  const [days, setDays] = useState(7);
  const m = useMutation({ mutationFn: (body) => adminApi.setStatus(user.id, body), onSuccess: onDone });
  const unsusp = useMutation({ mutationFn: () => adminApi.unsuspendMatching(user.id), onSuccess: onDone });
  return (
    <Panel title={t('users.statusActions')}>
      {user.status === 'age_review' && <p className="mb-2 text-sm">{t('users.ageReviewNote')}</p>}
      {user.suspended_until && (
        <p className="mb-2 text-sm text-muted">Suspended until {fmtDate(user.suspended_until)}</p>
      )}
      <div className="flex flex-wrap items-end gap-2">
        {user.status !== 'active' && (
          <Button size="sm" onClick={() => m.mutate({ status: 'active' })} loading={m.isPending}>
            {t('users.restore')}
          </Button>
        )}
        <label className="text-xs text-muted">
          {t('common.days')}
          <input
            type="number"
            min={1}
            max={365}
            className={`${inputCls} mt-0.5 w-20`}
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
          />
        </label>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => m.mutate({ status: 'suspended', days })}
          loading={m.isPending}
        >
          {t('users.suspend')}
        </Button>
        {user.status !== 'banned' && (
          <Button
            size="sm"
            variant="danger"
            onClick={() => window.confirm(t('users.confirmBan')) && m.mutate({ status: 'banned' })}
            loading={m.isPending}
          >
            {t('users.ban')}
          </Button>
        )}
      </div>
      {user.matching_suspended_until && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          <span>{t('users.matchingSuspended', { date: fmtDate(user.matching_suspended_until) })}</span>
          <Button size="sm" variant="secondary" onClick={() => unsusp.mutate()} loading={unsusp.isPending}>
            {t('users.unsuspendMatching')}
          </Button>
        </div>
      )}
      <ErrorText error={m.error ?? unsusp.error} />
    </Panel>
  );
}

function AiLimits({ user, onDone }) {
  const { t } = useAdminT();
  const [cap, setCap] = useState(user.ai_daily_cap ?? '');
  const [blocked, setBlocked] = useState(Boolean(user.ai_blocked));
  const m = useMutation({
    mutationFn: () =>
      adminApi.setAi(user.id, { ai_daily_cap: cap === '' ? null : Number(cap), ai_blocked: blocked }),
    onSuccess: onDone,
  });
  return (
    <Panel title={t('users.aiLimits')}>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        <label className="text-xs text-muted">
          {t('users.aiCap')}
          <input
            type="number"
            min={0}
            max={100000}
            className={`${inputCls} mt-0.5 w-32`}
            value={cap}
            onChange={(e) => setCap(e.target.value)}
          />
        </label>
        <label className="flex min-h-10 items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-5 accent-brand-700"
            checked={blocked}
            onChange={(e) => setBlocked(e.target.checked)}
          />
          {t('users.aiBlocked')}
        </label>
        <Button size="sm" type="submit" loading={m.isPending}>
          {m.isSuccess ? t('common.saved') : t('common.save')}
        </Button>
      </form>
      <ErrorText error={m.error} />
    </Panel>
  );
}

function RoleAndPoints({ user, onDone }) {
  const { t } = useAdminT();
  const [role, setRole] = useState(user.role);
  const [delta, setDelta] = useState('');
  const [note, setNote] = useState('');
  const roleM = useMutation({ mutationFn: () => adminApi.setRole(user.id, role), onSuccess: onDone });
  const pts = useMutation({
    mutationFn: () => adminApi.adjustPoints(user.id, { delta: Number(delta), note }),
    onSuccess: () => {
      setDelta('');
      setNote('');
      onDone();
    },
  });
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Panel title={t('users.roleTitle')}>
        <div className="flex items-end gap-2">
          <label className="text-xs text-muted">
            {t('common.role')}
            <select
              className={`${inputCls} mt-0.5 w-40`}
              value={role}
              onChange={(e) => setRole(e.target.value)}
            >
              {/* Article reviewers are added in Article review → Reviewers (categories are required). */}
              {Object.keys(RANK).map((r) => (
                <option key={r} disabled={r === 'reviewer'}>
                  {r}
                </option>
              ))}
            </select>
          </label>
          <Button
            size="sm"
            onClick={() => roleM.mutate()}
            disabled={role === user.role}
            loading={roleM.isPending}
          >
            {t('common.save')}
          </Button>
        </div>
        <ErrorText error={roleM.error} />
      </Panel>
      <Panel title={t('users.points')}>
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            pts.mutate();
          }}
        >
          <label className="block text-xs text-muted">
            {t('users.pointsDelta')}
            <input
              type="number"
              required
              className={`${inputCls} mt-0.5`}
              value={delta}
              onChange={(e) => setDelta(e.target.value)}
            />
          </label>
          <label className="block text-xs text-muted">
            {t('users.pointsNote')}
            <input
              required
              minLength={3}
              maxLength={300}
              className={`${inputCls} mt-0.5`}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <Button size="sm" type="submit" loading={pts.isPending} disabled={!Number(delta)}>
            {t('common.apply')}
          </Button>
          {pts.isSuccess && (
            <p className="text-sm">{t('users.pointsDone', { balance: fmtNum(pts.data.balance) })}</p>
          )}
          <ErrorText error={pts.error} />
        </form>
      </Panel>
    </div>
  );
}
