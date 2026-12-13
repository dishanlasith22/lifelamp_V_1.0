import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ChevronRight, MessageCircle, Search, Trash2 } from 'lucide-react';
import { Card } from '../components/ui/Card.jsx';
import { Button } from '../components/ui/Button.jsx';
import { CardSkeleton } from '../components/ui/Skeleton.jsx';
import { EmptyState, ErrorState } from '../components/ui/States.jsx';
import { IntentForm } from '../components/match/IntentForm.jsx';
import { PhysicalMatchList } from '../components/match/PhysicalMatchList.jsx';
import { endpoints } from '../api/endpoints.js';

const TABS = ['posts', 'new', 'requests', 'chats'];

const statusChip = {
  approved: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100',
  needs_review: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100',
  pending: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100',
  rejected: 'bg-rose-100 text-rose-900 dark:bg-rose-900/40 dark:text-rose-100',
};

function MyPosts({ openId, setOpenId, goNew }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['myIntents'], queryFn: endpoints.myIntents });
  const withdraw = useMutation({
    mutationFn: (id) => endpoints.withdrawIntent(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['myIntents'] }),
  });
  if (q.isPending) return <CardSkeleton />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data.intents.length) {
    return (
      <EmptyState title={t('match.posts.empty')} body={t('match.posts.emptyBody')}>
        <Button onClick={goNew}>{t('match.tabs.new')}</Button>
      </EmptyState>
    );
  }
  return (
    <ul className="space-y-3">
      {q.data.intents.map((i) => {
        const live = i.moderationStatus === 'approved' && ['open', 'matched'].includes(i.status);
        return (
          <li key={i.id}>
            <Card className="space-y-3 p-4">
              <div className="flex gap-3">
                {i.photoUrl && (
                  <img src={i.photoUrl} alt="" className="size-16 shrink-0 rounded-lg object-cover" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold uppercase text-muted">
                    {t(`match.kind.${i.kind}`)} · {t(`match.categories.${i.itemCategory}`)}
                  </p>
                  <p className="font-semibold">{i.title}</p>
                  <p className="mt-1 flex flex-wrap gap-1.5 text-xs">
                    <span
                      className={`rounded-full px-2 py-0.5 ${statusChip[i.moderationStatus] ?? 'bg-subtle'}`}
                    >
                      {t(`match.moderation.${i.moderationStatus}`)}
                    </span>
                    {i.moderationStatus === 'approved' && (
                      <span className="rounded-full bg-subtle px-2 py-0.5">
                        {t(`match.intentStatus.${i.status}`)}
                      </span>
                    )}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {live && (
                  <Button
                    size="sm"
                    variant={openId === i.id ? 'secondary' : 'primary'}
                    onClick={() => setOpenId(openId === i.id ? null : i.id)}
                  >
                    <Search className="size-4" aria-hidden />{' '}
                    {openId === i.id ? t('match.posts.hideMatches') : t('match.posts.findMatches')}
                  </Button>
                )}
                {['open', 'matched'].includes(i.status) && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => window.confirm(t('match.posts.withdrawConfirm')) && withdraw.mutate(i.id)}
                    loading={withdraw.isPending && withdraw.variables === i.id}
                  >
                    <Trash2 className="size-4" aria-hidden /> {t('match.posts.withdraw')}
                  </Button>
                )}
              </div>
              {openId === i.id && <PhysicalMatchList intent={i} />}
            </Card>
          </li>
        );
      })}
    </ul>
  );
}

function Requests() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [notice, setNotice] = useState(null);
  const q = useQuery({
    queryKey: ['matchRequests'],
    queryFn: endpoints.matchRequests,
    refetchInterval: 30_000,
  });
  const done = () => {
    qc.invalidateQueries({ queryKey: ['matchRequests'] });
    qc.invalidateQueries({ queryKey: ['matchRooms'] });
    qc.invalidateQueries({ queryKey: ['myIntents'] });
  };
  const accept = useMutation({
    mutationFn: (id) => endpoints.acceptMatchRequest(id),
    onSuccess: (r) => (done(), navigate(`/find/rooms/${r.roomId}`)),
    onError: (err) => setNotice(err.message),
  });
  const act = useMutation({
    mutationFn: ({ id, action }) =>
      action === 'decline' ? endpoints.declineMatchRequest(id) : endpoints.cancelMatchRequest(id),
    onSuccess: done,
  });
  if (q.isPending) return <CardSkeleton />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const { incoming, outgoing } = q.data;
  const row = (r, buttons) => (
    <li key={r.id} className="rounded-xl border border-line bg-card p-3">
      <p className="text-sm">
        <strong>@{r.otherUsername}</strong> · {t('match.list.reputation', { score: r.otherReputation ?? 0 })}
      </p>
      <p className="text-sm text-muted">
        {t('match.requests.pair', { need: r.need?.title ?? '', offer: r.offer?.title ?? '' })}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">{buttons}</div>
    </li>
  );
  return (
    <div className="space-y-4">
      {notice && (
        <p
          role="alert"
          className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/30 dark:text-amber-100"
        >
          {notice}
        </p>
      )}
      <section>
        <h2 className="mb-2 font-semibold">{t('match.requests.incoming')}</h2>
        {incoming.length ? (
          <ul className="space-y-2">
            {incoming.map((r) =>
              row(r, [
                <Button
                  key="a"
                  size="sm"
                  onClick={() => accept.mutate(r.id)}
                  loading={accept.isPending && accept.variables === r.id}
                >
                  {t('match.requests.accept')}
                </Button>,
                <Button
                  key="d"
                  size="sm"
                  variant="secondary"
                  onClick={() => act.mutate({ id: r.id, action: 'decline' })}
                >
                  {t('match.requests.decline')}
                </Button>,
              ]),
            )}
          </ul>
        ) : (
          <p className="text-sm text-muted">{t('match.requests.noneIncoming')}</p>
        )}
        <p className="mt-2 text-xs text-muted">{t('match.requests.acceptNote')}</p>
      </section>
      <section>
        <h2 className="mb-2 font-semibold">{t('match.requests.outgoing')}</h2>
        {outgoing.length ? (
          <ul className="space-y-2">
            {outgoing.map((r) =>
              row(r, [
                <span key="s" className="text-sm text-muted">
                  {t('match.requestStatus.pending')}
                </span>,
                <Button
                  key="c"
                  size="sm"
                  variant="secondary"
                  onClick={() => act.mutate({ id: r.id, action: 'cancel' })}
                >
                  {t('common.cancel')}
                </Button>,
              ]),
            )}
          </ul>
        ) : (
          <p className="text-sm text-muted">{t('match.requests.noneOutgoing')}</p>
        )}
      </section>
    </div>
  );
}

function Chats() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['matchRooms'], queryFn: endpoints.matchRooms });
  if (q.isPending) return <CardSkeleton />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data.rooms.length)
    return (
      <EmptyState icon={MessageCircle} title={t('match.chats.empty')} body={t('match.chats.emptyBody')} />
    );
  return (
    <ul className="space-y-2">
      {q.data.rooms.map((r) => (
        <li key={r.id}>
          <Link
            to={`/find/rooms/${r.id}`}
            className="flex items-center gap-3 rounded-xl border border-line bg-card p-3 hover:bg-subtle"
          >
            <MessageCircle className="size-5 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block font-medium">@{r.otherUsername}</span>
              <span className="block truncate text-sm text-muted">{r.needTitle ?? r.offerTitle}</span>
            </span>
            <span className="text-xs text-muted">{t(`match.room.status.${r.status}`)}</span>
            <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Objective 3: same-country giveaways & free help. */
export default function Find() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const prefill =
    params.get('title') || params.get('kind')
      ? { kind: params.get('kind'), category: params.get('category'), title: params.get('title') }
      : null;
  const tab = TABS.includes(params.get('tab')) ? params.get('tab') : prefill ? 'new' : 'posts';
  const [openId, setOpenId] = useState(null);
  const setTab = (k) => setParams({ tab: k }, { replace: true });

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">{t('nav.find')}</h1>
        <p className="text-muted">{t('match.subtitle')}</p>
      </div>
      <div role="tablist" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
        {TABS.map((k) => (
          <button
            key={k}
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={`min-h-10 shrink-0 rounded-full px-4 text-sm font-semibold ${tab === k ? 'bg-brand-700 text-white' : 'bg-subtle hover:bg-line'}`}
          >
            {t(`match.tabs.${k}`)}
          </button>
        ))}
      </div>
      {tab === 'posts' && <MyPosts openId={openId} setOpenId={setOpenId} goNew={() => setTab('new')} />}
      {tab === 'new' && (
        <Card className="p-4">
          <IntentForm
            initial={prefill ?? {}}
            onPosted={(intent) => {
              setOpenId(intent.id);
              setTab('posts');
            }}
          />
        </Card>
      )}
      {tab === 'requests' && <Requests />}
      {tab === 'chats' && <Chats />}
      <p className="text-xs text-muted">{t('match.footer')}</p>
    </div>
  );
}
