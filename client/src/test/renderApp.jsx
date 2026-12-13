import { render } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '../lib/i18n.js';
import { ThemeProvider } from '../lib/theme.jsx';
import { AuthProvider } from '../lib/auth.jsx';
import { TopUpProvider } from '../lib/topup.jsx';

/** Render a page with all providers. `routes` lets tests assert on navigation targets. */
export function renderWithProviders(ui, { path = '/', routePath, routes = {} } = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <ThemeProvider>
          <AuthProvider>
            <TopUpProvider>
              <Routes>
                <Route path={routePath ?? path.split('?')[0]} element={ui} />
                {Object.entries(routes).map(([p, el]) => (
                  <Route key={p} path={p} element={el} />
                ))}
              </Routes>
            </TopUpProvider>
          </AuthProvider>
        </ThemeProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

/** Mock fetch by URL substring → JSON body (or { status, body }). */
export function mockFetch(map) {
  const fn = vi.fn(async (url, init) => {
    const key = Object.keys(map).find((k) => String(url).includes(k));
    if (!key) return new Response(JSON.stringify({ error: { code: 'NOT_FOUND' } }), { status: 404 });
    let v = map[key];
    if (typeof v === 'function') v = v(url, init);
    const { status = 200, body = v } = v && v.__status ? { status: v.__status, body: v.body } : {};
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}
