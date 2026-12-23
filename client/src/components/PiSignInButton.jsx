import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Button } from './ui/Button.jsx';
import { OpenInPiBrowserPanel } from './OpenInPiBrowserPanel.jsx';
import { useAuth } from '../lib/auth.jsx';
import { canUsePi, inFrame, isPiBrowser } from '../pi/piSdk.js';

/**
 * `compact` (top bar): one line, never squeezed; phones get the short label ("Sign in"), wider screens the
 * full one ("Sign in with Pi").
 */
export function PiSignInButton({ size = 'md', className = '', redirectTo, compact = false }) {
  const { t } = useTranslation();
  const { signInWithPi } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [detail, setDetail] = useState(null);
  const [showPanel, setShowPanel] = useState(false);

  const onClick = async () => {
    setError(null);
    setDetail(null);
    if (!canUsePi()) {
      setShowPanel(true);
      return;
    }
    setBusy(true);
    try {
      const me = await signInWithPi();
      // Every page but the landing feed needs sign-in: go back to the page the visitor tried to open.
      const from = redirectTo ?? location.state?.from;
      const back = typeof from === 'string' && from.startsWith('/') && from !== '/' ? from : '/home';
      navigate(me.onboardingRequired ? '/onboarding' : back);
    } catch (err) {
      // Only the SDK's own error means "not in the Pi Browser"; a server error with the same code
      // (Pi API unreachable) has an HTTP status and is a normal "try again" failure. An SDK failure in a
      // normal browser tab (not the Pi Browser, not the Pi sandbox frame) also means "open the Pi Browser":
      // a build made with VITE_PI_SANDBOX=true lets such tabs try the SDK, which can never finish there.
      const normalTab = !isPiBrowser() && !inFrame();
      if (!err?.status && (err?.code === 'PI_UNAVAILABLE' || normalTab)) setShowPanel(true);
      else {
        setError(t('pi.signInFailed'));
        // Pi's / the server's own words, small under the message, so a failed sign-in can be traced.
        setDetail(String(err?.message ?? err?.code ?? '').slice(0, 200) || null);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button
        size={size}
        className={`${compact ? 'shrink-0 whitespace-nowrap' : 'max-w-full'} ${className}`}
        onClick={onClick}
        loading={busy}
        aria-label={compact ? t('landing.signIn') : undefined}
      >
        <span aria-hidden className="text-lg leading-none">
          π
        </span>
        {/* Compact keeps its width while busy (the spinner shows it is working). */}
        {compact ? (
          <>
            <span className="sm:hidden">{t('landing.signInShort')}</span>
            <span className="hidden sm:inline">{busy ? t('pi.signingIn') : t('landing.signIn')}</span>
          </>
        ) : busy ? (
          t('pi.signingIn')
        ) : (
          t('landing.signIn')
        )}
      </Button>
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">
          {error}
          {detail && <span className="mt-1 block text-xs opacity-80">{detail}</span>}
        </p>
      )}
      <OpenInPiBrowserPanel open={showPanel} onClose={() => setShowPanel(false)} />
    </>
  );
}
