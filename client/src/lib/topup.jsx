import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { PiTopUpModal } from '../components/PiTopUpModal.jsx';

const TopUpContext = createContext({ openTopUp: () => {} });

/** Lets any screen open the top-up modal (e.g. after a 402 INSUFFICIENT_POINTS). */
export function TopUpProvider({ children }) {
  const [state, setState] = useState(null);
  const openTopUp = useCallback((opts = {}) => setState({ needed: opts.needed ?? null }), []);
  const value = useMemo(() => ({ openTopUp }), [openTopUp]);
  return (
    <TopUpContext.Provider value={value}>
      {children}
      <PiTopUpModal open={Boolean(state)} needed={state?.needed} onClose={() => setState(null)} />
    </TopUpContext.Provider>
  );
}

export const useTopUp = () => useContext(TopUpContext);
