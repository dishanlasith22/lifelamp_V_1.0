import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { BookOpenCheck, Loader2, Sparkles } from 'lucide-react';
import { Card } from '../components/ui/Card.jsx';
import { Icon } from '../components/ui/Icon.jsx';
import { CardSkeleton } from '../components/ui/Skeleton.jsx';
import { ErrorState } from '../components/ui/States.jsx';
import { ArticleCard } from '../components/ArticleCard.jsx';
import { FeedCard } from '../components/FeedCard.jsx';
import { AdCard } from '../components/AdCard.jsx';
import { TodayReminders } from '../components/TodayReminders.jsx';
import { endpoints } from '../api/endpoints.js';
import { useAuth } from '../lib/auth.jsx';
import { pickLabel } from '../lib/languages.js';

/** Home: today's personal lessons (DB-first feed, Objective 1) + reminders strip + categories. */
export default function Home() {
  const { t, i18n } = useTranslation();
  const { session } = useAuth();
  const mine = useQuery({ queryKey: ['myCategories'], queryFn: endpoints.myCategories });
  const feed = useQuery({
    queryKey: ['feedToday'],
    queryFn: endpoints.feedToday,
    // While lessons are being written (or photos found) in the background, check again every 8 s.
    refetchInterval: (q) =>
      (q.state.data?.preparing > 0 || q.state.data?.photosPending > 0 || q.state.data?.translating > 0) &&
      q.state.dataUpdateCount < 15
        ? 8000
        : false,
  });
  const cards = feed.data?.cards ?? [];
  const repeats = feed.data?.repeats ?? [];
  // User ads (one after every N articles, admin setting): { afterIndex, ad }.
  const adsAfter = new Map((feed.data?.ads ?? []).map((a) => [a.afterIndex, a.ad]));
  const preparing = feed.data?.preparing ?? 0;
  const empty = feed.isSuccess && cards.length === 0 && repeats.length === 0 && preparing === 0;
  const starter = useQuery({
    queryKey: ['publicFeed', i18n.language],
    queryFn: () => endpoints.publicFeed(i18n.language),
    staleTime: 5 * 60_000,
    enabled: empty,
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

      <div className="flex items-baseline justify-between">
        <h2 className="text-lg font-bold">{t('home.todayLessons')}</h2>
        {feed.isSuccess && (
          <span className="text-sm text-muted">
            {t('home.lessonCount', { count: cards.length, limit: feed.data.limit })}
          </span>
        )}
      </div>

      {feed.isPending && [0, 1].map((i) => <CardSkeleton key={i} />)}
      {feed.data?.translating > 0 && (
        <p role="status" className="flex items-center gap-2 text-sm text-muted">
          <Loader2 className="size-4 animate-spin" aria-hidden /> {t('feed.translatingToday')}
        </p>
      )}
      {feed.isError && <ErrorState error={feed.error} onRetry={() => feed.refetch()} />}
      {/* W / M repeats come first; they are extra to the daily limit. */}
      {repeats.map((c) => (
        <FeedCard key={`r-${c.id}`} card={c} />
      ))}
      {cards.map((c, i) => (
        <Fragment key={c.id}>
          <FeedCard card={c} />
          {adsAfter.has(i) && <AdCard ad={adsAfter.get(i)} />}
        </Fragment>
      ))}
      {Array.from({ length: preparing }, (_, i) => (
        <Card key={`prep-${i}`} className="flex gap-3 p-4" role="status">
          <Loader2 className="mt-0.5 size-5 shrink-0 animate-spin text-brand-700" aria-hidden />
          <div>
            <p className="font-semibold">{t('feed.preparing')}</p>
            <p className="text-sm text-muted">{t('feed.preparingBody')}</p>
          </div>
        </Card>
      ))}
      {feed.data?.limitReached && (
        <p className="flex items-center justify-center gap-2 py-2 text-sm text-muted">
          <BookOpenCheck className="size-4" aria-hidden /> {t('feed.limitReached')}
        </p>
      )}

      {empty && (
        <>
          <Card className="flex gap-3 border-brand-200 bg-gradient-to-br from-brand-50 to-card p-4 dark:border-brand-800 dark:from-brand-800/20">
            <Sparkles className="mt-0.5 size-6 shrink-0 text-glow" aria-hidden />
            <div>
              <p className="font-semibold">{t('feed.emptyTitle')}</p>
              <p className="text-sm text-muted">{t('feed.emptyBody')}</p>
              <Link
                to="/categories"
                className="mt-2 inline-block text-sm font-semibold text-brand-700 underline dark:text-brand-200"
              >
                {t('feed.addCategories')}
              </Link>
            </div>
          </Card>
          {(starter.data?.articles ?? []).length > 0 && (
            <h3 className="font-semibold">{t('feed.starterTitle')}</h3>
          )}
          {(starter.data?.articles ?? []).map((a) => (
            <ArticleCard key={a.id} article={a} />
          ))}
        </>
      )}
    </div>
  );
}
