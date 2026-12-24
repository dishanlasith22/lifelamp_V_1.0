import { Fragment, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { BookOpenCheck, Infinity as InfinityIcon, Loader2, Lock, Sparkles } from 'lucide-react';
import { Card } from '../components/ui/Card.jsx';
import { Icon } from '../components/ui/Icon.jsx';
import { CardSkeleton } from '../components/ui/Skeleton.jsx';
import { ErrorState } from '../components/ui/States.jsx';
import { Button } from '../components/ui/Button.jsx';
import { FeedUnlockModal } from '../components/FeedUnlockModal.jsx';
import { ArticleCard } from '../components/ArticleCard.jsx';
import { FeedCard } from '../components/FeedCard.jsx';
import { AdCard } from '../components/AdCard.jsx';
import { TodayReminders } from '../components/TodayReminders.jsx';
import { endpoints } from '../api/endpoints.js';
import { useAuth } from '../lib/auth.jsx';
import { pickLabel } from '../lib/languages.js';

/**
 * Home: the scrolling article feed (0030, Facebook-style: reaching the bottom loads the next page), reminders
 * strip and categories. Order: W / M repeats, then the user's articles, with a skill development article now
 * and then. Free accounts read `daily_feed_limit` a day; then a popup offers the lifetime unlock (Pi).
 */
export default function Home() {
  const { t, i18n } = useTranslation();
  const { session } = useAuth();
  const mine = useQuery({ queryKey: ['myCategories'], queryFn: endpoints.myCategories });
  const feed = useInfiniteQuery({
    queryKey: ['feedToday'],
    queryFn: ({ pageParam }) => endpoints.feedToday(pageParam),
    initialPageParam: 0,
    getNextPageParam: (last) => (last.hasMore ? last.nextOffset : undefined),
  });
  const pages = feed.data?.pages ?? [];
  const first = pages[0];
  const last = pages.at(-1);
  const repeats = first?.repeats ?? [];
  const cardCount = pages.reduce((n, p) => n + p.cards.length, 0);
  const empty = feed.isSuccess && cardCount === 0 && repeats.length === 0;
  const locked = Boolean(last?.locked);
  const offer = pages.find((p) => p.unlock)?.unlock ?? null;
  const [popup, setPopup] = useState(false);
  const popupShown = useRef(false);
  const sentinel = useRef(null);
  const starter = useQuery({
    queryKey: ['publicFeed', i18n.language],
    queryFn: () => endpoints.publicFeed(i18n.language),
    staleTime: 5 * 60_000,
    enabled: empty && !locked,
  });

  // Reaching the bottom loads the next page; past the free articles it opens the unlock popup once.
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = feed;
  useEffect(() => {
    const el = sentinel.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        if (hasNextPage && !isFetchingNextPage) fetchNextPage();
        else if (locked && offer && !popupShown.current) {
          popupShown.current = true;
          setPopup(true);
        }
      },
      { rootMargin: '600px 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, locked, offer]);

  return (
    <div className="space-y-2 sm:space-y-4">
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
        {last && (
          <span className="inline-flex items-center gap-1 text-sm text-muted">
            {last.unlocked ? (
              <>
                <InfinityIcon className="size-4" aria-hidden /> {t('home.unlimited')}
              </>
            ) : (
              t('home.lessonCount', {
                count: Math.min(last.deliveredToday, last.freePerDay),
                limit: last.freePerDay,
              })
            )}
          </span>
        )}
      </div>

      {feed.isPending && [0, 1].map((i) => <CardSkeleton key={i} />)}
      {feed.isError && <ErrorState error={feed.error} onRetry={() => feed.refetch()} />}
      {/* W / M repeats come first; they are extra to the free articles of the day. */}
      {repeats.map((c) => (
        <FeedCard key={`r-${c.id}`} card={c} />
      ))}
      {pages.map((p) => {
        // User ads (one after every N articles, admin setting): { afterIndex, ad } within the page.
        const adsAfter = new Map((p.ads ?? []).map((a) => [a.afterIndex, a.ad]));
        return p.cards.map((c, i) => (
          <Fragment key={c.id}>
            <FeedCard card={c} />
            {adsAfter.has(i) && <AdCard ad={adsAfter.get(i)} />}
          </Fragment>
        ));
      })}
      <div ref={sentinel} aria-hidden />
      {isFetchingNextPage && (
        <p role="status" className="flex items-center justify-center gap-2 py-2 text-sm text-muted">
          <Loader2 className="size-4 animate-spin" aria-hidden /> {t('feed.loadingMore')}
        </p>
      )}
      {hasNextPage && !isFetchingNextPage && (
        <div className="flex justify-center">
          <Button variant="secondary" size="sm" onClick={() => fetchNextPage()}>
            {t('feed.showMore')}
          </Button>
        </div>
      )}
      {locked && offer && (
        <Card className="flex flex-col items-center gap-3 border-amber-200 p-5 text-center dark:border-amber-900">
          <Lock className="size-6 text-amber-500" aria-hidden />
          <p className="font-semibold">{t('feed.unlock.lockedCard', { free: offer.freePerDay })}</p>
          <Button onClick={() => setPopup(true)}>{t('feed.unlock.pay', { pi: offer.pi })}</Button>
        </Card>
      )}
      {last?.caughtUp && cardCount > 0 && (
        <p className="flex items-center justify-center gap-2 py-2 text-sm text-muted">
          <BookOpenCheck className="size-4" aria-hidden /> {t('feed.caughtUp')}
        </p>
      )}
      <FeedUnlockModal open={popup} onClose={() => setPopup(false)} offer={offer} />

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
