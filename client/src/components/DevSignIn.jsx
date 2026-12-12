import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Wrench } from 'lucide-react';
import { useAuth } from '../lib/auth.jsx';
import { Button } from './ui/Button.jsx';

/**
 * Development-only mock Pi login (CLAUDE.md M1). Rendered only when Vite runs in dev mode with the
 * Pi sandbox on; `import.meta.env.DEV` is false in production builds so this is tree-shaken away.
 * The server route /api/auth/dev also does not exist outside development + sandbox.
 */
const DEV_LOGIN = import.meta.env.DEV && import.meta.env.VITE_PI_SANDBOX === 'true';

function DevSignInPanel() {
  const { t } = useTranslation();
  const { devSignIn } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState('dev_pioneer');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const me = await devSignIn(username);
      navigate(me.onboardingRequired ? '/onboarding' : '/home');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={submit}
      className="rounded-2xl border border-dashed border-amber-400 bg-amber-50 p-4 text-start dark:bg-amber-950/30"
    >
      <p className="flex items-center gap-2 font-semibold text-amber-900 dark:text-amber-200">
        <Wrench className="size-4" aria-hidden /> {t('pi.devTitle')}
      </p>
      <p className="mb-3 text-sm text-amber-900/80 dark:text-amber-200/80">{t('pi.devBody')}</p>
      <div className="flex gap-2">
        <label className="flex-1">
          <span className="sr-only">{t('pi.devUsername')}</span>
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            pattern="[a-zA-Z0-9_]{3,30}"
            className="h-10 w-full rounded-xl border border-line bg-card px-3 text-sm"
          />
        </label>
        <Button size="sm" type="submit" loading={busy} className="h-10">
          {t('pi.devSignIn')}
        </Button>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-700">
          {error}
        </p>
      )}
    </form>
  );
}

// Constant-folded to a no-op in production builds, so the panel code is removed from the bundle.
export const DevSignIn = DEV_LOGIN ? DevSignInPanel : () => null;
