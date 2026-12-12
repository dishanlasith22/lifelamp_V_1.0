import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { BellRing, Gauge } from 'lucide-react';
import { Card } from '../ui/Card.jsx';
import { Icon } from '../ui/Icon.jsx';
import { TodayReminders } from '../TodayReminders.jsx';
import { endpoints } from '../../api/endpoints.js';
import { pickLabel } from '../../lib/languages.js';

export function RightRail() {
  const { t, i18n } = useTranslation();
  const catalog = useQuery({ queryKey: ['catalog'], queryFn: endpoints.catalog, staleTime: 60_000 });
  const recommended = (catalog.data?.categories ?? [])
    .filter((c) => c.recommended && !c.added && !c.alwaysOn)
    .slice(0, 4);

  return (
    <aside className="sticky top-[4.5rem] hidden w-72 shrink-0 space-y-4 self-start xl:block">
      <Card className="p-4">
        <h2 className="mb-2 flex items-center gap-2 font-semibold">
          <BellRing className="size-4 text-brand-700" aria-hidden /> {t('rail.today')}
        </h2>
        <TodayReminders compact />
      </Card>

      <Card className="p-4">
        <h2 className="mb-2 flex items-center gap-2 font-semibold">
          <Gauge className="size-4 text-brand-700" aria-hidden /> {t('rail.usage')}
        </h2>
        <p className="text-sm text-muted">{t('rail.usageSoon')}</p>
      </Card>

      {recommended.length > 0 && (
        <Card className="p-4">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="font-semibold">{t('rail.recommended')}</h2>
            <Link
              to="/categories"
              className="text-sm font-medium text-brand-700 hover:underline dark:text-brand-200"
            >
              {t('rail.seeAll')}
            </Link>
          </div>
          <ul className="space-y-1">
            {recommended.map((c) => (
              <li key={c.id}>
                <Link
                  to="/categories"
                  className="flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-subtle"
                >
                  <span className="inline-flex size-8 items-center justify-center rounded-lg bg-brand-50 text-brand-700 dark:bg-brand-800/30 dark:text-brand-100">
                    <Icon name={c.icon} className="size-4" />
                  </span>
                  <span className="text-sm font-medium">{pickLabel(c.labels, i18n.language)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </aside>
  );
}
