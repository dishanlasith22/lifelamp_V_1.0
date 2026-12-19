// My Stars trait QR (owner side): make a sealed QR of the natural traits for one LifeLamp user (e.g. an employer),
// see the QRs made before, cancel one. The birth date typed here goes only into the QR: LifeLamp never stores it,
// so a QR is shown once and cannot be opened again from the history (make a new one instead).
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { QRCodeCanvas } from 'qrcode.react';
import { Download, QrCode, ScanLine, X } from 'lucide-react';
import { endpoints } from '../../api/endpoints.js';
import { Button } from '../ui/Button.jsx';
import { Card } from '../ui/Card.jsx';

const STATUS_STYLE = {
  active: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100',
  expired: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200',
  outdated: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100',
  revoked: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200',
};

export function QrError({ error }) {
  const { t } = useTranslation();
  if (!error) return null;
  const key = `stars.qr.errors.${error.code}`;
  return (
    <p role="alert" className="text-sm text-red-700 dark:text-red-300">
      {t(key, { defaultValue: error.status === 0 ? t('common.networkError') : t('common.error') })}
    </p>
  );
}

function MadeQr({ qr, onClose }) {
  const { t, i18n } = useTranslation();
  const wrap = useRef(null);
  const save = () => {
    const canvas = wrap.current?.querySelector('canvas');
    if (!canvas) return;
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = `lifelamp-traits-${qr.recipient}.png`;
    a.click();
  };
  return (
    <div className="space-y-3 rounded-2xl bg-chip p-4 text-center">
      <p className="font-semibold">{t('stars.qr.madeFor', { name: qr.recipient })}</p>
      <div ref={wrap} className="inline-block rounded-xl bg-white p-3">
        <QRCodeCanvas value={qr.code} size={240} level="M" marginSize={2} title={t('stars.qr.imageAlt')} />
      </div>
      <p className="text-sm text-muted">
        {t('stars.qr.validUntil', {
          date: new Date(qr.expiresAt).toLocaleDateString(i18n.language),
        })}
      </p>
      <p className="text-sm">{t('stars.qr.shownOnce')}</p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button variant="secondary" onClick={save}>
          <Download className="size-4" aria-hidden /> {t('stars.qr.save')}
        </Button>
        <Button variant="ghost" onClick={onClose}>
          {t('common.close')}
        </Button>
      </div>
    </div>
  );
}

function History() {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['traitQrs'], queryFn: endpoints.traitQrs });
  const revoke = useMutation({
    mutationFn: endpoints.revokeTraitQr,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['traitQrs'] }),
  });
  const rows = q.data?.history ?? [];
  const date = (d) => (d ? new Date(d).toLocaleDateString(i18n.language) : '');
  return (
    <div className="space-y-2">
      <h3 className="font-semibold">{t('stars.qr.historyTitle')}</h3>
      {q.isPending && <p className="text-sm text-muted">{t('common.loading')}</p>}
      {q.error && <QrError error={q.error} />}
      {!q.isPending && !rows.length && <p className="text-sm text-muted">{t('stars.qr.historyNone')}</p>}
      <ul className="divide-y divide-line">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
            <span className="font-medium">@{r.recipient ?? '—'}</span>
            <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_STYLE[r.status]}`}>
              {t(`stars.qr.status.${r.status}`)}
            </span>
            <span className="text-muted">
              {t('stars.qr.madeOn', { date: date(r.createdAt) })} ·{' '}
              {t('stars.qr.until', { date: date(r.expiresAt) })} ·{' '}
              {t('stars.qr.reads', { count: r.readCount })}
            </span>
            {r.status === 'active' && (
              <Button
                variant="ghost"
                size="sm"
                className="ms-auto"
                loading={revoke.isPending && revoke.variables === r.id}
                onClick={() => revoke.mutate(r.id)}
              >
                <X className="size-4" aria-hidden /> {t('stars.qr.cancel')}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <QrError error={revoke.error} />
    </div>
  );
}

export function StarsQr() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [recipient, setRecipient] = useState('');
  const [birth, setBirth] = useState('');
  const [consent, setConsent] = useState(false);
  const [made, setMade] = useState(null);
  const make = useMutation({
    mutationFn: () => {
      const [year, month, day] = birth.split('-').map(Number);
      return endpoints.createTraitQr({
        recipient: recipient.trim(),
        birthDate: { year, month, day },
        consent,
      });
    },
    onSuccess: (r) => {
      setMade(r.qr);
      setBirth(''); // the birth date is not kept, here either
      setConsent(false);
      qc.invalidateQueries({ queryKey: ['traitQrs'] });
    },
  });
  const name = recipient.trim().replace(/^@/, '');
  const ready = name && /^\d{4}-\d{2}-\d{2}$/.test(birth) && consent;

  return (
    <Card className="space-y-4 p-4">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <QrCode className="size-5 text-accent" aria-hidden /> {t('stars.qr.title')}
        </h2>
        <p className="text-sm text-muted">{t('stars.qr.intro')}</p>
      </div>

      {made ? (
        <MadeQr qr={made} onClose={() => setMade(null)} />
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) make.mutate();
          }}
        >
          <label className="block text-sm">
            <span className="mb-1 block font-medium">{t('stars.qr.recipient')}</span>
            <input
              className="h-10 w-full rounded-[10px] border border-line bg-card px-3"
              value={recipient}
              onChange={(e) => setRecipient(e.target.value)}
              placeholder="@username"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={61}
            />
            <span className="mt-1 block text-xs text-muted">{t('stars.qr.recipientHelp')}</span>
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium">{t('stars.qr.birthDate')}</span>
            <input
              type="date"
              className="h-10 w-full rounded-[10px] border border-line bg-card px-3"
              value={birth}
              onChange={(e) => setBirth(e.target.value)}
              max={new Date().toISOString().slice(0, 10)}
              autoComplete="off"
            />
            <span className="mt-1 block text-xs text-muted">{t('stars.qr.birthHelp')}</span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1 size-4"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
            />
            <span>{t('stars.qr.consent', { name: name || '…' })}</span>
          </label>
          <QrError error={make.error} />
          <Button type="submit" disabled={!ready} loading={make.isPending}>
            <QrCode className="size-4" aria-hidden /> {t('stars.qr.make')}
          </Button>
        </form>
      )}

      <History />

      <Link
        to="/qr"
        className="inline-flex items-center gap-2 text-sm font-semibold text-brand-700 dark:text-brand-200"
      >
        <ScanLine className="size-4" aria-hidden /> {t('stars.qr.readLink')}
      </Link>
    </Card>
  );
}
