import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Infinity as InfinityIcon, Lock, ShieldCheck } from 'lucide-react';
import { Footer, PolicyLinks } from '../components/Footer.jsx';
import { AppShell } from '../components/layout/AppShell.jsx';
import { GuestProvider, useGuest } from '../components/layout/guest.jsx';
import { PiSignInButton } from '../components/PiSignInButton.jsx';
import { DevSignIn } from '../components/DevSignIn.jsx';
import { ArticleCard } from '../components/ArticleCard.jsx';
import { unlockText } from '../components/FeedUnlockModal.jsx';
import { Card } from '../components/ui/Card.jsx';
import { Modal } from '../components/ui/Modal.jsx';
import { Button } from '../components/ui/Button.jsx';
import { CardSkeleton } from '../components/ui/Skeleton.jsx';
import { EmptyState, ErrorState } from '../components/ui/States.jsx';
import { endpoints } from '../api/endpoints.js';

/**
 * Visitors' unlock popup: the same 0.9 Pi lifetime offer signed-in users see, but paying needs a Pi account,
 * so its button is "Sign in with Pi" (after sign-in the Home feed offers the payment).
 */
function VisitorUnlockModal({ open, onClose, offer }) {
  const { t, i18n } = useTranslation();
  return (
    <Modal open={open} onClose={onClose} title={t('feed.unlock.title')}>
      <div className="space-y-4">
        <div className="flex gap-3">
          <InfinityIcon className="mt-0.5 size-6 shrink-0 text-amber-500" aria-hidden />
          <p className="whitespace-pre-line">
            {unlockText(
              offer,
              i18n.language,
              t('feed.unlock.defaultMessage', { pi: offer?.pi, free: offer?.freePerDay }),
            )}
          </p>
        </div>
        <p className="rounded-xl bg-subtle p-3 text-sm">{t('landing.unlockSignIn', { pi: offer?.pi })}</p>
        <p className="text-xs text-muted">{t('feed.unlock.note')}</p>
        <div className="flex flex-col gap-2 sm:flex-row-reverse">
          <PiSignInButton className="w-full sm:flex-1" />
          <Button variant="secondary" onClick={onClose} className="sm:flex-1">
            {t('feed.unlock.later')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/**
 * The hero card. Its sign-in button is the main one on phones: while it is on screen the top bar hides its
 * own (guest.heroSignInVisible), and shows it again once the visitor scrolls past. The language selector
 * lives in the top bar only (a compact icon on phones).
 */
function Hero() {
  const { t } = useTranslation();
  const guest = useGuest();
  const signInRef = useRef(null);
  const setVisible = guest?.setHeroSignInVisible;

  useEffect(() => {
    const el = signInRef.current;
    if (!el || !setVisible) return undefined;
    // No observer (very old browsers): keep the top bar's button, so sign-in is always reachable.
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(false);
      return undefined;
    }
    // The sticky top bar (52px on phones, else 64px; + the 45px tab row below 1024px) covers the top of
    // the page: a button under it does not count as visible.
    const barHeight = (window.innerWidth < 640 ? 52 : 64) + (window.innerWidth < 1024 ? 45 : 0);
    const io = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), {
      rootMargin: `-${barHeight}px 0px 0px 0px`,
    });
    io.observe(el);
    return () => {
      io.disconnect();
      setVisible(true);
    };
  }, [setVisible]);

  return (
    <Card className="space-y-3 p-4">
      <div>
        <h1 className="text-xl font-bold">{t('landing.heroTitle')}</h1>
        <p className="mt-1 text-sm text-muted">{t('landing.feedSubtitle')}</p>
      </div>
      <div ref={signInRef} className="flex flex-wrap items-center gap-3">
        <PiSignInButton />
      </div>
      <p className="flex items-center gap-2 text-xs text-muted">
        <ShieldCheck className="size-4 shrink-0 text-brand-700 dark:text-brand-200" aria-hidden />{' '}
        {t('landing.privacyNote')}
      </p>
      {/* At the top too: the footer is below 20 articles on phones. */}
      <PolicyLinks className="border-t border-line pt-1" />
      <DevSignIn />
    </Card>
  );
}

/**
 * Public landing page = the article feed in the same layout as the signed-in app (guest mode, Dec 2026
 * decision): top bar, left menu, right column and bottom tabs look the same, and every tab but Home asks for
 * Pi sign-in. Visitors scroll `daily_feed_limit` (20) free articles; past them a popup shows the 0.9 Pi
 * lifetime unlock and asks for Pi sign-in. Every other page also needs Pi sign-in (App.jsx Guard).
 */
export default function Landing() {
  const { t, i18n } = useTranslation();
  const feed = useQuery({
    queryKey: ['publicFeed', i18n.language],
    queryFn: () => endpoints.publicFeed(i18n.language),
    staleTime: 5 * 60_000,
  });
  const articles = feed.data?.articles ?? [];
  const locked = Boolean(feed.data?.locked);
  const offer = feed.data?.unlock ?? null;
  const [popup, setPopup] = useState(false);
  const popupShown = useRef(false);
  const sentinel = useRef(null);

  // Scrolling past the free articles opens the unlock popup once per visit.
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !locked || !offer || typeof IntersectionObserver === 'undefined') return undefined;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting) && !popupShown.current) {
        popupShown.current = true;
        setPopup(true);
      }
    });
    io.observe(el);
    return () => io.disconnect();
  }, [locked, offer, articles.length]);

  return (
    <GuestProvider>
      <AppShell>
        <div className="space-y-2 sm:space-y-4">
          <Hero />

          <h2 className="text-lg font-bold">{t('landing.feedTitle')}</h2>
          {feed.isPending && [0, 1, 2].map((i) => <CardSkeleton key={i} />)}
          {/* Offline / server not answering / server error get their own words (ErrorState); "no articles
              yet" is the empty state below. Try again refetches: with no articles loaded yet the query goes
              back to pending, so the loading cards show until the answer comes. */}
          {feed.isError && <ErrorState error={feed.error} onRetry={() => feed.refetch()} />}
          {feed.isSuccess && articles.length === 0 && <EmptyState title={t('landing.feedEmpty')} />}
          {articles.map((a) => (
            <ArticleCard key={a.id} article={a} />
          ))}
          <div ref={sentinel} aria-hidden />

          {feed.isSuccess && articles.length > 0 && (
            <Card className="flex flex-col items-center gap-3 border-amber-200 p-6 text-center dark:border-amber-900">
              {locked && offer ? (
                <>
                  <Lock className="size-6 text-amber-500" aria-hidden />
                  <p className="font-semibold">{t('feed.unlock.lockedCard', { free: offer.freePerDay })}</p>
                  <p className="text-sm text-muted">{t('landing.unlockSignIn', { pi: offer.pi })}</p>
                  <Button variant="secondary" size="sm" onClick={() => setPopup(true)}>
                    {t('feed.unlock.pay', { pi: offer.pi })}
                  </Button>
                </>
              ) : (
                <>
                  <p className="text-lg font-bold">{t('landing.gateTitle')}</p>
                  <p className="text-muted">{t('landing.gateBody')}</p>
                </>
              )}
              <PiSignInButton />
            </Card>
          )}
          <VisitorUnlockModal open={popup} onClose={() => setPopup(false)} offer={offer} />
          {/* Legal links (wide screens show them in the right column). */}
          <div className="xl:hidden [&_footer]:rounded-2xl">
            <Footer />
          </div>
        </div>
      </AppShell>
    </GuestProvider>
  );
}
