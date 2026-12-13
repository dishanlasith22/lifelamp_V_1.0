import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  ArrowLeft,
  Ban,
  CheckCircle2,
  Flag,
  Send,
  ShieldCheck,
  ThumbsDown,
  ThumbsUp,
  XCircle,
} from 'lucide-react';
import { Button } from '../components/ui/Button.jsx';
import { Card } from '../components/ui/Card.jsx';
import { CardSkeleton } from '../components/ui/Skeleton.jsx';
import { ErrorState } from '../components/ui/States.jsx';
import { CrisisSupportCard } from '../components/CrisisSupportCard.jsx';
import { ReportDialog } from '../components/match/ReportDialog.jsx';
import { endpoints } from '../api/endpoints.js';
import { FEEDBACK_TAGS } from '../lib/matching.js';

function Feedback({ roomId, onDone }) {
  const { t } = useTranslation();
  const [rating, setRating] = useState(null);
  const send = useMutation({
    mutationFn: (tag) => endpoints.roomFeedback(roomId, { rating, tag }),
    onSuccess: onDone,
  });
  return (
    <Card className="space-y-3 p-4">
      <p className="font-semibold">{t('match.room.feedbackTitle')}</p>
      <div className="flex gap-2">
        {[1, -1].map((r) => (
          <Button
            key={r}
            variant={rating === r ? 'primary' : 'secondary'}
            onClick={() => setRating(r)}
            aria-pressed={rating === r}
          >
            {r === 1 ? (
              <ThumbsUp className="size-4" aria-hidden />
            ) : (
              <ThumbsDown className="size-4" aria-hidden />
            )}
            {t(r === 1 ? 'match.room.good' : 'match.room.bad')}
          </Button>
        ))}
      </div>
      {rating && (
        <div className="flex flex-wrap gap-2">
          {FEEDBACK_TAGS[rating].map((tag) => (
            <Button
              key={tag}
              size="sm"
              variant="soft"
              onClick={() => send.mutate(tag)}
              disabled={send.isPending}
            >
              {t(`match.room.tags.${tag}`)}
            </Button>
          ))}
          <Button
            size="sm"
            variant="secondary"
            onClick={() => send.mutate(undefined)}
            disabled={send.isPending}
          >
            {t('match.room.skipTag')}
          </Button>
        </div>
      )}
      {send.isError && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {send.error.message}
        </p>
      )}
    </Card>
  );
}

/** Opt-in match chat: retained for safety reports, polled every 5 s while open. */
export default function MatchRoom() {
  const { id } = useParams();
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState('');
  const [warning, setWarning] = useState(null);
  const [crisis, setCrisis] = useState(null);
  const [reporting, setReporting] = useState(null);
  const lastId = useRef(0);
  const endRef = useRef(null);

  const room = useQuery({ queryKey: ['matchRoom', id], queryFn: () => endpoints.matchRoom(id) });
  const open = room.data?.status === 'open';

  const merge = (list) => {
    if (!list.length) return;
    lastId.current = Math.max(lastId.current, ...list.map((m) => m.id));
    setMessages((prev) => {
      const seen = new Set(prev.map((m) => m.id));
      return [...prev, ...list.filter((m) => !seen.has(m.id))];
    });
  };
  const poll = useQuery({
    queryKey: ['roomMessages', id],
    queryFn: () => endpoints.roomMessages(id, lastId.current),
    refetchInterval: open ? 5000 : false,
    enabled: room.isSuccess,
  });
  useEffect(() => {
    if (poll.data) merge(poll.data.messages);
  }, [poll.data]);
  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' });
  }, [messages.length]);

  const refreshRoom = () => {
    qc.invalidateQueries({ queryKey: ['matchRoom', id] });
    qc.invalidateQueries({ queryKey: ['matchRooms'] });
  };
  const send = useMutation({
    mutationFn: () => endpoints.sendRoomMessage(id, text.trim()),
    onSuccess: (r) => {
      merge([r.message]);
      setText('');
      setWarning(r.warning);
      setCrisis(r.crisis);
    },
  });
  const finish = useMutation({
    mutationFn: (action) => endpoints.finishRoom(id, action),
    onSuccess: refreshRoom,
  });
  const block = useMutation({
    mutationFn: () => endpoints.blockUser(room.data.otherUserId),
    onSuccess: refreshRoom,
  });

  if (room.isPending) return <CardSkeleton />;
  if (room.isError) return <ErrorState error={room.error} onRetry={() => room.refetch()} />;
  const r = room.data;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <Link to="/find?tab=chats" className="rounded-lg p-2 hover:bg-subtle" aria-label={t('common.back')}>
          <ArrowLeft className="size-5 rtl:rotate-180" />
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-bold">@{r.otherUsername}</h1>
          <p className="truncate text-sm text-muted">{r.needTitle ?? r.offerTitle}</p>
        </div>
        <span className="rounded-full bg-subtle px-2 py-0.5 text-xs">
          {t(`match.room.status.${r.status}`)}
        </span>
      </div>

      <div className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-950 dark:bg-emerald-950/30 dark:text-emerald-100">
        <p className="mb-1 flex items-center gap-1.5 font-semibold">
          <ShieldCheck className="size-4" aria-hidden /> {t('match.room.safetyTitle')}
        </p>
        <ul className="list-disc space-y-0.5 ps-5">
          {['publicPlace', 'bringSomeone', 'noMoney', 'noSecrets'].map((k) => (
            <li key={k}>{t(`match.room.tips.${k}`)}</li>
          ))}
        </ul>
      </div>

      <Card className="min-h-48 space-y-2 p-3" aria-live="polite">
        {messages.length === 0 && (
          <p className="text-center text-sm text-muted">{t('match.room.noMessages')}</p>
        )}
        {messages.map((m) => (
          <div key={m.id} className={`flex ${m.mine ? 'justify-end' : 'justify-start'}`}>
            <div
              className={`group max-w-[80%] rounded-2xl px-3 py-2 text-sm ${m.mine ? 'bg-brand-700 text-white' : 'bg-subtle'}`}
            >
              <p className="whitespace-pre-wrap break-words">{m.content}</p>
              {!m.mine && (
                <button
                  type="button"
                  onClick={() => setReporting({ type: 'match_message', id: m.id })}
                  className="mt-1 inline-flex items-center gap-1 text-xs text-muted"
                >
                  <Flag className="size-3" aria-hidden /> {t('match.report.action')}
                </button>
              )}
            </div>
          </div>
        ))}
        <div ref={endRef} />
      </Card>

      {crisis && <CrisisSupportCard helplines={crisis.helplines} />}
      {warning && (
        <p
          role="status"
          className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/30 dark:text-amber-100"
        >
          {t('match.room.contactWarning')}
        </p>
      )}
      {send.isError && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {send.error?.message || t('common.error')}
        </p>
      )}

      {open ? (
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) send.mutate();
          }}
        >
          <label className="sr-only" htmlFor="room-input">
            {t('match.room.placeholder')}
          </label>
          <textarea
            id="room-input"
            rows={2}
            maxLength={1000}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={t('match.room.placeholder')}
            className="min-h-12 flex-1 rounded-xl border border-line bg-card p-2"
          />
          <Button type="submit" loading={send.isPending} disabled={!text.trim()} aria-label={t('chat.send')}>
            <Send className="size-4 rtl:rotate-180" aria-hidden />
          </Button>
        </form>
      ) : (
        <p className="text-center text-sm text-muted">{t(`match.room.closedNote.${r.status}`)}</p>
      )}

      <div className="flex flex-wrap gap-2">
        {open && (
          <>
            <Button
              size="sm"
              onClick={() => window.confirm(t('match.room.completeConfirm')) && finish.mutate('complete')}
            >
              <CheckCircle2 className="size-4" aria-hidden /> {t('match.room.complete')}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => window.confirm(t('match.room.closeConfirm')) && finish.mutate('close')}
            >
              <XCircle className="size-4" aria-hidden /> {t('match.room.close')}
            </Button>
          </>
        )}
        <Button
          size="sm"
          variant="secondary"
          onClick={() => setReporting({ type: 'user', id: r.otherUserId })}
        >
          <Flag className="size-4" aria-hidden /> {t('match.room.reportUser')}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => window.confirm(t('match.room.blockConfirm')) && block.mutate()}
          disabled={block.isSuccess}
        >
          <Ban className="size-4" aria-hidden />{' '}
          {block.isSuccess ? t('match.room.blocked') : t('match.room.block')}
        </Button>
      </div>

      {r.status === 'completed' && !r.feedbackGiven && <Feedback roomId={id} onDone={refreshRoom} />}
      {r.status === 'completed' && r.feedbackGiven && (
        <p className="text-sm text-muted">{t('match.room.feedbackThanks')}</p>
      )}

      {reporting && (
        <ReportDialog
          target={reporting}
          onClose={() => setReporting(null)}
          onDone={(res) => res?.roomFrozen && refreshRoom()}
        />
      )}
    </div>
  );
}
