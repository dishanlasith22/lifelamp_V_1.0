import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, Infinity as InfinityIcon } from 'lucide-react';
import { Modal } from './ui/Modal.jsx';
import { Button } from './ui/Button.jsx';
import { endpoints } from '../api/endpoints.js';
import { useAuth } from '../lib/auth.jsx';
import { canUsePi, piTopUp } from '../pi/piSdk.js';

export const LIFETIME_PACKAGE = 'feed_lifetime';

/** The admin's popup text in the user's language (English fallback), with {{pi}} and {{free}} filled in. */
export function unlockText(offer, lang, fallback) {
  const m = offer?.message ?? {};
  const raw = m[lang] ?? m[String(lang).split('-')[0]] ?? m.en ?? fallback;
  return String(raw ?? '')
    .replaceAll('{{pi}}', String(offer?.pi ?? ''))
    .replaceAll('{{free}}', String(offer?.freePerDay ?? ''));
}

/**
 * Lifetime unlock (0030): one Pi payment (U2A, checked by the server with Pi) unlocks unlimited articles and
 * every category for life. States: offer → paying → done.
 */
export function FeedUnlockModal({ open, onClose, offer }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const { session } = useAuth();
  const [phase, setPhase] = useState('offer');
  const [error, setError] = useState(null);
  const [detail, setDetail] = useState(null);
  const piReady = canUsePi();
  const dev = !piReady ? endpoints.devTopup : undefined;

  const close = () => {
    if (phase === 'paying') return; // the Pi wallet is open; wait for its callback
    setPhase('offer');
    setError(null);
    onClose();
  };

  const pay = async () => {
    if (!piReady && !dev) {
      setError('openInPi');
      return;
    }
    setPhase('paying');
    setError(null);
    setDetail(null);
    try {
      const r = dev
        ? await dev(LIFETIME_PACKAGE)
        : await piTopUp({
            piAmount: offer.pi,
            packageId: LIFETIME_PACKAGE,
            appUserId: session.user.id,
            memo: t('feed.unlock.memo'),
          });
      if (!r?.unlocked) throw new Error('NOT_UNLOCKED');
      setPhase('done');
      for (const k of ['me', 'feedToday', 'myCategories', 'catalog', 'payments'])
        qc.invalidateQueries({ queryKey: [k] });
    } catch (err) {
      // The Pi SDK's / server's own words, shown small under the error so a failed payment can be traced.
      setDetail(
        err?.code === 'CANCELLED' ? null : String(err?.message ?? err?.code ?? '').slice(0, 200) || null,
      );
      setError(
        err?.code === 'CANCELLED'
          ? 'cancelled'
          : err?.code === 'ALREADY_UNLOCKED'
            ? 'already'
            : err?.code === 'PAYMENTS_BLOCKED'
              ? 'blocked'
              : err?.code === 'PAYMENTS_OFF'
                ? 'off'
                : 'failed',
      );
      setPhase('offer');
    }
  };

  return (
    <Modal open={open} onClose={close} title={t('feed.unlock.title')}>
      {phase === 'done' ? (
        <div className="space-y-3 text-center" role="status">
          <CheckCircle2 className="mx-auto size-10 text-emerald-600" aria-hidden />
          <p className="text-lg font-semibold">{t('feed.unlock.success')}</p>
          <Button onClick={close} className="w-full">
            {t('common.close')}
          </Button>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex gap-3">
            <InfinityIcon className="mt-0.5 size-6 shrink-0 text-amber-500" aria-hidden />
            <p className="whitespace-pre-line">
              {unlockText(
                offer,
                i18n.language,
                t('feed.unlock.defaultMessage', { pi: offer?.pi, free: offer?.freePerDay }),
              )}
            </p>
          </div>
          <p className="rounded-xl bg-subtle p-3 text-xs text-muted">{t('feed.unlock.note')}</p>
          {offer?.enabled === false && !error && (
            <p role="alert" className="text-sm text-muted">
              {t('feed.unlock.errors.off')}
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-red-700 dark:text-red-300">
              {t(`feed.unlock.errors.${error}`)}
              {detail && <span className="mt-1 block text-xs opacity-80">{detail}</span>}
            </p>
          )}
          <div className="flex gap-2">
            <Button variant="secondary" onClick={close} className="flex-1" disabled={phase === 'paying'}>
              {t('feed.unlock.later')}
            </Button>
            <Button
              onClick={pay}
              loading={phase === 'paying'}
              disabled={offer?.enabled === false}
              className="flex-1"
            >
              {t('feed.unlock.pay', { pi: offer?.pi })}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
