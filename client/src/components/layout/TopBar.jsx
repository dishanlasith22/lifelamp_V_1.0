import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Coins, LayoutDashboard, LogOut, Search, ShieldCheck, UserRound } from 'lucide-react';
import { ReminderBell } from '../ReminderBell.jsx';
import { Logo } from '../Logo.jsx';
import { ThemeToggle } from '../ThemeToggle.jsx';
import { LanguageSwitcher } from '../LanguageSwitcher.jsx';
import { useAuth } from '../../lib/auth.jsx';
import { endpoints } from '../../api/endpoints.js';
import { MENU_PANEL } from '../ui/iconButton.js';
import { TAB_ITEMS } from './navItems.js';

function useOutsideClose(open, setOpen) {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false);
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, setOpen]);
  return ref;
}

export function TopBar() {
  const { t, i18n } = useTranslation();
  const { session, signOut } = useAuth();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useOutsideClose(menuOpen, setMenuOpen);
  const balance = session?.wallet?.balance ?? 0;
  const username = session?.user?.piUsername ?? '';

  // DECISION: until the feed search exists (M3), the search box searches the category catalog.
  const onSearch = (e) => {
    e.preventDefault();
    navigate(`/categories?q=${encodeURIComponent(q.trim())}`);
  };

  return (
    <header className="sticky top-0 z-30 bg-card shadow-card dark:shadow-none dark:ring-1 dark:ring-line">
      <div className="flex h-14 items-center gap-2 px-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-2 lg:w-[320px] lg:shrink-0">
          <Logo to="/home" />
          <form onSubmit={onSearch} className="hidden min-w-0 max-w-60 flex-1 md:block" role="search">
            <label className="relative block">
              <span className="sr-only">{t('nav.search')}</span>
              <Search
                className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted"
                aria-hidden
              />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={t('nav.searchPlaceholder')}
                className="h-10 w-full rounded-full bg-subtle ps-9 pe-3 text-sm placeholder:text-muted"
              />
            </label>
          </form>
        </div>

        {/* Main tabs in the middle (desktop); phones use the bottom tabs. */}
        <nav aria-label={t('nav.mainNav')} className="hidden h-full flex-1 justify-center lg:flex">
          <ul className="flex h-full w-full max-w-[680px]">
            {TAB_ITEMS.map(({ to, icon: TabIcon, label }) => (
              <li key={to} className="h-full flex-1">
                <NavLink
                  to={to}
                  aria-label={t(label)}
                  title={t(label)}
                  className={({ isActive }) =>
                    `flex h-full items-center justify-center border-b-[3px] pt-[3px] ${
                      isActive
                        ? 'border-brand-700 text-brand-700 dark:border-brand-200 dark:text-brand-200'
                        : 'border-transparent text-muted hover:[&>span]:bg-hover'
                    }`
                  }
                >
                  <span className="flex h-12 w-full max-w-28 items-center justify-center rounded-lg">
                    <TabIcon className="size-6" aria-hidden />
                  </span>
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>

        <div className="ms-auto flex items-center gap-2 lg:ms-0 lg:w-[320px] lg:shrink-0 lg:justify-end">
          <Link
            to="/wallet"
            className="inline-flex h-10 items-center gap-1.5 rounded-full bg-amber-50 px-3 text-sm font-semibold text-amber-900 hover:bg-amber-100 dark:bg-amber-950/40 dark:text-amber-200"
            aria-label={t('nav.points', { count: balance })}
          >
            <Coins className="size-4" aria-hidden />
            {balance.toLocaleString(i18n.language)}
          </Link>

          <ReminderBell />

          <ThemeToggle />

          <div className="relative" ref={menuRef}>
            <button
              onClick={() => setMenuOpen((v) => !v)}
              className="inline-flex size-10 items-center justify-center rounded-full bg-brand-100 font-bold text-brand-800 transition hover:brightness-95 dark:bg-brand-800/40 dark:text-brand-100"
              aria-label={t('nav.profile')}
              aria-expanded={menuOpen}
              aria-haspopup="menu"
            >
              {username.slice(0, 1).toUpperCase() || <UserRound className="size-5" />}
            </button>
            {menuOpen && (
              <div role="menu" className={`absolute end-0 mt-2 w-72 ${MENU_PANEL}`}>
                <p className="truncate px-3 py-2 text-sm font-semibold">@{username}</p>
                <div className="px-3 py-2">
                  <LanguageSwitcher
                    className="w-full [&_select]:w-full"
                    onChange={(lang) => endpoints.setLanguage(lang).catch(() => {})}
                  />
                </div>
                <Link
                  role="menuitem"
                  to="/privacy"
                  onClick={() => setMenuOpen(false)}
                  className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm hover:bg-hover"
                >
                  <ShieldCheck className="size-4" aria-hidden /> {t('nav.privacy')}
                </Link>
                {['reviewer', 'moderator', 'admin', 'super_admin'].includes(session?.user?.role) && (
                  <Link
                    role="menuitem"
                    to="/admin"
                    onClick={() => setMenuOpen(false)}
                    className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm hover:bg-hover"
                  >
                    <LayoutDashboard className="size-4" aria-hidden /> {t('nav.admin')}
                  </Link>
                )}
                <button
                  role="menuitem"
                  onClick={() => {
                    signOut();
                    navigate('/');
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-sm hover:bg-hover"
                >
                  <LogOut className="size-4" aria-hidden /> {t('nav.signOut')}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
