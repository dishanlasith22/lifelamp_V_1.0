import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Lock } from 'lucide-react';
import { Modal } from '../ui/Modal.jsx';
import { PiSignInButton } from '../PiSignInButton.jsx';

/**
 * Guest mode of the app layout (Dec 2026 decision): the landing page looks exactly like the signed-in app,
 * with the article feed as Home. Every other tab, menu item or button asks for Pi sign-in first, then opens
 * the page that was tapped. null = signed in (normal links).
 */
const GuestContext = createContext(null);
export const useGuest = () => useContext(GuestContext);

export function GuestProvider({ children }) {
  const [target, setTarget] = useState(null);
  // Phones: while the landing hero's big sign-in button is on screen, the top bar leaves its own out (one
  // sign-in button at a time). True at first because the hero is at the top of the page.
  const [heroSignInVisible, setHeroSignInVisible] = useState(true);
  const askSignIn = useCallback((to = '/home') => setTarget(to), []);
  const value = useMemo(
    () => ({ askSignIn, heroSignInVisible, setHeroSignInVisible }),
    [askSignIn, heroSignInVisible],
  );
  return (
    <GuestContext.Provider value={value}>
      {children}
      <SignInRequiredModal target={target} onClose={() => setTarget(null)} />
    </GuestContext.Provider>
  );
}

function SignInRequiredModal({ target, onClose }) {
  const { t } = useTranslation();
  return (
    <Modal open={Boolean(target)} onClose={onClose} title={t('guest.title')}>
      <div className="space-y-4 text-center">
        <Lock className="mx-auto size-8 text-brand-700 dark:text-brand-200" aria-hidden />
        <p>{t('guest.body')}</p>
        <p className="text-xs text-muted">{t('landing.privacyNote')}</p>
        <PiSignInButton size="lg" className="w-full" redirectTo={target ?? '/home'} />
      </div>
    </Modal>
  );
}

/**
 * A NavLink that works in both modes. Signed in: a normal link. Guest: Home points at the landing feed (/),
 * anything else is a button that asks for sign-in. `className` / `children` may be functions of { isActive }.
 */
export function AppLink({ to, className, children, end, ...rest }) {
  const guest = useGuest();
  if (!guest) {
    return (
      <NavLink to={to} className={className} end={end} {...rest}>
        {children}
      </NavLink>
    );
  }
  if (to === '/home') {
    return (
      <NavLink to="/" end className={className} {...rest}>
        {children}
      </NavLink>
    );
  }
  const resolve = (v) => (typeof v === 'function' ? v({ isActive: false }) : v);
  return (
    <button
      type="button"
      onClick={() => guest.askSignIn(to)}
      className={`${resolve(className) ?? ''} w-full text-start`}
      {...rest}
    >
      {resolve(children)}
    </button>
  );
}
