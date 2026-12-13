import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Check, Sparkles } from 'lucide-react';
import { Modal } from '../ui/Modal.jsx';
import { Button } from '../ui/Button.jsx';
import { Markdown } from '../../lib/markdown.jsx';
import { pickLabel } from '../../lib/languages.js';
import { endpoints } from '../../api/endpoints.js';
import { useTopUp } from '../../lib/topup.jsx';
import { DIM_STYLE } from './dimensions.js';

/** Node detail & coaching drawer: description, linked lessons, personalization, status actions. */
export function NodeDrawer({ node, dimensions, onClose }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const qc = useQueryClient();
  const { openTopUp } = useTopUp();
  const refresh = () => qc.invalidateQueries({ queryKey: ['plan'] });

  const status = useMutation({
    mutationFn: (s) => endpoints.planNodeStatus(node.id, s),
    onSuccess: refresh,
  });
  const personalize = useMutation({
    mutationFn: () => endpoints.planPersonalize(node.id),
    onSuccess: (r) => {
      qc.setQueryData(['plan'], (p) =>
        p
          ? {
              ...p,
              nodes: p.nodes.map((n) =>
                n.id === node.id ? { ...n, personalizedText: r.personalizedText } : n,
              ),
            }
          : p,
      );
      qc.invalidateQueries({ queryKey: ['me'] });
    },
    onError: (err) => {
      if (err.code === 'INSUFFICIENT_POINTS') openTopUp({ needed: err.details?.needed });
    },
  });

  if (!node) return null;
  const dim = dimensions.find((d) => d.key === node.dimension);
  const actions =
    {
      completed: [['active', 'reopen']],
      active: [
        ['completed', 'markDone'],
        ['skipped', 'skip'],
      ],
      upcoming: [
        ['active', 'start'],
        ['completed', 'markDone'],
      ],
      skipped: [['active', 'start']],
      horizon: [['active', 'start']],
    }[node.status] ?? [];

  return (
    <Modal open onClose={onClose} title={pickLabel(node.title, lang)}>
      <div className="space-y-4">
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <span className={`rounded-full px-2 py-0.5 font-medium ${DIM_STYLE[node.dimension]?.chip}`}>
            {pickLabel(dim?.labels, lang)}
          </span>
          <span className="text-muted">{t(`plan.status.${node.status}`)}</span>
        </p>
        <p>{pickLabel(node.description, lang)}</p>

        {node.topics.length > 0 && (
          <div>
            <h3 className="mb-1 text-sm font-semibold">{t('plan.linkedLessons')}</h3>
            <ul className="flex flex-wrap gap-1.5">
              {node.topics.map((tp) => (
                <li
                  key={tp.topicKey}
                  className="inline-flex items-center gap-1 rounded-full bg-subtle px-2 py-0.5 text-sm"
                >
                  {tp.done && (
                    <Check className="size-3.5 text-emerald-600" aria-label={t('plan.lessonDone')} />
                  )}
                  {pickLabel(tp.labels, lang)}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="rounded-xl bg-brand-50 p-3 dark:bg-brand-800/20">
          {node.personalizedText ? (
            <>
              <h3 className="mb-1 flex items-center gap-1.5 text-sm font-semibold">
                <Sparkles className="size-4" aria-hidden /> {t('plan.forYou')}
              </h3>
              <Markdown text={node.personalizedText} />
            </>
          ) : (
            <div className="space-y-2">
              <p className="text-sm text-muted">{t('plan.personalizeHint')}</p>
              <Button
                size="sm"
                variant="soft"
                onClick={() => personalize.mutate()}
                loading={personalize.isPending}
              >
                <Sparkles className="size-4" aria-hidden /> {t('plan.personalize')}
              </Button>
              {personalize.isError && personalize.error?.code !== 'INSUFFICIENT_POINTS' && (
                <p role="alert" className="text-sm text-red-700 dark:text-red-300">
                  {t('plan.personalizeError')}
                </p>
              )}
            </div>
          )}
        </div>

        {status.data?.pointsAwarded > 0 && (
          <p role="status" className="text-sm font-medium text-emerald-700 dark:text-emerald-300">
            {t('feed.pointsEarned', { count: status.data.pointsAwarded })}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          {actions.map(([s, label], i) => (
            <Button
              key={s}
              variant={i === 0 ? 'primary' : 'secondary'}
              onClick={() => status.mutate(s)}
              loading={status.isPending && status.variables === s}
            >
              {t(`plan.actions.${label}`)}
            </Button>
          ))}
        </div>
      </div>
    </Modal>
  );
}
