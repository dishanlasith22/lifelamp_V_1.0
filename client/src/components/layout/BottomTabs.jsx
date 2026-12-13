import { NavLink } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { TAB_ITEMS } from './navItems.js';

/** Phone tab bar (primary in the Pi Browser): the active tab gets the brand colour and a top line. */
export function BottomTabs() {
  const { t } = useTranslation();
  return (
    <nav
      aria-label={t('nav.mainNav')}
      className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-line bg-card lg:hidden"
    >
      <ul className="mx-auto grid max-w-xl grid-cols-5">
        {TAB_ITEMS.map(({ to, icon: Icon, label }) => (
          <li key={to}>
            <NavLink
              to={to}
              className={({ isActive }) =>
                `flex min-h-14 flex-col items-center justify-center gap-0.5 border-t-2 text-xs font-medium ${
                  isActive
                    ? 'border-brand-700 text-brand-700 dark:border-brand-200 dark:text-brand-200'
                    : 'border-transparent text-muted'
                }`
              }
            >
              <Icon className="size-6" aria-hidden />
              <span className="max-w-full truncate px-1">{t(label)}</span>
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
