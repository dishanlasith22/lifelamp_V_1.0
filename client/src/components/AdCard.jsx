import { useEffect, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Flag, Megaphone } from 'lucide-react';
import { endpoints } from '../api/endpoints.js';
import { Card } from './ui/Card.jsx';
import { Button } from './ui/Button.jsx';
import { Modal } from './ui/Modal.jsx';
import { pickLabel } from '../lib/languages.js';

const REASONS = ['prohibited_item', 'scam', 'sexual_content', 'violence', 'spam', 'other'];

function ReportAd({ adId, open, onClose, onDone }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('spam');
  const send = useMutation({
    mutationFn: () => endpoints.reportAd(adId, reason),
    onSuccess: () => {
      onDone();
      onClose();
    },
  });
  return (
    <Modal open={open} onClose={onClose} title={t('ads.card.reportTitle')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          send.mutate();
        }}
      >
        <fieldset>
          <legend className="mb-1 text-sm font-medium">{t('feed.reportReason')}</legend>
          {REASONS.map((r) => (
            <label key={r} className="flex min-h-10 items-center gap-2 text-sm">
              <input
                type="radio"
                name="ad-reason"
                checked={reason === r}
                onChange={() => setReason(r)}
                className="accent-brand-700"
              />
              {t(`ads.card.reasons.${r}`)}
            </label>
          ))}
        </fieldset>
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

/**
 * A user's ad between feed articles, marked "Sponsored". It counts as viewed (the advertiser pays) once at
 * least half of it has been on screen for one second; the server counts each user once.
 */
export function AdCard({ ad }) {
  const { t, i18n } = useTranslation();
  const ref = useRef(null);
  const sent = useRef(ad.seen);
  const [reportOpen, setReportOpen] = useState(false);
  const [reported, setReported] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || sent.current || typeof IntersectionObserver === 'undefined') return undefined;
    let timer = null;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && !timer) {
          timer = setTimeout(() => {
            if (sent.current) return;
            sent.current = true;
            endpoints.adView(ad.id).catch(() => {
              sent.current = false; // try again next time it is on screen
            });
            io.disconnect();
          }, 1000);
        } else if (!entry.isIntersecting && timer) {
          clearTimeout(timer);
          timer = null;
        }
      },
      { threshold: 0.5 },
    );
    io.observe(el);
    return () => {
      clearTimeout(timer);
      io.disconnect();
    };
  }, [ad.id]);

  return (
    <div ref={ref}>
      <Card className="feed-post overflow-hidden" aria-label={t('ads.card.label')}>
        <div className="flex items-center gap-3 p-4 pb-2">
          <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-gold text-navy">
            <Megaphone className="size-5" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate font-semibold">{ad.title}</p>
            <p className="truncate text-xs text-muted">
              {t('ads.card.sponsored')} · @{ad.owner}
              {ad.category ? ` · ${pickLabel(ad.category.labels, i18n.language)}` : ''}
            </p>
          </div>
        </div>
        {ad.body && <p className="whitespace-pre-line px-4 pb-3 text-[15px]">{ad.body}</p>}
        {ad.mediaUrl && ad.kind === 'image' && (
          <img
            src={ad.mediaUrl}
            alt={ad.title}
            loading="lazy"
            className="max-h-[480px] w-full bg-chip object-contain"
          />
        )}
        {ad.mediaUrl && ad.kind === 'video' && (
           
          <video
            src={ad.mediaUrl}
            controls
            playsInline
            muted
            preload="metadata"
            className="max-h-[480px] w-full bg-black"
          />
        )}
        <div className="flex justify-end px-2 py-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setReportOpen(true)}
            disabled={reported}
            aria-label={t('ads.card.report')}
          >
            <Flag className="size-4" aria-hidden /> {reported ? t('ads.card.reported') : t('ads.card.report')}
          </Button>
        </div>
        <ReportAd
          adId={ad.id}
          open={reportOpen}
          onClose={() => setReportOpen(false)}
          onDone={() => setReported(true)}
        />
      </Card>
    </div>
  );
}
