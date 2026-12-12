import { NavLink } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { SIDEBAR_ITEMS } from './navItems.js';

export function LeftSidebar() {
  const { t } = useTranslation();
  return (
    <nav
      aria-label={t('nav.mainNav')}
      className="sticky top-[4.5rem] hidden w-60 shrink-0 self-start lg:block"
    >
      <ul className="space-y-1">
        {SIDEBAR_ITEMS.map(({ to, icon: Icon, label }) => (
          <li key={to}>
            <NavLink
              to={to}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-xl px-3 py-2.5 font-medium transition-colors ${
                  isActive
                    ? 'bg-brand-50 text-brand-800 dark:bg-brand-800/30 dark:text-brand-100'
                    : 'text-ink hover:bg-card'
                }`
              }
            >
              <Icon className="size-5" aria-hidden />
              {t(label)}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
