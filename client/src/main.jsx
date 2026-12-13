import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import './index.css';
import { i18nReady } from './lib/i18n.js';
import { ThemeProvider } from './lib/theme.jsx';
import { AuthProvider } from './lib/auth.jsx';
import { TopUpProvider } from './lib/topup.jsx';
import { initPi } from './pi/piSdk.js';
import App from './App.jsx';

initPi();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (count, err) => ((err?.status ?? 0) >= 500 || err?.status === 0 ? count < 2 : false),
      refetchOnWindowFocus: false,
    },
  },
});

const render = () =>
  createRoot(document.getElementById('root')).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <ThemeProvider>
            <AuthProvider>
              <TopUpProvider>
                <App />
              </TopUpProvider>
            </AuthProvider>
          </ThemeProvider>
        </BrowserRouter>
      </QueryClientProvider>
    </StrictMode>,
  );

// Render after the user's language is loaded; if that fails, English (bundled) is used.
i18nReady.finally(render);
