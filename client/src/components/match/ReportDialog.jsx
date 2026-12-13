import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Modal } from '../ui/Modal.jsx';
import { Button } from '../ui/Button.jsx';
import { endpoints } from '../../api/endpoints.js';
import { MATCH_REPORT_REASONS } from '../../lib/matching.js';

/** Report a user, post or chat message. Reporting a message freezes the chat until review. */
export function ReportDialog({ target, onClose, onDone }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('scam');
  const [details, setDetails] = useState('');
  const send = useMutation({
    mutationFn: () =>
      endpoints.report({
        targetType: target.type,
        targetId: String(target.id),
        reason,
        details: details.trim() || undefined,
      }),
    onSuccess: (r) => {
      onDone?.(r);
      onClose();
    },
  });
  return (
    <Modal open onClose={onClose} title={t(`match.report.title.${target.type}`)}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          send.mutate();
        }}
      >
        <fieldset>
          <legend className="mb-1 text-sm font-medium">{t('match.report.reason')}</legend>
          {MATCH_REPORT_REASONS.map((r) => (
            <label key={r} className="flex min-h-10 items-center gap-2 text-sm">
              <input
                type="radio"
                name="reason"
                checked={reason === r}
                onChange={() => setReason(r)}
                className="accent-brand-700"
              />
              {t(`match.report.reasons.${r}`)}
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
        {target.type === 'match_message' && (
          <p className="text-xs text-muted">{t('match.report.freezeNote')}</p>
        )}
        {send.isError && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            {send.error?.message || t('common.error')}
          </p>
        )}
        <Button type="submit" className="w-full" loading={send.isPending}>
          {t('feed.reportSend')}
        </Button>
      </form>
    </Modal>
  );
}
