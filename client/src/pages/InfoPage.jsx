import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft } from 'lucide-react';
import { PublicHeader } from '../components/PublicHeader.jsx';
import { Footer } from '../components/Footer.jsx';
import { Card } from '../components/ui/Card.jsx';

/** Static public pages: about, privacy, terms, points policy, contact. */
export default function InfoPage({ page }) {
  const { t } = useTranslation();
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
          <h1 className="mb-3 text-2xl font-bold">{t(`info.${page}.title`)}</h1>
          <p className="leading-relaxed text-muted">{t(`info.${page}.body`)}</p>
        </Card>
      </main>
      <Footer />
    </div>
  );
}
