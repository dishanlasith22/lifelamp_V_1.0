import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Button } from '../../components/ui/Button.jsx';
import { CardSkeleton } from '../../components/ui/Skeleton.jsx';
import { ErrorState } from '../../components/ui/States.jsx';
import { adminApi } from '../api.js';
import { CsvButton, Pager, Panel, SimpleTable, fmtDate, inputCls, useAdminT } from '../ui.jsx';

const COLS = ['created_at', 'actor', 'action', 'target_type', 'target_id', 'metadata'];

export default function Audit() {
  const { t } = useAdminT();
  const [draft, setDraft] = useState({ action: '', targetType: '', targetId: '' });
  const [f, setF] = useState({ ...draft, page: 1 });
  const q = useQuery({
    queryKey: ['adminAudit', f],
    queryFn: () => adminApi.audit({ ...f, pageSize: 50 }),
    placeholderData: keepPreviousData,
  });
  const field = (k, label) => (
    <label className="text-xs text-muted" key={k}>
      {label}
      <input
        className={`${inputCls} mt-0.5 w-44`}
        value={draft[k]}
        onChange={(e) => setDraft((d) => ({ ...d, [k]: e.target.value.trim() }))}
      />
    </label>
  );
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">{t('nav.audit')}</h1>
      <Panel
        actions={
          <CsvButton
            name="audit"
            columns={['id', ...COLS]}
            getRows={() => adminApi.audit({ ...f, page: 1, pageSize: 1000 }).then((r) => r.rows)}
          />
        }
      >
        <form
          className="mb-3 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setF({ ...draft, page: 1 });
          }}
        >
          {field('action', t('audit.actionFilter'))}
          {field('targetType', t('audit.targetType'))}
          {field('targetId', t('audit.targetId'))}
          <Button size="sm" variant="secondary" type="submit">
            {t('common.apply')}
          </Button>
        </form>
        {q.isPending ? (
          <CardSkeleton />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : (
          <>
            <SimpleTable
              rows={q.data.rows}
              columns={COLS}
              labels={{
                created_at: t('audit.when'),
                actor: t('audit.actor'),
                action: t('audit.action'),
                target_type: t('audit.targetType'),
                target_id: t('audit.targetId'),
                metadata: t('common.details'),
              }}
              format={{
                created_at: fmtDate,
                actor: (v) => (v && v !== 'system' ? `@${v}` : (v ?? '—')),
                metadata: (v) =>
                  v ? (
                    <code className="text-xs" title={JSON.stringify(v)}>
                      {JSON.stringify(v)}
                    </code>
                  ) : (
                    '—'
                  ),
              }}
            />
            <Pager
              page={f.page}
              pageSize={50}
              total={q.data.total}
              onPage={(p) => setF((s) => ({ ...s, page: p }))}
            />
          </>
        )}
      </Panel>
    </div>
  );
}
