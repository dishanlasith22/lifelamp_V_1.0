import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Compass, ShieldCheck } from 'lucide-react';
import { Button } from '../ui/Button.jsx';
import { CrisisSupportCard } from '../CrisisSupportCard.jsx';
import { endpoints } from '../../api/endpoints.js';
import { useTopUp } from '../../lib/topup.jsx';

/** "Where can I find this?" — generic place types in the user's country (costs like 1 chat message). */
export function WhereToFind({ title, itemCategory }) {
  const { t } = useTranslation();
  const { openTopUp } = useTopUp();
  const ask = useMutation({
    mutationFn: () => endpoints.whereToFind({ title, itemCategory }),
    onError: (err) => err.code === 'INSUFFICIENT_POINTS' && openTopUp({ needed: err.details?.needed }),
  });
  const r = ask.data;
  return (
    <div className="space-y-2 rounded-xl border border-line p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted">{t('match.where.hint')}</p>
        <Button
          size="sm"
          variant="soft"
          onClick={() => ask.mutate()}
          loading={ask.isPending}
          disabled={!title || title.trim().length < 2}
        >
          <Compass className="size-4" aria-hidden /> {t('match.where.button')}
        </Button>
      </div>
      {ask.isError && ask.error?.code !== 'INSUFFICIENT_POINTS' && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {t('match.where.error')}
        </p>
      )}
      {r?.crisis && <CrisisSupportCard helplines={r.crisis.helplines} />}
      {r?.placeTypes && (
        <div className="space-y-2 text-sm">
          <p>{r.intro}</p>
          <ul className="list-disc space-y-1 ps-5">
            {r.placeTypes.map((p, i) => (
              <li key={i}>
                <strong>{p.place}</strong> — {p.tip}
              </li>
            ))}
          </ul>
          <p className="flex items-center gap-1.5 text-muted">
            <ShieldCheck className="size-4" aria-hidden /> {r.safetyNote}
          </p>
        </div>
      )}
    </div>
  );
}
