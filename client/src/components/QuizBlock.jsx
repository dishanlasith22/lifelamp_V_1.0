import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, HelpCircle, XCircle } from 'lucide-react';
import { Button } from './ui/Button.jsx';

/**
 * 1–3 multiple-choice questions. Answers are checked locally (it's practice, not an exam);
 * the score is reported once via onComplete(score).
 */
export function QuizBlock({ quiz = [], initialScore = null, onComplete, saving = false }) {
  const { t } = useTranslation();
  const [answers, setAnswers] = useState(() => quiz.map(() => null));
  const [checked, setChecked] = useState(initialScore != null);
  if (!quiz.length) return null;
  const score = answers.reduce((n, a, i) => n + (a === quiz[i].answer_index ? 1 : 0), 0);
  const fresh = answers.every((a) => a === null);
  const shownScore = fresh && initialScore != null ? initialScore : score;

  return (
    <section className="mt-4 rounded-xl border border-line p-3" aria-label={t('feed.quizTitle')}>
      <h4 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
        <HelpCircle className="size-4 text-brand-700" aria-hidden /> {t('feed.quizTitle')}
      </h4>
      <ol className="space-y-3">
        {quiz.map((item, qi) => (
          <li key={qi}>
            <fieldset>
              <legend className="mb-1.5 text-sm font-medium">{item.q}</legend>
              <div className="space-y-1.5">
                {item.options.map((opt, oi) => {
                  const chosen = answers[qi] === oi;
                  const isRight = oi === item.answer_index;
                  const state = checked && (chosen || isRight) ? (isRight ? 'right' : 'wrong') : null;
                  return (
                    <label
                      key={oi}
                      className={`flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm ${
                        state === 'right'
                          ? 'border-emerald-400 bg-emerald-50 dark:bg-emerald-950/30'
                          : state === 'wrong'
                            ? 'border-rose-300 bg-rose-50 dark:bg-rose-950/30'
                            : chosen
                              ? 'border-brand-600 bg-brand-50 dark:bg-brand-800/20'
                              : 'border-line hover:bg-subtle'
                      }`}
                    >
                      <input
                        type="radio"
                        name={`q-${qi}-${item.q.slice(0, 12)}`}
                        checked={chosen}
                        disabled={checked}
                        onChange={() => setAnswers((a) => a.map((v, i) => (i === qi ? oi : v)))}
                        className="accent-brand-700"
                      />
                      <span className="flex-1">{opt}</span>
                      {state === 'right' && (
                        <CheckCircle2 className="size-4 text-emerald-600" aria-label={t('feed.correct')} />
                      )}
                      {state === 'wrong' && (
                        <XCircle className="size-4 text-rose-600" aria-label={t('feed.wrong')} />
                      )}
                    </label>
                  );
                })}
              </div>
              {checked && item.explain && <p className="mt-1 text-xs text-muted">{item.explain}</p>}
            </fieldset>
          </li>
        ))}
      </ol>
      {!checked ? (
        <Button
          size="sm"
          className="mt-3"
          disabled={answers.some((a) => a === null)}
          onClick={() => {
            setChecked(true);
            onComplete?.(score);
          }}
          loading={saving}
        >
          {t('feed.check')}
        </Button>
      ) : (
        <p className="mt-3 text-sm font-semibold" role="status">
          {t('feed.score', { score: shownScore, total: quiz.length })}
        </p>
      )}
    </section>
  );
}
