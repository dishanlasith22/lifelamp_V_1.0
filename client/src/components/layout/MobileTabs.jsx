import { useTranslation } from 'react-i18next';
import { TAB_ITEMS } from './navItems.js';
import { AppLink } from './guest.jsx';

/**
 * Phone / tablet tab bar, a 44px row right under the navy top bar (part of the sticky header).
 * The active tab gets the brand colour and a bottom line.
 */
export function MobileTabs() {
  const { t } = useTranslation();
  return (
    <nav aria-label={t('nav.mainNav')} className="border-b border-line bg-card lg:hidden">
      <ul className="mx-auto grid max-w-xl grid-cols-5">
        {TAB_ITEMS.map(({ to, icon: Icon, label }) => (
          <li key={to}>
            <AppLink
              to={to}
              className={({ isActive }) =>
                `flex h-11 flex-col items-center justify-center border-b-2 pt-0.5 text-[11px] font-medium ${
                  isActive
                    ? 'border-brand-700 text-brand-700 dark:border-brand-200 dark:text-brand-200'
                    : 'border-transparent text-muted'
                }`
              }
            >
              <Icon className="size-5" aria-hidden />
              <span className="max-w-full truncate px-1">{t(label)}</span>
            </AppLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
