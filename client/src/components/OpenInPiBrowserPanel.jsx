import { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Copy, ExternalLink } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Modal } from './ui/Modal.jsx';
import { Button } from './ui/Button.jsx';

const APP_URL = import.meta.env.VITE_APP_URL || (typeof window !== 'undefined' ? window.location.origin : '');
// Pi Browser deep link: opens the app URL inside the Pi Browser.
// DECISION: pi:// scheme is the commonly used Pi Browser deep link; verify against current Pi docs
// before launch. The QR code and copy-link buttons always work as a fallback.
const PI_LINK = `pi://${APP_URL.replace(/^https?:\/\//, '')}`;

/** Shown when sign-in is attempted outside the Pi Browser (Section 2D, risk 3f). */
export function OpenInPiBrowserPanel({ open, onClose }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(APP_URL);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked */
    }
  };
  return (
    <Modal open={open} onClose={onClose} title={t('pi.openTitle')}>
      <div className="flex flex-col items-center gap-4 text-center">
        <p className="text-muted">{t('pi.openBody')}</p>
        <div className="rounded-2xl bg-white p-3">
          <QRCodeSVG value={APP_URL} size={168} aria-label={APP_URL} />
        </div>
        <p className="break-all text-sm font-medium">{APP_URL}</p>
        <div className="flex w-full flex-col gap-2 sm:flex-row">
          <a
            href={PI_LINK}
            className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-brand-700 px-4 font-semibold text-white hover:bg-brand-800"
          >
            <ExternalLink className="size-4" aria-hidden />
            {t('pi.openLink')}
          </a>
          <Button variant="secondary" className="flex-1" onClick={copy}>
            <Copy className="size-4" aria-hidden />
            {copied ? t('pi.copied') : t('pi.copyLink')}
          </Button>
        </div>
        <p className="text-xs text-muted">{t('pi.getPiBrowser')}</p>
      </div>
    </Modal>
  );
}
