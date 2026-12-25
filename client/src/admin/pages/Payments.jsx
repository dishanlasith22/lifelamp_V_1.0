import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '../../components/ui/Button.jsx';
import { CardSkeleton } from '../../components/ui/Skeleton.jsx';
import { ErrorState } from '../../components/ui/States.jsx';
import { adminApi } from '../api.js';
import { CsvButton, ErrorText, Pager, Panel, SimpleTable, fmtDate, inputCls, useAdminT } from '../ui.jsx';

const COLS = [
  'created_at',
  'pi_username',
  'network',
  'package_id',
  'amount',
  'points_to_credit',
  'status',
  'credited',
  'txid',
  'pi_payment_id',
];

export default function Payments() {
  const { t } = useAdminT();
  const qc = useQueryClient();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['adminPayments', status, page],
    queryFn: () => adminApi.payments({ status, page, pageSize: 50 }),
    placeholderData: keepPreviousData,
  });
  const re = useMutation({
    mutationFn: adminApi.recheck,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['adminPayments'] }),
  });
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">{t('nav.payments')}</h1>
      <p className="text-sm text-muted">{t('payments.noRefunds')}</p>
      <Panel
        actions={
          <CsvButton
            name="payments"
            columns={COLS}
            getRows={() => adminApi.payments({ status, page: 1, pageSize: 1000 }).then((r) => r.rows)}
          />
        }
      >
        <label className="mb-3 block text-xs text-muted">
          {t('common.status')}
          <select
            className={`${inputCls} mt-0.5 w-40`}
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
          >
            <option value="">{t('common.all')}</option>
            {['created', 'approved', 'completed', 'cancelled', 'failed'].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        {re.isSuccess && (
          <p role="status" className="mb-2 text-sm">
            {t('payments.recheckDone', { status: re.data.status ?? re.data.result ?? 'ok' })}
          </p>
        )}
        <ErrorText error={re.error} />
        {q.isPending ? (
          <CardSkeleton />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : (
          <>
            <SimpleTable
              rows={q.data.rows}
              columns={[...COLS.slice(0, 9), 'actions']}
              labels={{
                created_at: t('payments.created'),
                pi_username: t('aiUsage.user'),
                network: t('users.network'),
                package_id: t('payments.package'),
                amount: t('payments.amount'),
                points_to_credit: t('payments.points'),
                credited: t('payments.credited'),
                txid: t('payments.txid'),
                actions: '',
              }}
              format={{
                created_at: fmtDate,
                pi_username: (v) => (v ? `@${v}` : '—'),
                credited: (v) => (v ? '✓' : '—'),
                actions: (_v, r) =>
                  ['created', 'approved', 'failed'].includes(r.status) ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={re.isPending && re.variables === r.pi_payment_id}
                      onClick={() => re.mutate(r.pi_payment_id)}
                    >
                      {t('payments.recheck')}
                    </Button>
                  ) : null,
              }}
            />
            <Pager page={page} pageSize={50} total={q.data.total} onPage={setPage} />
          </>
        )}
      </Panel>
    </div>
  );
}
