import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  Briefcase,
  CalendarCheck,
  GraduationCap,
  HeartHandshake,
  Home as HomeIcon,
  MessageCircle,
  ShieldCheck,
  Sprout,
  Stethoscope,
  BookOpenCheck,
} from 'lucide-react';
import { PublicHeader } from '../components/PublicHeader.jsx';
import { Footer } from '../components/Footer.jsx';
import { PiSignInButton } from '../components/PiSignInButton.jsx';
import { DevSignIn } from '../components/DevSignIn.jsx';
import { ArticleCard } from '../components/ArticleCard.jsx';
import { LanguageSwitcher } from '../components/LanguageSwitcher.jsx';
import { Card } from '../components/ui/Card.jsx';
import { CardSkeleton } from '../components/ui/Skeleton.jsx';
import { EmptyState, ErrorState } from '../components/ui/States.jsx';
import { endpoints } from '../api/endpoints.js';

const ROLES = [
  ['friend', HeartHandshake],
  ['assistant', CalendarCheck],
  ['teacher', GraduationCap],
  ['parent', HomeIcon],
  ['mentor', Briefcase],
  ['doctor', Stethoscope],
];
const FREE_FULL_CARDS = 3; // visitors read the first 3 cards fully (Section 2D)

export default function Landing() {
  const { t, i18n } = useTranslation();
  const feed = useQuery({
    queryKey: ['publicFeed', i18n.language],
    queryFn: () => endpoints.publicFeed(i18n.language),
    staleTime: 5 * 60_000,
  });
  const articles = feed.data?.articles ?? [];

  return (
    <div className="flex min-h-screen flex-col">
      <PublicHeader />
      <main id="main" className="flex-1">
        {/* Hero */}
        <section className="border-b border-line bg-gradient-to-b from-brand-50 to-surface dark:from-brand-800/20">
          <div className="mx-auto grid max-w-6xl gap-8 px-4 py-12 md:grid-cols-[1.2fr_1fr] md:py-16">
            <div>
              <h1 className="text-3xl font-extrabold leading-tight tracking-tight sm:text-4xl md:text-5xl">
                {t('landing.heroTitle')}
              </h1>
              <p className="mt-4 max-w-xl text-lg text-muted">{t('landing.heroSubtitle')}</p>
              <div className="mt-6 flex flex-col items-start gap-3">
                <PiSignInButton size="lg" />
                <p className="flex items-center gap-2 text-sm text-muted">
                  <ShieldCheck className="size-4 text-brand-700" aria-hidden /> {t('landing.privacyNote')}
                </p>
                <LanguageSwitcher className="sm:hidden" />
              </div>
              <div className="mt-6 max-w-md">
                <DevSignIn />
              </div>
            </div>
            {/* How it works */}
            <Card className="self-center p-5">
              <h2 className="mb-4 font-semibold">{t('landing.howTitle')}</h2>
              <ol className="space-y-4">
                {[
                  [MessageCircle, 'how1'],
                  [BookOpenCheck, 'how2'],
                  [Sprout, 'how3'],
                ].map(([IconC, k], i) => (
                  <li key={k} className="flex gap-3">
                    <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-700 text-white">
                      <IconC className="size-5" aria-hidden />
                    </span>
                    <div>
                      <p className="font-semibold">
                        {i + 1}. {t(`landing.${k}Title`)}
                      </p>
                      <p className="text-sm text-muted">{t(`landing.${k}Body`)}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </Card>
          </div>
        </section>

        {/* Six roles */}
        <section className="mx-auto max-w-6xl px-4 py-10" aria-labelledby="roles-title">
          <h2 id="roles-title" className="mb-4 text-2xl font-bold">
            {t('landing.rolesTitle')}
          </h2>
          <ul className="grid grid-cols-2 gap-3 md:grid-cols-3">
            {ROLES.map(([key, IconC]) => (
              <li key={key}>
                <Card className="h-full p-4">
                  <IconC className="mb-2 size-6 text-brand-700 dark:text-brand-200" aria-hidden />
                  <p className="font-semibold">{t(`roles.${key}.name`)}</p>
                  <p className="mt-1 text-sm text-muted">{t(`roles.${key}.desc`)}</p>
                </Card>
              </li>
            ))}
          </ul>
        </section>

        {/* Public read-only feed */}
        <section className="mx-auto max-w-[680px] px-4 pb-12" aria-labelledby="feed-title">
          <h2 id="feed-title" className="text-2xl font-bold">
            {t('landing.feedTitle')}
          </h2>
          <p className="mb-4 text-muted">{t('landing.feedSubtitle')}</p>
          <div className="space-y-4">
            {feed.isPending && [0, 1, 2].map((i) => <CardSkeleton key={i} />)}
            {feed.isError && <ErrorState error={feed.error} onRetry={() => feed.refetch()} />}
            {feed.isSuccess && articles.length === 0 && <EmptyState title={t('landing.feedEmpty')} />}
            {articles.map((a, i) => (
              <ArticleCard key={a.id} article={a} locked={i >= FREE_FULL_CARDS} />
            ))}
            {feed.isSuccess && (
              <Card className="flex flex-col items-center gap-3 p-6 text-center">
                <p className="text-lg font-bold">{t('landing.gateTitle')}</p>
                <p className="text-muted">{t('landing.gateBody')}</p>
                <PiSignInButton />
              </Card>
            )}
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
