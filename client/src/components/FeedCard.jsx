import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Check, Flag, Footprints, Languages, ThumbsDown, ThumbsUp } from 'lucide-react';
import { endpoints } from '../api/endpoints.js';
import { pickLabel } from '../lib/languages.js';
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

/** A personal feed card: lesson + quiz + "today's small action" + feedback + report (Objective 1). */
export function FeedCard({ card }) {
  const { t, i18n } = useTranslation();
  const [progress, setProgress] = useState(card.progress ?? { quizScore: null, actionDone: false });
  const [feedback, setFeedback] = useState(card.feedback ?? null);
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

  const chips = (
    <>
      {card.topic_labels && (
        <span className="font-medium">{pickLabel(card.topic_labels, i18n.language)}</span>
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
    <div className="mx-4 flex flex-wrap items-center gap-1 border-t border-line py-1">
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
        <span className="leading-tight">{t('feed.helpful')}</span>
      </Button>
      <Button
        size="sm"
        variant="ghost"
        className="h-auto min-h-9 min-w-0 flex-1 px-1 py-1"
        aria-pressed={feedback === 'not_helpful'}
        onClick={() => sendFeedback.mutate(feedback === 'not_helpful' ? null : 'not_helpful')}
      >
        <ThumbsDown
          className={`size-5 shrink-0 ${feedback === 'not_helpful' ? 'fill-current' : ''}`}
          aria-hidden
        />
        <span className="leading-tight">{t('feed.notHelpful')}</span>
      </Button>
      {/* Icon only on narrow phones; the label stays for screen readers. */}
      <Button
        size="sm"
        variant="ghost"
        className="shrink-0 px-3 sm:flex-1"
        onClick={() => setReportOpen(true)}
      >
        <Flag className="size-5 shrink-0" aria-hidden />
        <span className="sr-only sm:not-sr-only sm:truncate">{t('feed.report')}</span>
      </Button>
      {(points > 0 || notice) && (
        <p role="status" className="w-full px-2 text-xs text-muted">
          {points > 0 && t('feed.pointsEarned', { count: points })}
          {points > 0 && notice && ' · '}
          {notice === 'feedback' && t('feed.feedbackThanks')}
          {notice === 'report' && t('feed.reportThanks')}
        </p>
      )}
      <ReportDialog
        articleId={card.id}
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        onDone={() => setNotice('report')}
      />
    </div>
  );

  return (
    <ArticleCard article={card} chips={chips} actionSlot={actionSlot} footer={footer}>
      <QuizBlock
        quiz={card.quiz ?? []}
        initialScore={progress.quizScore}
        saving={saveProgress.isPending && saveProgress.variables?.quizScore != null}
        onComplete={(score) => saveProgress.mutate({ quizScore: score })}
      />
    </ArticleCard>
  );
}
