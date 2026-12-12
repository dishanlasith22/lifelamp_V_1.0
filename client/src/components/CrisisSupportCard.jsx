import { useTranslation } from 'react-i18next';
import { HeartHandshake, Phone, Globe } from 'lucide-react';

/** Shown ABOVE the reply whenever safety = crisis (Section 12.2). Never paywalled. */
export function CrisisSupportCard({ helplines = [] }) {
  const { t } = useTranslation();
  const local = helplines.filter((h) => h.country !== 'XX');
  const directory = helplines.find((h) => h.country === 'XX' && h.url);
  const anyUnverified = local.some((h) => !h.verified_at);
  return (
    <section
      role="alert"
      aria-labelledby="crisis-title"
      className="rounded-2xl border-2 border-rose-300 bg-rose-50 p-4 text-rose-950 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-50"
    >
      <h2 id="crisis-title" className="flex items-center gap-2 text-lg font-bold">
        <HeartHandshake className="size-5" aria-hidden /> {t('crisis.title')}
      </h2>
      <p className="mt-1 text-sm">{t('crisis.body')}</p>
      <ul className="mt-3 space-y-2">
        {local.map((h, i) => (
          <li
            key={h.id ?? i}
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/70 p-3 dark:bg-black/20"
          >
            <span className="font-semibold">{h.name}</span>
            {h.phone ? (
              <a
                href={`tel:${h.phone.replace(/\s/g, '')}`}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-rose-700 px-3 font-semibold text-white hover:bg-rose-800"
              >
                <Phone className="size-4" aria-hidden /> {t('crisis.call', { number: h.phone })}
              </a>
            ) : h.url ? (
              <a href={h.url} target="_blank" rel="noreferrer" className="font-semibold underline">
                {h.url.replace(/^https?:\/\//, '')}
              </a>
            ) : null}
          </li>
        ))}
      </ul>
      {directory && (
        <a
          href={directory.url}
          target="_blank"
          rel="noreferrer"
          className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold underline"
        >
          <Globe className="size-4" aria-hidden /> {t('crisis.directory')}
        </a>
      )}
      <p className="mt-3 text-sm font-medium">{t('crisis.trusted')}</p>
      {anyUnverified && <p className="mt-2 text-xs opacity-80">{t('crisis.unverified')}</p>}
    </section>
  );
}
