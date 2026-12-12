import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

const LINKS = [
  ['/about', 'footer.about'],
  ['/privacy-policy', 'footer.privacy'],
  ['/terms', 'footer.terms'],
  ['/points-policy', 'footer.points'],
  ['/contact', 'footer.contact'],
];

export function Footer() {
  const { t } = useTranslation();
  return (
    <footer className="border-t border-line bg-card">
      <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-6 text-sm text-muted sm:flex-row sm:items-center sm:justify-between">
        <nav aria-label="Footer">
          <ul className="flex flex-wrap gap-x-4 gap-y-2">
            {LINKS.map(([to, key]) => (
              <li key={to}>
                <Link to={to} className="hover:text-ink hover:underline">
                  {t(key)}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <p>{t('footer.rights', { year: new Date().getFullYear() })}</p>
      </div>
    </footer>
  );
}
