import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { BellPlus, Check, Coins, MapPin, Plus, Send, Sparkles, Tag, Trash2, X } from 'lucide-react';
import { endpoints } from '../api/endpoints.js';
import { pickLabel } from '../lib/languages.js';
import { formatDateTime } from '../lib/dates.js';
import { useTopUp } from '../lib/topup.jsx';
import { Button } from './ui/Button.jsx';
import { LifeTraitText } from './stars/LifeTraitText.jsx';
import { ErrorState } from './ui/States.jsx';
import { Skeleton } from './ui/Skeleton.jsx';
import { CrisisSupportCard } from './CrisisSupportCard.jsx';
import { RoleChips, ROLE_ICONS } from './RoleChips.jsx';
import { VoiceInputButton } from './VoiceInputButton.jsx';

function Bubble({ m }) {
  const { t } = useTranslation();
  const mine = m.role === 'user';
  const RoleIcon = ROLE_ICONS[m.aiRole] ?? ROLE_ICONS.auto;
  return (
    <li className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
      <div
        className={`max-w-[85%] rounded-2xl px-4 py-2.5 leading-relaxed whitespace-pre-wrap ${
          mine ? 'rounded-ee-md bg-brand-700 text-white' : 'rounded-es-md border border-line bg-card'
        }`}
      >
        {!mine && m.aiRole && (
          <p className="mb-1 flex items-center gap-1 text-xs font-semibold text-brand-700 dark:text-brand-200">
            <RoleIcon className="size-3.5" aria-hidden /> {t(`roles.${m.aiRole}.name`)}
          </p>
        )}
        {m.content}
      </div>
    </li>
  );
}

/** Extra cards attached to the latest reply: crisis, learned keys, reminder, find-nearby, category. */
function ReplyExtras({ extras, onDismiss }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const [reminderSaved, setReminderSaved] = useState(false);
  const [categoryAdded, setCategoryAdded] = useState(false);
  const { openTopUp } = useTopUp();
  const saveReminder = useMutation({
    mutationFn: () => endpoints.createReminder({ ...extras.reminderSuggestion, source: 'chat' }),
    onSuccess: () => {
      setReminderSaved(true);
      qc.invalidateQueries({ queryKey: ['reminders'] });
    },
  });
  const addCategory = useMutation({
    mutationFn: () => endpoints.addCategory(extras.categorySuggestion.categoryId),
    onSuccess: () => {
      setCategoryAdded(true);
      qc.invalidateQueries({ queryKey: ['catalog'] });
      qc.invalidateQueries({ queryKey: ['myCategories'] });
      qc.invalidateQueries({ queryKey: ['me'] });
    },
    onError: (err) => {
      if (err.code === 'INSUFFICIENT_POINTS') openTopUp({ needed: err.details?.needed });
    },
  });
  const r = extras.reminderSuggestion;
  const need = extras.physicalNeed;
  const cat = extras.categorySuggestion;

  return (
    <div className="space-y-2">
      {extras.detectedKeysSaved?.length > 0 && (
        <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
          <Tag className="size-3.5" aria-hidden />
          {extras.detectedKeysSaved.map((k) => (
            <Link
              key={k.topicKey}
              to="/privacy"
              className="rounded-full bg-subtle px-2 py-0.5 hover:underline"
            >
              {t('chat.learned', { topic: pickLabel(k.labels, i18n.language) || k.topicKey })}
            </Link>
          ))}
        </p>
      )}
      {extras.lifeTraitsSaved?.length > 0 && (
        <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
          <Tag className="size-3.5" aria-hidden />
          {extras.lifeTraitsSaved.map((l) => (
            <Link key={l.trait} to="/privacy" className="rounded-full bg-subtle px-2 py-0.5 hover:underline">
              {t('chat.noted')} <LifeTraitText trait={l.trait} kind={l.kind} value={l.value} />
            </Link>
          ))}
        </p>
      )}
      {r && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-card p-3 text-sm">
          <BellPlus className="size-4 text-brand-700 dark:text-brand-200" aria-hidden />
          <span className="min-w-0 flex-1">
            <strong>{r.text}</strong> · {formatDateTime(r.dueAt, i18n.language)}
          </span>
          {reminderSaved ? (
            <span className="inline-flex items-center gap-1 font-semibold text-brand-700 dark:text-brand-200">
              <Check className="size-4" aria-hidden /> {t('chat.reminderSaved')}
            </span>
          ) : (
            <Button
              size="sm"
              variant="soft"
              onClick={() => saveReminder.mutate()}
              loading={saveReminder.isPending}
            >
              {t('chat.saveReminder')}
            </Button>
          )}
        </div>
      )}
      {need && (
        <Link
          to={`/find?kind=${need.kind}&category=${encodeURIComponent(need.item_category)}&title=${encodeURIComponent(need.title)}`}
          className="flex items-center gap-2 rounded-xl border border-line bg-card p-3 text-sm font-semibold hover:bg-subtle"
        >
          <MapPin className="size-4 text-brand-700 dark:text-brand-200" aria-hidden /> {t('chat.findNearMe')}{' '}
          · {need.title}
        </Link>
      )}
      {cat && !categoryAdded && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-brand-200 bg-brand-50 p-3 text-sm dark:border-brand-800 dark:bg-brand-800/20">
          <Sparkles className="size-4 text-brand-700 dark:text-brand-200" aria-hidden />
          <span className="min-w-0 flex-1">
            <strong>{t('chat.addCategory', { category: pickLabel(cat.labels, i18n.language) })}</strong>{' '}
            <span className="text-muted">{t('chat.addCategoryAllFree')}</span>
          </span>
          <Button size="sm" onClick={() => addCategory.mutate()} loading={addCategory.isPending}>
            <Plus className="size-4" aria-hidden /> {t('chat.add')}
          </Button>
          <button
            onClick={onDismiss}
            className="rounded-lg p-1 text-muted hover:bg-subtle"
            aria-label={t('chat.dismiss')}
          >
            <X className="size-4" />
          </button>
        </div>
      )}
    </div>
  );
}

export function ChatPanel() {
  const { t, i18n } = useTranslation();
  const { openTopUp } = useTopUp();
  const qc = useQueryClient();
  const history = useQuery({ queryKey: ['chatMessages'], queryFn: endpoints.chatMessages });
  const [roleMode, setRoleMode] = useState(null);
  const [text, setText] = useState('');
  const [inputMode, setInputMode] = useState('text');
  const [pending, setPending] = useState([]); // optimistic user messages + replies this visit
  const [extras, setExtras] = useState(null);
  const [notice, setNotice] = useState(null);
  const [freeLeft, setFreeLeft] = useState(null);
  const [charged, setCharged] = useState(null); // tokens of the last answer, once free messages are used up
  const endRef = useRef(null);
  const role = roleMode ?? history.data?.roleMode ?? 'auto';

  const send = useMutation({
    mutationFn: (body) => endpoints.sendChat(body),
    onMutate: (body) => {
      setNotice(null);
      setExtras(null);
      setPending((p) => [...p, { id: `u${Date.now()}`, role: 'user', content: body.text }]);
    },
    onSuccess: (r) => {
      setPending((p) => [
        ...p,
        { id: `a${Date.now()}`, role: 'assistant', aiRole: r.activeRole, content: r.reply },
      ]);
      setExtras(r);
      if (r.wallet?.freeLeft !== null && r.wallet?.freeLeft !== undefined) setFreeLeft(r.wallet.freeLeft);
      setCharged(r.wallet?.tokens > 0 ? r.wallet : null);
      qc.setQueryData(['me'], (me) =>
        me ? { ...me, wallet: { ...me.wallet, balance: r.wallet.balance } } : me,
      );
    },
    onError: (err, body) => {
      setPending((p) => p.slice(0, -1));
      setText(body.text);
      setNotice(err.code === 'INSUFFICIENT_POINTS' ? 'outOfFree' : 'error');
    },
  });

  const clear = useMutation({
    mutationFn: endpoints.clearChat,
    onSuccess: () => {
      setPending([]);
      setExtras(null);
      qc.setQueryData(['chatMessages'], { roleMode: role, messages: [] });
    },
  });

  const messages = [...(history.data?.messages ?? []), ...pending];
  useEffect(() => {
    endRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'end' });
  }, [messages.length, send.isPending]);

  const submit = (e) => {
    e?.preventDefault();
    const value = text.trim();
    if (!value || send.isPending) return;
    setText('');
    send.mutate({ text: value, inputMode, roleMode: role });
    setInputMode('text');
  };

  return (
    <div className="flex h-[calc(100dvh_-_8.75rem_-_env(safe-area-inset-bottom,0px))] sm:h-[calc(100dvh-9.5rem)] flex-col lg:h-[calc(100dvh-6.5rem)]">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h1 className="text-xl font-bold">{t('chat.title')}</h1>
        {messages.length > 0 && (
          <button
            onClick={() => window.confirm(t('chat.clearConfirm')) && clear.mutate()}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-sm text-muted hover:bg-subtle"
          >
            <Trash2 className="size-4" aria-hidden /> {t('chat.clear')}
          </button>
        )}
      </div>
      <RoleChips value={role} onChange={setRoleMode} />

      <div className="mt-3 min-h-0 flex-1 overflow-y-auto rounded-2xl bg-subtle/60 p-3" aria-live="polite">
        {history.isPending && (
          <div className="space-y-3">
            <Skeleton className="h-12 w-2/3" />
            <Skeleton className="ms-auto h-10 w-1/2" />
          </div>
        )}
        {history.isError && <ErrorState error={history.error} onRetry={() => history.refetch()} />}
        {history.isSuccess && messages.length === 0 && (
          <p className="mx-auto mt-8 max-w-sm text-center text-muted">{t('chat.empty')}</p>
        )}
        <ul className="space-y-3">
          {messages.map((m, i) => {
            const isLast = i === messages.length - 1 && m.role === 'assistant';
            return (
              <li key={m.id} className="space-y-2 list-none">
                {isLast && extras?.safety?.level === 'crisis' && (
                  <CrisisSupportCard helplines={extras.helplines ?? []} />
                )}
                <ul>
                  <Bubble m={m} />
                </ul>
                {isLast && extras && (
                  <ReplyExtras
                    extras={extras}
                    onDismiss={() => setExtras({ ...extras, categorySuggestion: null })}
                  />
                )}
              </li>
            );
          })}
          {send.isPending && (
            <li className="text-sm text-muted" role="status">
              {t('chat.thinking')}
            </li>
          )}
        </ul>
        <div ref={endRef} />
      </div>

      {notice === 'outOfFree' && (
        <div
          role="alert"
          className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/30 dark:text-amber-100"
        >
          <span>{t('chat.outOfFree')}</span>
          <button
            type="button"
            onClick={() => openTopUp()}
            className="inline-flex items-center gap-1 font-semibold underline"
          >
            <Coins className="size-4" aria-hidden /> {t('chat.topUp')}
          </button>
        </div>
      )}
      {(notice === 'error' || notice === 'voice') && (
        <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">
          {notice === 'voice' ? t('chat.voiceError') : t('chat.error')}
        </p>
      )}

      <form onSubmit={submit} className="mt-2 flex items-end gap-2">
        <VoiceInputButton
          disabled={send.isPending}
          onText={(v) => {
            setText((cur) => (cur ? `${cur} ${v}` : v));
            setInputMode('voice');
          }}
          onError={() => setNotice('voice')}
        />
        <label className="flex-1">
          <span className="sr-only">{t('chat.placeholder')}</span>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) submit(e);
            }}
            rows={1}
            maxLength={2000}
            placeholder={t('chat.placeholder')}
            className="max-h-32 min-h-11 w-full resize-none rounded-xl border border-line bg-card px-3 py-2.5"
          />
        </label>
        <Button
          type="submit"
          className="size-11 !px-0"
          disabled={!text.trim()}
          loading={send.isPending}
          aria-label={t('chat.send')}
        >
          {!send.isPending && <Send className="size-5 rtl:-scale-x-100" aria-hidden />}
        </Button>
      </form>
      <p className="mt-1 text-center text-[11px] text-muted">
        {charged
          ? `${t('chat.tokensUsed', {
              tokens: charged.tokens.toLocaleString(i18n.language),
              balance: charged.balance.toLocaleString(i18n.language),
            })} · `
          : freeLeft !== null && `${t('chat.freeLeft', { count: freeLeft })} · `}
        {t('chat.disclaimer')}
      </p>
    </div>
  );
}
