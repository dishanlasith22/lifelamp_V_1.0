import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { endpoints } from '../api/endpoints.js';
import { tokenStore } from '../api/client.js';
import { flushIncompletePayments, piAuthenticate } from '../pi/piSdk.js';

const AuthContext = createContext(null);

/** GET /me; once a day it brings a fresh token, which keeps an active user signed in. */
async function fetchMe() {
  const before = tokenStore.get();
  const { token: fresh, ...me } = await endpoints.me();
  // Not after a sign-out (or another sign-in) that happened meanwhile.
  if (fresh && before && tokenStore.get() === before) tokenStore.set(fresh);
  return me;
}

export function AuthProvider({ children }) {
  const qc = useQueryClient();
  const { i18n } = useTranslation();
  const [token, setToken] = useState(() => tokenStore.get());

  const session = useQuery({
    queryKey: ['me'],
    queryFn: fetchMe,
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
    let { accessToken } = await piAuthenticate();
    // One more try when our server or the Pi API had a hiccup (network error / 5xx), or Pi refused the brand-new
    // token (401): then ask the SDK for a fresh token first. This is what the 2nd and 3rd tap used to do.
    let result;
    try {
      result = await endpoints.authPi(accessToken);
    } catch (err) {
      const refused = err?.status === 401 && err?.code === 'PI_TOKEN_INVALID';
      if (err?.status && err.status < 500 && !refused) throw err;
      await new Promise((r) => setTimeout(r, 1_000));
      if (refused) ({ accessToken } = await piAuthenticate());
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

  /**
   * Language switch from the menu. The cached profile is updated first, so the profile→UI sync above
   * never flips the UI back to the old language; then the server is told, and every other query is
   * refetched so the feed, lists and labels come back in the new language at once.
   */
  const changeLanguage = useCallback(
    async (lang) => {
      const setPreferred = (l) =>
        qc.setQueryData(['me'], (d) => (d?.user ? { ...d, user: { ...d.user, preferredLanguage: l } } : d));
      const before = qc.getQueryData(['me'])?.user?.preferredLanguage;
      setPreferred(lang);
      await i18n.changeLanguage(lang);
      if (!token) return;
      try {
        const s = await endpoints.setLanguage(lang);
        if (s?.user) {
          const { token: _t, isNew: _n, dev: _d, ...me } = s;
          qc.setQueryData(['me'], me);
        }
      } catch {
        if (before) setPreferred(before);
        return;
      }
      await qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'me' });
    },
    [qc, i18n, token],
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
      changeLanguage,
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
      changeLanguage,
      signOut,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
