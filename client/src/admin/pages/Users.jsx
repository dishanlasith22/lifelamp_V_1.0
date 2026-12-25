import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Search } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { CardSkeleton } from '../../components/ui/Skeleton.jsx';
import { ErrorState } from '../../components/ui/States.jsx';
import { adminApi } from '../api.js';
import { CsvButton, Pager, Panel, SimpleTable, fmtDay, fmtNum, inputCls, useAdminT } from '../ui.jsx';

const COLS = [
  'pi_username',
  'network',
  'status',
  'role',
  'country',
  'preferred_language',
  'age_band',
  'life_situation',
  'reputation_score',
  'balance',
  'last_seen_at',
  'created_at',
];

export default function Users() {
  const { t } = useAdminT();
  const nav = useNavigate();
  const [draft, setDraft] = useState('');
  const [country, setCountry] = useState('');
  const [f, setF] = useState({ q: '', status: '', role: '', country: '', page: 1 });
  const pageSize = 50;
  const q = useQuery({
    queryKey: ['adminUsers', f],
    queryFn: () => adminApi.users({ ...f, pageSize }),
    placeholderData: keepPreviousData,
  });
  const set = (k, v) => setF((s) => ({ ...s, [k]: v, page: 1 }));
  const labels = {
    pi_username: t('users.username'),
    network: t('users.network'),
    status: t('common.status'),
    role: t('common.role'),
    country: t('common.country'),
    preferred_language: t('users.language'),
    age_band: t('users.band'),
    life_situation: t('users.situation'),
    reputation_score: t('users.reputation'),
    balance: t('users.balance'),
    last_seen_at: t('users.lastSeen'),
    created_at: t('users.joined'),
  };
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">{t('nav.users')}</h1>
      <Panel
        actions={
          <CsvButton
            name="users"
            columns={['id', ...COLS]}
            getRows={() => adminApi.users({ ...f, page: 1, pageSize: 200 }).then((r) => r.rows)}
          />
        }
      >
        <div className="mb-3 flex flex-wrap items-end gap-2">
          <form
            className="flex gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              set('q', draft);
            }}
          >
            <label htmlFor="u-search" className="sr-only">
              {t('users.searchPlaceholder')}
            </label>
            <input
              id="u-search"
              className={`${inputCls} w-52`}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={t('users.searchPlaceholder')}
            />
            <Button size="sm" variant="secondary" type="submit" aria-label={t('common.search')}>
              <Search className="size-4" aria-hidden />
            </Button>
          </form>
          <Select
            id="u-status"
            label={t('common.status')}
            value={f.status}
            onChange={(v) => set('status', v)}
            options={['active', 'suspended', 'banned', 'age_review']}
          />
          <Select
            id="u-role"
            label={t('common.role')}
            value={f.role}
            onChange={(v) => set('role', v)}
            options={['user', 'reviewer', 'moderator', 'admin', 'super_admin']}
          />
          <label className="text-xs text-muted" htmlFor="u-country">
            {t('common.country')}
            <input
              id="u-country"
              className={`${inputCls} mt-0.5 w-20 uppercase`}
              maxLength={2}
              value={country}
              onChange={(e) => {
                const v = e.target.value.toUpperCase().replace(/[^A-Z]/g, '');
                setCountry(v);
                if (v.length === 0 || v.length === 2) set('country', v);
              }}
            />
          </label>
        </div>
        {q.isPending ? (
          <CardSkeleton />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : (
          <>
            <SimpleTable
              rows={q.data.rows}
              columns={COLS}
              labels={labels}
              onRow={(r) => nav(`/admin/users/${r.id}`)}
              format={{
                pi_username: (v) => <span className="font-medium">@{v}</span>,
                status: (v) => <StatusBadge status={v} />,
                reputation_score: fmtNum,
                balance: fmtNum,
                last_seen_at: fmtDay,
                created_at: fmtDay,
              }}
            />
            <Pager
              page={f.page}
              pageSize={pageSize}
              total={q.data.total}
              onPage={(p) => setF((s) => ({ ...s, page: p }))}
            />
          </>
        )}
      </Panel>
    </div>
  );
}

export function StatusBadge({ status }) {
  const cls =
    status === 'active'
      ? 'bg-subtle'
      : status === 'banned'
        ? 'bg-red-100 text-red-900 dark:bg-red-950/50 dark:text-red-100'
        : 'bg-amber-100 text-amber-950 dark:bg-amber-950/50 dark:text-amber-100';
  return <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${cls}`}>{status}</span>;
}

function Select({ id, label, value, onChange, options }) {
  const { t } = useAdminT();
  return (
    <label className="text-xs text-muted" htmlFor={id}>
      {label}
      <select
        id={id}
        className={`${inputCls} mt-0.5 w-36`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">{t('common.all')}</option>
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    </label>
  );
}
