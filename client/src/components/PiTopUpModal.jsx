import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, Coins } from 'lucide-react';
import { Modal } from './ui/Modal.jsx';
import { Button } from './ui/Button.jsx';
import { ErrorState } from './ui/States.jsx';
import { endpoints } from '../api/endpoints.js';
import { useAuth } from '../lib/auth.jsx';
import { canUsePi, piTopUp } from '../pi/piSdk.js';

const ERROR_KEYS = {
  CANCELLED: 'cancelled',
  PAYMENTS_BLOCKED: 'blocked',
  PAYMENTS_OFF: 'off',
  RATE_UNAVAILABLE: 'rate',
};

/** Wallet top-up with Pi (Sections 9.3, 10.1). States: choose → paying → success | error. */
export function PiTopUpModal({ open, onClose, needed = null }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const { session } = useAuth();
  const [selected, setSelected] = useState(null);
  const [phase, setPhase] = useState('choose');
  const [result, setResult] = useState(null);
  const [errorCode, setErrorCode] = useState(null);
  const packages = useQuery({
    queryKey: ['packages'],
    queryFn: endpoints.packages,
    enabled: open,
    staleTime: 60_000, // the Pi price moves
  });

  const list = packages.data?.packages ?? [];
  const pkg = list.find((p) => p.id === selected) ?? list[0];
  const fmt = (n, digits = 3) => Number(n).toLocaleString(i18n.language, { maximumFractionDigits: digits });
  const piReady = canUsePi();
  const devTopup = !piReady ? endpoints.devTopup : undefined;
  const blocked = session?.user?.status && session.user.status !== 'active';

  const close = () => {
    if (phase === 'paying') return; // the Pi wallet is open; wait for its callback
    setPhase('choose');
    setResult(null);
    setErrorCode(null);
    onClose();
  };

  const refresh = () =>
    Promise.all(
      ['me', 'wallet', 'walletLedger', 'payments', 'catalog', 'myCategories'].map((k) =>
        qc.invalidateQueries({ queryKey: [k] }),
      ),
    );

  const pay = async () => {
    if (!pkg) return;
    setPhase('paying');
    setErrorCode(null);
    try {
      const r = devTopup
        ? await devTopup(pkg.id)
        : await piTopUp({
            piAmount: pkg.piAmount,
            packageId: pkg.id,
            appUserId: session.user.id,
            memo: t('wallet.memo', { points: fmt(pkg.points) }),
          });
      setResult(r);
      setPhase('success');
      refresh();
    } catch (err) {
      setErrorCode(ERROR_KEYS[err?.code] ?? 'failed');
      setPhase('choose');
    }
  };

  return (
    <Modal open={open} onClose={close} title={t('wallet.topUpTitle')}>
      {phase === 'success' ? (
        <div className="space-y-3 text-center" role="status">
          <CheckCircle2 className="mx-auto size-10 text-emerald-600" aria-hidden />
          <p className="text-lg font-semibold">
            {t('wallet.successTitle', { points: fmt(result?.points ?? 0) })}
          </p>
          <p className="text-muted">{t('wallet.newBalance', { balance: fmt(result?.balance ?? 0) })}</p>
          <Button onClick={close} className="w-full">
            {t('common.close')}
          </Button>
        </div>
      ) : (
        <div className="space-y-4">
          {needed ? (
            <p className="text-sm text-amber-900 dark:text-amber-200">
              {t('wallet.neededNote', { count: fmt(needed) })}
            </p>
          ) : null}
          {packages.isError && packages.error?.code === 'RATE_UNAVAILABLE' && (
            <p role="alert" className="text-sm text-red-700 dark:text-red-300">
              {t('wallet.error.rate')}
            </p>
          )}
          {packages.isError && packages.error?.code !== 'RATE_UNAVAILABLE' && (
            <ErrorState error={packages.error} onRetry={() => packages.refetch()} />
          )}
          {packages.isPending && <p className="text-muted">{t('common.loading')}</p>}
          {list.length > 0 && (
            <fieldset className="space-y-2">
              <legend className="mb-1 text-sm font-semibold">{t('wallet.choosePackage')}</legend>
              {list.map((p) => (
                <label
                  key={p.id}
                  className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl border p-3 ${
                    pkg?.id === p.id ? 'border-brand-600 bg-brand-50 dark:bg-brand-800/20' : 'border-line'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <input
                      type="radio"
                      name="package"
                      value={p.id}
                      checked={pkg?.id === p.id}
                      onChange={() => setSelected(p.id)}
                      disabled={phase === 'paying'}
                    />
                    <span>
                      <span className="block font-semibold">
                        {t('wallet.piAmount', { amount: fmt(p.piAmount) })}
                      </span>
                      {p.usd > 0 && (
                        <span className="block text-xs text-muted">
                          {t('wallet.usd', { usd: fmt(p.usd, 2) })}
                        </span>
                      )}
                      {p.bonusPoints > 0 && (
                        <span className="text-xs text-emerald-700 dark:text-emerald-300">
                          {t('wallet.bonus', { count: fmt(p.bonusPoints) })}
                        </span>
                      )}
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1 font-semibold">
                    <Coins className="size-4 text-amber-600" aria-hidden />{' '}
                    {t('wallet.pointsValue', { count: fmt(p.points) })}
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          {packages.data?.piUsd > 0 && (
            <p className="text-xs text-muted">
              {t('wallet.rateNote', {
                rate: fmt(packages.data.piUsd, 4),
                usd: fmt(packages.data.usdPerMillion, 2),
                million: fmt(1_000_000),
              })}
            </p>
          )}

          <p className="rounded-xl bg-subtle p-3 text-xs text-muted">{t('wallet.policy')}</p>

          {errorCode && (
            <p role="alert" className="text-sm text-red-700 dark:text-red-300">
              {t(`wallet.error.${errorCode}`)}
            </p>
          )}
          {blocked ? (
            <p role="alert" className="text-sm text-red-700 dark:text-red-300">
              {t('wallet.error.blocked')}
            </p>
          ) : packages.data?.enabled === false ? (
            <p role="alert" className="text-sm text-muted">
              {t('wallet.error.off')}
            </p>
          ) : piReady || devTopup ? (
            <Button className="w-full" onClick={pay} loading={phase === 'paying'} disabled={!pkg}>
              {phase === 'paying'
                ? t('wallet.paying')
                : devTopup
                  ? t('wallet.devTopUp')
                  : t('wallet.payWithPi', { amount: pkg ? fmt(pkg.piAmount) : '' })}
            </Button>
          ) : (
            <p role="alert" className="text-sm text-muted">
              {t('wallet.openInPi')}
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}
