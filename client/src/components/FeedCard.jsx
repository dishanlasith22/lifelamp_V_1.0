import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Check, Flag, Footprints, Languages, Repeat2, ThumbsUp } from 'lucide-react';
import { endpoints } from '../api/endpoints.js';
import { ArticleCard } from './ArticleCard.jsx';
import { QuizBlock } from './QuizBlock.jsx';
import { Button } from './ui/Button.jsx';
import { Modal } from './ui/Modal.jsx';

function ReportDialog({ articleId, open, onClose, onDone }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('wrong_information');
  const [details, setDetails] = useState('');
  const send = useMutation({
    mutationFn: () =>
      endpoints.report({
        targetType: 'article',
        targetId: articleId,
        reason,
        details: details.trim() || undefined,
      }),
    onSuccess: () => {
      onDone();
      onClose();
    },
  });
  return (
    <Modal open={open} onClose={onClose} title={t('feed.reportTitle')}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send.mutate();
        }}
        className="space-y-3"
      >
        <fieldset>
          <legend className="mb-1 text-sm font-medium">{t('feed.reportReason')}</legend>
          {['wrong_information', 'other'].map((r) => (
            <label key={r} className="flex min-h-10 items-center gap-2 text-sm">
              <input
                type="radio"
                name="reason"
                checked={reason === r}
                onChange={() => setReason(r)}
                className="accent-brand-700"
              />
              {t(`feed.reasons.${r}`)}
            </label>
          ))}
        </fieldset>
        <label className="block">
          <span className="mb-1 block text-sm font-medium">{t('feed.reportDetails')}</span>
          <textarea
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            maxLength={500}
            rows={3}
            className="w-full rounded-xl border border-line bg-card p-2"
          />
        </label>
        {send.isError && (
          <p role="alert" className="text-sm text-red-700">
            {t('common.error')}
          </p>
        )}
        <Button type="submit" className="w-full" loading={send.isPending}>
          {t('feed.reportSend')}
        </Button>
      </form>
    </Modal>
  );
}

/** W / M: a small round on/off button at the right end of the action bar. */
function RepeatToggle({ letter, label, on, onClick, busy }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      aria-pressed={on}
      aria-label={label}
      title={label}
      className={`inline-flex size-9 shrink-0 items-center justify-center rounded-full text-sm font-bold transition-colors disabled:opacity-60 ${
        on ? 'bg-brand-700 text-white' : 'bg-subtle text-muted hover:text-ink'
      }`}
    >
      {letter}
    </button>
  );
}

/**
 * A personal feed card (Objective 1) in the social-post style. Action bar: Useful · Report, and at the
 * right end W / M (show this lesson again in a week / a month; tap again to switch off).
 */
export function FeedCard({ card }) {
  const { t } = useTranslation();
  const [progress, setProgress] = useState(card.progress ?? { quizScore: null, actionDone: false });
  const [feedback, setFeedback] = useState(card.feedback ?? null);
  const [repeat, setRepeat] = useState(card.repeat ?? null);
  const [points, setPoints] = useState(0);
  const [reportOpen, setReportOpen] = useState(false);
  const [notice, setNotice] = useState(null);

  const saveProgress = useMutation({
    mutationFn: (body) => endpoints.feedProgress(card.id, body),
    onSuccess: (r, body) => {
      setProgress((p) => ({
        quizScore: body.quizScore ?? p.quizScore,
        actionDone: p.actionDone || Boolean(body.actionDone),
      }));
      if (r.pointsAwarded) setPoints((n) => n + r.pointsAwarded);
    },
  });
  const sendFeedback = useMutation({
    mutationFn: (value) => endpoints.feedFeedback(card.id, value),
    onMutate: (value) => setFeedback(value),
    onSuccess: () => setNotice('feedback'),
    onError: () => setFeedback(card.feedback ?? null),
  });
  const sendRepeat = useMutation({
    mutationFn: (every) => endpoints.feedRepeat(card.id, every),
    onMutate: (every) => {
      const before = repeat;
      setRepeat(every);
      return { before };
    },
    onSuccess: (_r, every) => setNotice(every ? `repeat_${every}` : 'repeat_off'),
    onError: (_e, _v, ctx) => setRepeat(ctx?.before ?? null),
  });
  const toggleRepeat = (every) => sendRepeat.mutate(repeat === every ? null : every);

  const chips = (
    <>
      {card.repeatShown && (
        <span className="inline-flex items-center gap-1 font-medium text-brand-700 dark:text-brand-200">
          · <Repeat2 className="size-3.5" aria-hidden />
          {t(card.repeatShown === 'month' ? 'feed.againMonth' : 'feed.againWeek')}
        </span>
      )}
      {card.lesson_index > 1 && <span>· {t('feed.lesson', { n: card.lesson_index })}</span>}
      {card.machine_translated && (
        <span className="inline-flex items-center gap-1">
          · <Languages className="size-3.5" aria-hidden /> {t('feed.translated')}
        </span>
      )}
    </>
  );

  const actionSlot = card.action_step ? (
    <div className="mt-4 rounded-xl bg-amber-50 p-3 text-amber-950 dark:bg-amber-950/30 dark:text-amber-100">
      <div className="flex gap-3">
        <Footprints className="mt-0.5 size-5 shrink-0" aria-hidden />
        <div className="flex-1">
          <p className="text-sm font-semibold">{t('common.todayAction')}</p>
          <p className="text-sm">{card.action_step}</p>
        </div>
      </div>
      <div className="mt-2 flex justify-end">
        {progress.actionDone ? (
          <span className="inline-flex items-center gap-1 text-sm font-semibold">
            <Check className="size-4" aria-hidden /> {t('feed.actionCompleted')}
          </span>
        ) : (
          <Button
            size="sm"
            variant="soft"
            onClick={() => saveProgress.mutate({ actionDone: true })}
            loading={saveProgress.isPending && saveProgress.variables?.actionDone}
          >
            {t('feed.actionDone')}
          </Button>
        )}
      </div>
    </div>
  ) : null;

  const footer = (
    <div className="mx-4 flex items-center gap-1 border-t border-line py-1">
      <Button
        size="sm"
        variant="ghost"
        className="h-auto min-h-9 min-w-0 flex-1 px-1 py-1"
        aria-pressed={feedback === 'helpful'}
        onClick={() => sendFeedback.mutate(feedback === 'helpful' ? null : 'helpful')}
      >
        <ThumbsUp
          className={`size-5 shrink-0 ${feedback === 'helpful' ? 'fill-current text-brand-700' : ''}`}
          aria-hidden
        />
        <span className={`leading-tight ${feedback === 'helpful' ? 'text-brand-700 dark:text-brand-200' : ''}`}>
          {t('feed.useful')}
        </span>
      </Button>
      <Button
        size="sm"
        variant="ghost"
        className="h-auto min-h-9 min-w-0 flex-1 px-1 py-1"
        onClick={() => setReportOpen(true)}
      >
        <Flag className="size-5 shrink-0" aria-hidden />
        <span className="leading-tight">{t('feed.reportShort')}</span>
      </Button>
      <div className="ms-auto flex shrink-0 items-center gap-1.5 ps-2">
        <RepeatToggle
          letter="W"
          label={t('feed.repeatWeek')}
          on={repeat === 'week'}
          busy={sendRepeat.isPending}
          onClick={() => toggleRepeat('week')}
        />
        <RepeatToggle
          letter="M"
          label={t('feed.repeatMonth')}
          on={repeat === 'month'}
          busy={sendRepeat.isPending}
          onClick={() => toggleRepeat('month')}
        />
      </div>
      <ReportDialog
        articleId={card.id}
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        onDone={() => setNotice('report')}
      />
    </div>
  );

  const status =
    points > 0 || notice ? (
      <p role="status" className="mx-4 pb-2 text-xs text-muted">
        {points > 0 && t('feed.pointsEarned', { count: points })}
        {points > 0 && notice && ' · '}
        {notice === 'feedback' && t('feed.feedbackThanks')}
        {notice === 'report' && t('feed.reportThanks')}
        {notice === 'repeat_week' && t('feed.repeatWeekOn')}
        {notice === 'repeat_month' && t('feed.repeatMonthOn')}
        {notice === 'repeat_off' && t('feed.repeatOff')}
      </p>
    ) : null;

  return (
    <ArticleCard
      article={card}
      chips={chips}
      actionSlot={actionSlot}
      footer={
        <>
          {footer}
          {status}
        </>
      }
    >
      <QuizBlock
        quiz={card.quiz ?? []}
        initialScore={progress.quizScore}
        saving={saveProgress.isPending && saveProgress.variables?.quizScore != null}
        onComplete={(score) => saveProgress.mutate({ quizScore: score })}
      />
    </ArticleCard>
  );
}
