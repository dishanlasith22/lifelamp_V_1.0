import { NavLink } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../lib/auth.jsx';
import { SIDEBAR_ITEMS } from './navItems.js';
import { AppLink } from './guest.jsx';

const ROW = 'flex min-h-[52px] items-center gap-3 rounded-xl px-2 text-sm font-medium transition-colors';

/** Desktop left column: your profile row, then the app sections (icon + name), no panel behind it. */
export function LeftSidebar() {
  const { t } = useTranslation();
  const { session } = useAuth();
  const username = session?.user?.piUsername ?? '';
  return (
    <nav
      aria-label={t('nav.mainNav')}
      className="sticky top-16 hidden max-h-[calc(100vh-4rem)] w-[300px] shrink-0 self-start overflow-y-auto py-4 lg:block"
    >
      <ul>
        {username && (
          <li>
            <NavLink to="/privacy" className={`${ROW} text-slate-600 hover:bg-chip dark:text-ink`}>
              <span
                className="inline-flex size-9 items-center justify-center rounded-full bg-gold font-bold text-navy"
                aria-hidden
              >
                {username.slice(0, 1).toUpperCase()}
              </span>
              <span className="truncate">@{username}</span>
            </NavLink>
          </li>
        )}
        {SIDEBAR_ITEMS.filter((i) => !i.feature || session?.features?.[i.feature]).map(
          ({ to, icon: Icon, label }) => (
            <li key={to}>
              <AppLink
                to={to}
                className={({ isActive }) =>
                  `${ROW} ${isActive ? 'bg-navy font-semibold text-white' : 'text-slate-600 hover:bg-chip dark:text-ink'}`
                }
              >
                {({ isActive }) => (
                  <>
                    <span
                      className={`inline-flex size-9 items-center justify-center rounded-full ${
                        isActive
                          ? 'bg-white/15 text-gold'
                          : 'bg-brand-50 text-navy dark:bg-brand-800/30 dark:text-brand-100'
                      }`}
                    >
                      <Icon className="size-5" aria-hidden />
                    </span>
                    {t(label)}
                  </>
                )}
              </AppLink>
            </li>
          ),
        )}
      </ul>
    </nav>
  );
}
