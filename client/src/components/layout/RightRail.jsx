import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { BellRing, Gauge, ShieldCheck } from 'lucide-react';
import { Icon } from '../ui/Icon.jsx';
import { TodayReminders } from '../TodayReminders.jsx';
import { endpoints } from '../../api/endpoints.js';
import { pickLabel } from '../../lib/languages.js';
import { useGuest } from './guest.jsx';
import { PiSignInButton } from '../PiSignInButton.jsx';
import { Footer } from '../Footer.jsx';

export function RightRail() {
  const { t, i18n } = useTranslation();
  const guest = useGuest();
  const catalog = useQuery({
    queryKey: ['catalog'],
    queryFn: endpoints.catalog,
    staleTime: 60_000,
    enabled: !guest,
  });
  const recommended = (catalog.data?.categories ?? [])
    .filter((c) => c.recommended && !c.added && !c.alwaysOn)
    .slice(0, 4);

  const heading = 'mb-2 flex items-center gap-2 px-2 text-lg font-semibold text-muted';
  if (guest) {
    // Guest (landing page): reminders and categories are personal, so ask for sign-in instead.
    return (
      <aside className="sticky top-16 hidden max-h-[calc(100vh-4rem)] w-[300px] shrink-0 self-start overflow-y-auto py-4 xl:block">
        <section className="space-y-3 px-2">
          <h2 className="text-lg font-semibold">{t('landing.gateTitle')}</h2>
          <p className="text-sm text-muted">{t('landing.gateBody')}</p>
          <PiSignInButton className="w-full" redirectTo="/home" />
          <p className="flex items-start gap-2 text-xs text-muted">
            <ShieldCheck className="size-4 shrink-0 text-brand-700 dark:text-brand-200" aria-hidden />{' '}
            {t('landing.privacyNote')}
          </p>
        </section>
        <div className="mt-4 [&_footer]:border-0 [&_footer]:bg-transparent [&_footer>div]:flex-col [&_footer>div]:items-start [&_footer>div]:px-2">
          <Footer />
        </div>
      </aside>
    );
  }
  return (
    <aside className="sticky top-16 hidden max-h-[calc(100vh-4rem)] w-[300px] shrink-0 self-start overflow-y-auto py-4 xl:block">
      <section className="pb-3">
        <h2 className={heading}>
          <BellRing className="size-5" aria-hidden /> {t('rail.today')}
        </h2>
        <div className="px-2">
          <TodayReminders compact />
        </div>
      </section>

      <section className="border-t border-line py-3">
        <h2 className={heading}>
          <Gauge className="size-5" aria-hidden /> {t('rail.usage')}
        </h2>
        <p className="px-2 text-sm text-muted">{t('rail.usageSoon')}</p>
      </section>

      {recommended.length > 0 && (
        <section className="border-t border-line py-3">
          <div className="mb-1 flex items-center justify-between">
            <h2 className={heading}>{t('rail.recommended')}</h2>
            <Link
              to="/categories"
              className="rounded-md px-2 py-1 text-sm text-brand-700 hover:bg-chip dark:text-brand-200"
            >
              {t('rail.seeAll')}
            </Link>
          </div>
          <ul>
            {recommended.map((c) => (
              <li key={c.id}>
                <Link
                  to="/categories"
                  className="flex min-h-[52px] items-center gap-3 rounded-2xl px-2 hover:bg-chip"
                >
                  <span className="inline-flex size-9 items-center justify-center rounded-full bg-brand-50 text-brand-700 dark:bg-brand-800/30 dark:text-brand-100">
                    <Icon name={c.icon} className="size-5" />
                  </span>
                  <span className="text-sm font-medium">{pickLabel(c.labels, i18n.language)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </aside>
  );
}
