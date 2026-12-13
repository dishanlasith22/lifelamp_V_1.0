import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Flag } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { CardSkeleton } from '../../components/ui/Skeleton.jsx';
import { ErrorState } from '../../components/ui/States.jsx';
import { IntentReviewQueue } from '../../components/admin/IntentReviewQueue.jsx';
import { adminApi } from '../api.js';
import { ResourceTable } from '../ResourceTable.jsx';
import { Dialog, ErrorText, Pager, Panel, SimpleTable, Tabs, fmtDate, inputCls, useAdminT } from '../ui.jsx';

export default function Moderation() {
  const { t } = useAdminT();
  const [tab, setTab] = useState('reports');
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">{t('nav.moderation')}</h1>
      <Tabs
        label={t('nav.moderation')}
        value={tab}
        onChange={setTab}
        tabs={[
          ['reports', t('moderation.reports')],
          ['posts', t('moderation.posts')],
          ['rules', t('moderation.rules')],
        ]}
      />
      {tab === 'reports' && <Reports />}
      {tab === 'posts' && <IntentReviewQueue />}
      {tab === 'rules' && <ResourceTable name="prohibited_rules" title={t('moderation.rules')} />}
    </div>
  );
}

function Reports() {
  const { t } = useAdminT();
  const [status, setStatus] = useState('open');
  const [type, setType] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(null);
  const q = useQuery({
    queryKey: ['adminReports', status, type, page],
    queryFn: () => adminApi.reports({ status, type, page }),
    placeholderData: keepPreviousData,
  });
  return (
    <Panel>
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <Tabs
          label={t('common.status')}
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
          tabs={[
            ['open', t('moderation.open')],
            ['resolved', t('moderation.resolved')],
          ]}
        />
        <label className="text-xs text-muted">
          {t('moderation.type')}
          <select
            className={`${inputCls} mt-0.5 w-40`}
            value={type}
            onChange={(e) => {
              setType(e.target.value);
              setPage(1);
            }}
          >
            <option value="">{t('common.all')}</option>
            {['user', 'intent', 'match_message'].map((k) => (
              <option key={k} value={k}>
                {t(`moderation.types.${k}`)}
              </option>
            ))}
          </select>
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
            columns={['created_at', 'target_type', 'reason', 'reporter', 'subject', 'status']}
            labels={{
              created_at: t('audit.when'),
              target_type: t('moderation.type'),
              reason: t('common.reason'),
              reporter: t('moderation.reporter'),
              subject: t('moderation.subject'),
              status: t('common.status'),
            }}
            onRow={(r) => setOpen(r.id)}
            format={{
              created_at: fmtDate,
              target_type: (v) => t(`moderation.types.${v}`),
              reporter: (v) => (v?.pi_username ? `@${v.pi_username}` : '—'),
              subject: (v) => (v?.pi_username ? `@${v.pi_username} (${v.reputation_score})` : '—'),
            }}
          />
          <Pager page={page} pageSize={50} total={q.data.total} onPage={setPage} />
        </>
      )}
      {open && <ReportDetail id={open} onClose={() => setOpen(null)} />}
    </Panel>
  );
}

function ReportDetail({ id, onClose }) {
  const { t } = useAdminT();
  const qc = useQueryClient();
  const [remove, setRemove] = useState(false);
  const [days, setDays] = useState(0);
  const q = useQuery({ queryKey: ['adminReport', id], queryFn: () => adminApi.report(id) });
  const m = useMutation({
    mutationFn: (decision) =>
      adminApi.resolveReport(id, { decision, remove, suspendDays: Number(days) || 0 }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['adminReports'] });
      qc.invalidateQueries({ queryKey: ['adminOverview'] });
      onClose();
    },
  });
  return (
    <Dialog title={t('moderation.reports')} onClose={onClose}>
      {q.isPending ? (
        <CardSkeleton />
      ) : q.isError ? (
        <ErrorState error={q.error} />
      ) : (
        (() => {
          const { report: r, others, context: c } = q.data;
          const isOpen = ['open', 'reviewing'].includes(r.status);
          return (
            <div className="space-y-4 text-sm">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
                <dt className="text-muted">{t('moderation.type')}</dt>
                <dd>{t(`moderation.types.${r.target_type}`)}</dd>
                <dt className="text-muted">{t('common.reason')}</dt>
                <dd className="font-semibold">{r.reason}</dd>
                <dt className="text-muted">{t('moderation.reporter')}</dt>
                <dd>@{r.reporter?.pi_username ?? '—'}</dd>
                <dt className="text-muted">{t('moderation.subject')}</dt>
                <dd>
                  {r.subject
                    ? `@${r.subject.pi_username} · ${r.subject.status} · ${r.subject.reputation_score}`
                    : '—'}
                </dd>
                <dt className="text-muted">{t('audit.when')}</dt>
                <dd>{fmtDate(r.created_at)}</dd>
                <dt className="text-muted">{t('common.status')}</dt>
                <dd>{r.status}</dd>
              </dl>
              {r.details && <p className="whitespace-pre-wrap rounded-lg bg-subtle p-2">{r.details}</p>}
              {c.intent && (
                <section>
                  <h3 className="mb-1 font-semibold">{t('moderation.post')}</h3>
                  <div className="flex gap-3 rounded-xl border border-line p-3">
                    {c.intent.photo_url && (
                      <img src={c.intent.photo_url} alt="" className="size-24 rounded-lg object-cover" />
                    )}
                    <div>
                      <p className="font-medium">{c.intent.title}</p>
                      <p className="text-muted">
                        {c.intent.kind} · {c.intent.item_category} · {c.intent.moderation_status} ·{' '}
                        {c.intent.status}
                      </p>
                      {c.intent.description && (
                        <p className="mt-1 whitespace-pre-wrap">{c.intent.description}</p>
                      )}
                    </div>
                  </div>
                </section>
              )}
              {c.message && (
                <section>
                  <h3 className="mb-1 font-semibold">{t('moderation.message')}</h3>
                  <p className="rounded-xl border border-line p-2">
                    <span className="text-muted">@{c.message.sender}: </span>
                    {c.message.content}
                  </p>
                  {c.room && (
                    <p className="mt-1 text-xs text-muted">
                      {t('moderation.roomStatus', { status: c.room.status })}
                    </p>
                  )}
                </section>
              )}
              {c.room?.messages && (
                <section>
                  <h3 className="mb-1 font-semibold">{t('moderation.roomMessages')}</h3>
                  <ol className="max-h-72 space-y-1 overflow-y-auto rounded-xl border border-line p-2">
                    {c.room.messages.map((msg) => (
                      <li
                        key={msg.id}
                        className={msg.reported ? 'rounded bg-amber-50 p-1 dark:bg-amber-950/30' : ''}
                      >
                        {msg.reported && <Flag className="me-1 inline size-3.5" aria-label="reported" />}
                        <span className="text-muted">
                          {fmtDate(msg.created_at)} @{msg.sender}:{' '}
                        </span>
                        {msg.content}
                      </li>
                    ))}
                  </ol>
                </section>
              )}
              {others.length > 0 && (
                <section>
                  <h3 className="mb-1 font-semibold">
                    {t('moderation.otherReports')} ({others.length})
                  </h3>
                  <ul className="space-y-1">
                    {others.map((o) => (
                      <li key={o.id}>
                        {fmtDate(o.created_at)} · @{o.reporter?.pi_username} · {o.reason} · {o.status}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {isOpen && (
                <section className="space-y-2 border-t border-line pt-3">
                  <p className="text-xs text-muted">{t('moderation.actionNote')}</p>
                  {r.target_type !== 'user' && (
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        className="size-5 accent-brand-700"
                        checked={remove}
                        onChange={(e) => setRemove(e.target.checked)}
                      />
                      {t('moderation.removeContent')}
                    </label>
                  )}
                  <label className="block text-xs text-muted">
                    {t('moderation.suspendDays')}
                    <input
                      type="number"
                      min={0}
                      max={365}
                      className={`${inputCls} mt-0.5 w-24`}
                      value={days}
                      onChange={(e) => setDays(e.target.value)}
                    />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="secondary"
                      loading={m.isPending && m.variables === 'dismiss'}
                      onClick={() => m.mutate('dismiss')}
                    >
                      {t('moderation.dismiss')}
                    </Button>
                    <Button
                      variant="danger"
                      loading={m.isPending && m.variables === 'action'}
                      onClick={() => m.mutate('action')}
                    >
                      {t('moderation.action')}
                    </Button>
                  </div>
                  <ErrorText error={m.error} />
                </section>
              )}
            </div>
          );
        })()
      )}
    </Dialog>
  );
}
