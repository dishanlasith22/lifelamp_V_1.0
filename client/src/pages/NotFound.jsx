import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { LogoMark } from '../components/Logo.jsx';

export default function NotFound() {
  const { t } = useTranslation();
  return (
    <main id="main" className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center">
      <LogoMark className="size-14" />
      <p className="text-5xl font-extrabold">404</p>
      <Link to="/" className="font-semibold text-brand-700 hover:underline dark:text-brand-200">
        {t('common.backHome')}
      </Link>
    </main>
  );
}
