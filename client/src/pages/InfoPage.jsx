import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowLeft } from 'lucide-react';
import { PublicHeader } from '../components/PublicHeader.jsx';
import { Footer } from '../components/Footer.jsx';
import { Card } from '../components/ui/Card.jsx';
import { CardSkeleton } from '../components/ui/Skeleton.jsx';
import { ErrorState } from '../components/ui/States.jsx';
import { loadLegal } from '../lib/legal.js';

const POLICIES = ['privacy', 'terms', 'points'];

/** Static public pages: about, privacy, terms, tokens policy, contact (texts: client/src/legal). */
export default function InfoPage({ page }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const legal = useQuery({
    queryKey: ['legal', lang],
    queryFn: () => loadLegal(lang),
    staleTime: Infinity,
  });
  const doc = legal.data?.doc;
  const text = doc?.[page];
  const isPolicy = POLICIES.includes(page);

  return (
    <div className="flex min-h-screen flex-col">
      <PublicHeader showSignIn={false} />
      <main id="main" className="mx-auto w-full max-w-[680px] flex-1 px-4 py-8">
        <Link
          to="/"
          className="mb-4 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline dark:text-brand-200"
        >
          <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden /> {t('common.backHome')}
        </Link>
        <Card className="p-6">
          {legal.isPending && <CardSkeleton />}
          {legal.isError && <ErrorState error={legal.error} onRetry={() => legal.refetch()} />}
          {text && (
            <article>
              <h1 className="mb-1 text-2xl font-bold">{text.title}</h1>
              {isPolicy && (
                <p className="mb-3 text-sm text-muted">
                  {doc.ui.updatedOn.replace(
                    '{{date}}',
                    new Date(`${doc.updated}T00:00:00Z`).toLocaleDateString(lang, {
                      dateStyle: 'long',
                      timeZone: 'UTC',
                    }),
                  )}
                </p>
              )}
              <p className="leading-relaxed">{text.intro}</p>
              {isPolicy && legal.data.lang !== 'en' && (
                <p className="mt-3 text-sm text-muted">{doc.ui.englishPrevails}</p>
              )}
              {text.sections.map((s) => (
                <section key={s.title} className="mt-6">
                  <h2 className="mb-2 text-lg font-semibold">{s.title}</h2>
                  <ul className="list-disc space-y-2 ps-5 leading-relaxed text-muted">
                    {s.items.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </section>
              ))}
            </article>
          )}
        </Card>
      </main>
      <Footer />
    </div>
  );
}
