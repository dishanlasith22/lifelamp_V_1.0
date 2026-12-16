import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { endpoints } from '../api/endpoints.js';
import { tokenStore } from '../api/client.js';
import { flushIncompletePayments, piAuthenticate } from '../pi/piSdk.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const qc = useQueryClient();
  const { i18n } = useTranslation();
  const [token, setToken] = useState(() => tokenStore.get());

  const session = useQuery({
    queryKey: ['me'],
    queryFn: endpoints.me,
    enabled: Boolean(token),
    staleTime: 60_000,
    retry: (count, err) => err?.status !== 401 && count < 2,
  });

  // Server says the token is no longer valid → back to signed-out state.
  useEffect(() => {
    const onUnauthorized = () => {
      setToken(null);
      qc.removeQueries({ queryKey: ['me'] });
    };
    window.addEventListener('ll:unauthorized', onUnauthorized);
    return () => window.removeEventListener('ll:unauthorized', onUnauthorized);
  }, [qc]);

  // Keep the UI language in sync with the profile.
  const preferred = session.data?.user?.preferredLanguage;
  useEffect(() => {
    if (preferred && preferred !== i18n.language && !session.data?.onboardingRequired) {
      i18n.changeLanguage(preferred);
    }
  }, [preferred, i18n, session.data?.onboardingRequired]);

  const startSession = useCallback(
    (result) => {
      tokenStore.set(result.token);
      setToken(result.token);
      const { token: _t, isNew: _n, dev: _d, ...me } = result;
      qc.setQueryData(['me'], me);
      return me;
    },
    [qc],
  );

  const signInWithPi = useCallback(async () => {
    const { accessToken } = await piAuthenticate();
    // One retry when our server or the Pi API had a short hiccup (network error / 5xx); the same
    // access token is still valid. 4xx (token refused) is not retried.
    let result;
    try {
      result = await endpoints.authPi(accessToken);
    } catch (err) {
      if (err?.status && err.status < 500) throw err;
      await new Promise((r) => setTimeout(r, 1_000));
      result = await endpoints.authPi(accessToken);
    }
    const me = startSession(result);
    flushIncompletePayments();
    return me;
  }, [startSession]);

  const devSignIn = useCallback(
    async (username) => startSession(await endpoints.authDev(username)),
    [startSession],
  );

  const signOut = useCallback(() => {
    tokenStore.set(null);
    setToken(null);
    qc.clear();
  }, [qc]);

  const value = useMemo(
    () => ({
      token,
      isSignedIn: Boolean(token),
      session: session.data,
      sessionLoading: Boolean(token) && session.isPending,
      sessionError: session.error,
      refetchSession: session.refetch,
      signInWithPi,
      devSignIn,
      signOut,
    }),
    [
      token,
      session.data,
      session.isPending,
      session.error,
      session.refetch,
      signInWithPi,
      devSignIn,
      signOut,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
