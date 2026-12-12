import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Sparkles } from 'lucide-react';
import { Card } from '../components/ui/Card.jsx';
import { Icon } from '../components/ui/Icon.jsx';
import { CardSkeleton } from '../components/ui/Skeleton.jsx';
import { ErrorState } from '../components/ui/States.jsx';
import { ArticleCard } from '../components/ArticleCard.jsx';
import { TodayReminders } from '../components/TodayReminders.jsx';
import { endpoints } from '../api/endpoints.js';
import { useAuth } from '../lib/auth.jsx';
import { pickLabel } from '../lib/languages.js';

/** Home feed. The personal, DB-first feed with quizzes arrives in M3; until then: categories + starter lessons. */
export default function Home() {
  const { t, i18n } = useTranslation();
  const { session } = useAuth();
  const mine = useQuery({ queryKey: ['myCategories'], queryFn: endpoints.myCategories });
  const starter = useQuery({
    queryKey: ['publicFeed', i18n.language],
    queryFn: () => endpoints.publicFeed(i18n.language),
    staleTime: 5 * 60_000,
  });

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">{t('home.welcome', { name: session?.user?.piUsername ?? '' })}</h1>
      <TodayReminders />

      <Card className="p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-semibold">{t('home.yourCategories')}</h2>
          <Link
            to="/categories"
            className="text-sm font-semibold text-brand-700 hover:underline dark:text-brand-200"
          >
            {t('home.editCategories')}
          </Link>
        </div>
        {mine.isError ? (
          <ErrorState error={mine.error} onRetry={() => mine.refetch()} />
        ) : (
          <ul className="flex flex-wrap gap-2">
            {(mine.data?.categories ?? []).map((c) => (
              <li
                key={c.id}
                className="inline-flex items-center gap-1.5 rounded-full bg-brand-50 px-3 py-1.5 text-sm font-medium text-brand-800 dark:bg-brand-800/30 dark:text-brand-100"
              >
                <Icon name={c.icon} className="size-4" />
                {pickLabel(c.labels, i18n.language)}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="flex gap-3 border-brand-200 bg-gradient-to-br from-brand-50 to-card p-4 dark:border-brand-800 dark:from-brand-800/20">
        <Sparkles className="mt-0.5 size-6 shrink-0 text-glow" aria-hidden />
        <div>
          <p className="font-semibold">{t('home.feedSoonTitle')}</p>
          <p className="text-sm text-muted">{t('home.feedSoonBody')}</p>
        </div>
      </Card>

      {starter.isPending && [0, 1].map((i) => <CardSkeleton key={i} />)}
      {starter.isError && <ErrorState error={starter.error} onRetry={() => starter.refetch()} />}
      {(starter.data?.articles ?? []).map((a) => (
        <ArticleCard key={a.id} article={a} />
      ))}
    </div>
  );
}
