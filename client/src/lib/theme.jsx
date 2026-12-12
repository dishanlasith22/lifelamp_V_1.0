import { createContext, useCallback, useContext, useEffect, useState } from 'react';

const ThemeContext = createContext(null);
const KEY = 'll_theme';
const media = () => window.matchMedia?.('(prefers-color-scheme: dark)');

function apply(mode) {
  const dark = mode === 'dark' || (mode === 'system' && media()?.matches);
  document.documentElement.classList.toggle('dark', Boolean(dark));
}

export function ThemeProvider({ children }) {
  const [mode, setModeState] = useState(() => {
    try {
      return localStorage.getItem(KEY) || 'system';
    } catch {
      return 'system';
    }
  });

  useEffect(() => {
    apply(mode);
    if (mode !== 'system') return undefined;
    const m = media();
    const onChange = () => apply('system');
    m?.addEventListener?.('change', onChange);
    return () => m?.removeEventListener?.('change', onChange);
  }, [mode]);

  const setMode = useCallback((m) => {
    setModeState(m);
    try {
      localStorage.setItem(KEY, m);
    } catch {
      /* ignore */
    }
  }, []);

  return <ThemeContext.Provider value={{ mode, setMode }}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);
