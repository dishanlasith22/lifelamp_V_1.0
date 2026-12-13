import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, NotebookPen } from 'lucide-react';
import { Card } from '../ui/Card.jsx';
import { Button } from '../ui/Button.jsx';
import { CardSkeleton } from '../ui/Skeleton.jsx';
import { ErrorState } from '../ui/States.jsx';
import { CrisisSupportCard } from '../CrisisSupportCard.jsx';
import { endpoints } from '../../api/endpoints.js';

/** Once a week: three short questions, one per rotating dimension. No AI call. */
export function WeeklyReflection() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const current = useQuery({ queryKey: ['reflection'], queryFn: endpoints.reflectionCurrent });
  const [answers, setAnswers] = useState({});
  const submit = useMutation({
    mutationFn: () =>
      endpoints.submitReflection(
        current.data.dimensions.map((d) => ({ dimension: d, answer: answers[d] ?? '' })),
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['plan'] });
      qc.invalidateQueries({ queryKey: ['reflection'] });
    },
  });

  if (current.isPending) return <CardSkeleton />;
  if (current.isError) return <ErrorState error={current.error} onRetry={() => current.refetch()} />;
  const crisis = submit.data?.crisis;

  return (
    <Card className="space-y-3 p-4">
      <h2 className="flex items-center gap-2 font-semibold">
        <NotebookPen className="size-5" aria-hidden /> {t('reflection.title')}
      </h2>
      {crisis && <CrisisSupportCard helplines={crisis.helplines} />}
      {current.data.submitted || submit.isSuccess ? (
        <p role="status" className="flex items-center gap-2 text-sm text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="size-4" aria-hidden />
          {submit.isSuccess
            ? t('reflection.thanks', { count: submit.data.pointsAwarded })
            : t('reflection.doneThisWeek')}
        </p>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            submit.mutate();
          }}
        >
          <p className="text-sm text-muted">{t('reflection.intro')}</p>
          {current.data.dimensions.map((d) => (
            <label key={d} className="block">
              <span className="text-sm font-medium">{t(`reflection.q.${d}`)}</span>
              <textarea
                rows={2}
                maxLength={500}
                value={answers[d] ?? ''}
                onChange={(e) => setAnswers((a) => ({ ...a, [d]: e.target.value }))}
                className="mt-1 w-full rounded-xl border border-line bg-card p-2 text-sm"
              />
            </label>
          ))}
          <p className="text-xs text-muted">{t('reflection.privacy')}</p>
          {submit.isError && (
            <p role="alert" className="text-sm text-red-700 dark:text-red-300">
              {submit.error?.code === 'REFLECTION_EMPTY' ? t('reflection.empty') : t('common.error')}
            </p>
          )}
          <Button
            type="submit"
            loading={submit.isPending}
            disabled={!Object.values(answers).some((a) => a.trim())}
          >
            {t('reflection.submit')}
          </Button>
        </form>
      )}
    </Card>
  );
}
