import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Coins,
  LayoutDashboard,
  LogOut,
  Megaphone,
  ScanLine,
  Search,
  ShieldCheck,
  Sparkles,
  UserRound,
} from 'lucide-react';
import { ReminderBell } from '../ReminderBell.jsx';
import { PolicyLinks } from '../Footer.jsx';
import { Logo } from '../Logo.jsx';
import { ThemeToggle } from '../ThemeToggle.jsx';
import { CompactLanguageButton, LanguageSwitcher } from '../LanguageSwitcher.jsx';
import { useAuth } from '../../lib/auth.jsx';
import { HEADER_ICON_BUTTON, MENU_PANEL } from '../ui/iconButton.js';
import { TAB_ITEMS } from './navItems.js';
import { MobileTabs } from './MobileTabs.jsx';
import { AppLink, useGuest } from './guest.jsx';
import { PiSignInButton } from '../PiSignInButton.jsx';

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
  const { session, signOut, changeLanguage } = useAuth();
  const navigate = useNavigate();
  const guest = useGuest();
  const [q, setQ] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false); // phones: the search box hides behind an icon
  const menuRef = useOutsideClose(menuOpen, setMenuOpen);
  const mobileInput = useRef(null);
  // Opening the phone search (a tap on the search icon) moves the cursor into the box.
  useEffect(() => {
    if (searchOpen) mobileInput.current?.focus();
  }, [searchOpen]);
  const balance = session?.wallet?.balance ?? 0;
  const username = session?.user?.piUsername ?? '';

  // DECISION: until the feed search exists (M3), the search box searches the category catalog.
  const onSearch = (e) => {
    e.preventDefault();
    setSearchOpen(false);
    if (guest) {
      guest.askSignIn(`/categories?q=${encodeURIComponent(q.trim())}`);
      return;
    }
    navigate(`/categories?q=${encodeURIComponent(q.trim())}`);
  };

  const searchBox = (mobile) => (
    <form
      onSubmit={onSearch}
      className={mobile ? 'px-3 pb-2.5 md:hidden' : 'hidden min-w-0 max-w-60 flex-1 md:block'}
      role="search"
    >
      <label className="relative block">
        <span className="sr-only">{t('nav.search')}</span>
        <Search
          className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-navy-tab"
          aria-hidden
        />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t('nav.searchPlaceholder')}
          ref={mobile ? mobileInput : undefined}
          className="h-10 w-full rounded-full bg-white/12 ps-9 pe-3 text-sm text-white placeholder:text-navy-tab"
        />
      </label>
    </form>
  );

  return (
    <header className="sticky top-0 z-30 shadow-card">
      <div className="on-navy bg-navy text-white">
        <div className="flex h-13 items-center gap-1.5 px-3 py-2.5 sm:h-16 sm:gap-2 sm:px-4">
          <div className="flex min-w-0 items-center gap-3 lg:w-[320px] lg:shrink-0">
            {/* Visitors' phones: the icon only, so the language, theme and sign-in buttons fit at 320px. */}
            <Logo to={guest ? '/' : '/home'} onDark wordmarkClassName={guest ? 'max-sm:hidden' : undefined} />
            {searchBox(false)}
          </div>

          {/* Main tabs in the middle (desktop); phones use the row under this bar. */}
          <nav
            aria-label={t('nav.mainNav')}
            className="hidden h-full flex-1 justify-center self-stretch lg:flex"
          >
            <ul className="-my-2.5 flex h-16 w-full max-w-[680px]">
              {TAB_ITEMS.map(({ to, icon: TabIcon, label }) => (
                <li key={to} className="h-full flex-1">
                  <AppLink
                    to={to}
                    aria-label={t(label)}
                    title={t(label)}
                    className={({ isActive }) =>
                      `flex h-full items-center justify-center border-b-[3px] pt-[3px] ${
                        isActive
                          ? 'border-gold text-gold'
                          : 'border-transparent text-navy-tab hover:[&>span]:bg-white/10'
                      }`
                    }
                  >
                    <span className="flex h-12 w-full max-w-28 items-center justify-center rounded-lg">
                      <TabIcon className="size-6" aria-hidden />
                    </span>
                  </AppLink>
                </li>
              ))}
            </ul>
          </nav>

          <div className="ms-auto flex items-center gap-1.5 sm:gap-2 lg:ms-0 lg:w-[320px] lg:shrink-0 lg:justify-end">
            <button
              type="button"
              onClick={() => setSearchOpen((v) => !v)}
              // Visitors under 360px: while the top bar shows its sign-in button there is no room for the
              // search icon too; for visitors search only asks for sign-in, which that button already does.
              className={`${HEADER_ICON_BUTTON} md:hidden ${
                guest && !guest.heroSignInVisible ? 'max-[359px]:hidden' : ''
              }`}
              aria-label={t('nav.search')}
              aria-expanded={searchOpen}
            >
              <Search className="size-5" aria-hidden />
            </button>

            {guest ? (
              <>
                {/* Phones: a 32px language icon with a 44px high tap area (same list); wider screens: the full selector. */}
                <CompactLanguageButton
                  className="sm:hidden"
                  buttonClassName="size-8! bg-white/10 text-navy-soft hover:bg-white/20 [&>select]:-inset-y-1.5! [&>select]:h-11! [&>svg]:size-4.5"
                  onChange={changeLanguage}
                />
                <LanguageSwitcher className="hidden sm:inline-flex" onChange={changeLanguage} />
                <ThemeToggle buttonClassName={HEADER_ICON_BUTTON} />
                {/* Phones: hidden while the hero's sign-in button is on screen, shown again after scrolling. */}
                <PiSignInButton
                  size="sm"
                  compact
                  className={`max-sm:h-8! bg-gold! text-navy! hover:brightness-105 ${
                    guest.heroSignInVisible ? 'max-sm:hidden' : ''
                  }`}
                  redirectTo="/home"
                />
              </>
            ) : (
              <>
                <Link
                  to="/wallet"
                  className="inline-flex h-8 items-center gap-1 rounded-full bg-accent px-2.5 text-[13px] font-bold text-white hover:brightness-105 sm:h-10 sm:gap-1.5 sm:px-3 sm:text-sm"
                  aria-label={t('nav.points', { count: balance })}
                >
                  <Coins className="size-4" aria-hidden />
                  {balance.toLocaleString(i18n.language)}
                </Link>

                <ReminderBell buttonClassName={HEADER_ICON_BUTTON} />

                {/* Phones: the theme switch moves into the profile menu to leave room. */}
                <span className="hidden sm:inline-flex">
                  <ThemeToggle buttonClassName={HEADER_ICON_BUTTON} />
                </span>

                <div className="relative" ref={menuRef}>
                  <button
                    onClick={() => setMenuOpen((v) => !v)}
                    className="inline-flex size-8 items-center justify-center rounded-full bg-gold text-sm font-bold text-navy transition sm:text-base hover:brightness-105 sm:size-10"
                    aria-label={t('nav.profile')}
                    aria-expanded={menuOpen}
                    aria-haspopup="menu"
                  >
                    {username.slice(0, 1).toUpperCase() || <UserRound className="size-5" />}
                  </button>
                  {menuOpen && (
                    <div
                      role="menu"
                      className={`absolute end-0 mt-2 w-72 max-w-[calc(100vw-1.5rem)] ${MENU_PANEL}`}
                    >
                      <p className="truncate px-3 py-2 text-sm font-semibold">@{username}</p>
                      <div className="px-3 py-2">
                        <LanguageSwitcher className="w-full [&_select]:w-full" onChange={changeLanguage} />
                      </div>
                      <div className="sm:hidden">
                        <ThemeToggle
                          withLabel
                          buttonClassName="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-sm hover:bg-hover"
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
                      <Link
                        role="menuitem"
                        to="/ads"
                        onClick={() => setMenuOpen(false)}
                        className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm hover:bg-hover lg:hidden"
                      >
                        <Megaphone className="size-4" aria-hidden /> {t('nav.ads')}
                      </Link>
                      {session?.features?.stars && (
                        <Link
                          role="menuitem"
                          to="/stars"
                          onClick={() => setMenuOpen(false)}
                          className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm hover:bg-hover lg:hidden"
                        >
                          <Sparkles className="size-4" aria-hidden /> {t('nav.stars')}
                        </Link>
                      )}
                      {session?.features?.stars && (
                        <Link
                          role="menuitem"
                          to="/qr"
                          onClick={() => setMenuOpen(false)}
                          className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm hover:bg-hover"
                        >
                          <ScanLine className="size-4" aria-hidden /> {t('nav.readQr')}
                        </Link>
                      )}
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
                      <PolicyLinks
                        className="mt-1 border-t border-line px-3 pt-1"
                        onNavigate={() => setMenuOpen(false)}
                      />
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
        {searchOpen && searchBox(true)}
      </div>
      <MobileTabs />
    </header>
  );
}
