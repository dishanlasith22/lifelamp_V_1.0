import { Logo } from './Logo.jsx';
import { LanguageSwitcher } from './LanguageSwitcher.jsx';
import { ThemeToggle } from './ThemeToggle.jsx';
import { PiSignInButton } from './PiSignInButton.jsx';

export function PublicHeader({ showSignIn = true }) {
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-cream dark:border-transparent dark:bg-card dark:ring-1 dark:ring-line">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-2 px-4">
        <Logo />
        <div className="ms-auto flex items-center gap-1 sm:gap-2">
          <LanguageSwitcher className="hidden sm:inline-flex" />
          <ThemeToggle />
          {showSignIn && (
            <div className="hidden sm:block">
              <PiSignInButton size="sm" />
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
