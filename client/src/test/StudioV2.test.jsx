import { fireEvent, screen, within } from '@testing-library/react';
import AdminApp from '../admin/AdminApp.jsx';
import { renderWithProviders, mockFetch } from './renderApp.jsx';

// Content studio v2: Generate (catalog titles), job progress + controls, Summary.
const session = {
  user: { id: 'u1', piUsername: 'boss', role: 'admin', status: 'active' },
  onboardingRequired: false,
  wallet: { balance: 0 },
};
const costs = { windows: { today: {}, month: {}, last30: {} }, unpriced_models: [] };
const CAT = '11111111-1111-4111-8111-111111111111';
const SUB = '22222222-2222-4222-8222-222222222222';
const options = {
  models: [
    { id: 'gemini-flash', priced: true },
    { id: 'gemini-flash-lite', priced: true },
  ],
  defaultModels: { generate: 'gemini-flash-lite', translate: 'gemini-flash-lite' },
  languages: [{ code: 'si', name: 'Sinhala', native: 'සිංහල' }],
  categories: [{ id: CAT, code: '01', name_en: 'Universe and Space', titles: 766, done: 3 }],
  maxJobItems: 2000,
};
const titles = {
  titles: [1, 2, 3, 4].map((i) => ({
    id: `t${i}`,
    title: `Title ${i}`,
    key: `1.1-00${i}`,
    format: 'facts-list',
    status: i === 4 ? 'failed' : 'pending',
    error: i === 4 ? 'Gemini error 503' : null,
    sub_code: '1.1',
    sort_order: i,
  })),
  truncated: false,
};
const running = {
  id: 'j9',
  type: 'generate',
  status: 'running',
  model: 'gemini-flash-lite',
  concurrency: 5,
  total: 150,
  done: 30,
  created_count: 28,
  skipped_count: 0,
  failed_count: 2,
  current_item: 'What Was the Big Bang?',
  est_cost_usd: 0.3,
  cost_usd: 0.06,
  input_tokens: 30000,
  output_tokens: 20000,
  run_started_at: new Date(Date.now() - 300_000).toISOString(),
  run_base_done: 0,
  created_at: '2026-12-15T10:00:00Z',
};

describe('Content studio v2', () => {
  beforeEach(() => localStorage.setItem('ll_token', 'test-token'));

  it('Generate: category → sub categories → select first N → estimate → start a job', async () => {
    const fetchFn = mockFetch({
      '/admin/studio/costs': costs,
      '/admin/studio/v2/options': options,
      [`/admin/studio/v2/categories/${CAT}/subcategories`]: {
        subcategories: [
          {
            id: SUB,
            code: '1.1',
            name_en: 'Big Bang',
            titles: 32,
            done: 0,
            pending: 31,
            queued: 0,
            failed: 1,
            sensitive: false,
          },
        ],
      },
      '/admin/studio/v2/titles': titles,
      '/admin/studio/v2/estimate': {
        perItemUsd: 0.002,
        totalUsd: 0.004,
        avgTokens: { input: 1600, output: 1100 },
        fromHistory: 0,
        minutes: 1,
      },
      '/admin/studio/v2/jobs': (url, init) =>
        init?.method === 'POST' ? { jobId: 'j1', total: 2, skipped: 0 } : { jobs: [] },
      '/me': session,
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderWithProviders(<AdminApp />, { path: '/admin/studio', routePath: '/admin/*' });

    fireEvent.change(await screen.findByRole('combobox', { name: 'Category' }), { target: { value: CAT } });
    fireEvent.click(await screen.findByRole('checkbox', { name: 'All sub categories' }));
    expect(await screen.findByText('Title 1')).toBeInTheDocument();
    expect(screen.getByText(/Gemini error 503/)).toBeInTheDocument();

    fireEvent.change(screen.getByRole('spinbutton', { name: 'Select first' }), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Select first 2' }));
    expect(screen.getByText('2 of 4 selected')).toBeInTheDocument();
    expect(await screen.findByText(/est\. \$0\.004/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Generate 2 articles' }));
    await vi.waitFor(() => {
      const post = fetchFn.mock.calls.find(
        ([u, i]) => String(u).includes('/studio/v2/jobs') && i?.method === 'POST',
      );
      expect(post).toBeTruthy();
      expect(JSON.parse(post[1].body)).toMatchObject({
        type: 'generate',
        titleIds: ['t1', 't2'],
        model: 'gemini-flash-lite',
        concurrency: 2,
        wordsMin: 150,
        wordsMax: 300,
      });
    });
  });

  it('adds titles to a sub category (one per line) and selects the new ones', async () => {
    const fetchFn = mockFetch({
      '/admin/studio/costs': costs,
      '/admin/studio/v2/options': options,
      [`/admin/studio/v2/subcategories/${SUB}/titles`]: { added: 2, skipped: 0, titleIds: ['t1', 't2'] },
      [`/admin/studio/v2/categories/${CAT}/subcategories`]: {
        subcategories: [
          { id: SUB, code: '1.26', name_en: 'Sleep', titles: 0, done: 0, pending: 0, queued: 0, failed: 0 },
        ],
      },
      '/admin/studio/v2/titles': titles,
      '/admin/studio/v2/estimate': {
        perItemUsd: 0.002,
        totalUsd: 0.004,
        avgTokens: { input: 1600, output: 1100 },
        fromHistory: 0,
        minutes: 1,
      },
      '/admin/studio/v2/jobs': { jobs: [] },
      '/me': session,
    });
    renderWithProviders(<AdminApp />, { path: '/admin/studio', routePath: '/admin/*' });
    fireEvent.change(await screen.findByRole('combobox', { name: 'Category' }), { target: { value: CAT } });
    fireEvent.click(await screen.findByRole('button', { name: 'Add titles to 1.26 Sleep' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Titles (one per line)'), {
      target: { value: 'Title 1\n\n  Title 2  \n' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add 2 titles' }));
    await vi.waitFor(() => {
      const post = fetchFn.mock.calls.find(([u, i]) => String(u).includes('/titles') && i?.method === 'POST');
      expect(JSON.parse(post[1].body)).toEqual({ titles: ['Title 1', 'Title 2'] });
    });
    // The dialog closes, the sub category is ticked and the new titles are selected.
    expect(await screen.findByText('2 of 4 selected')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows live progress with ETA and lets the admin pause a job', async () => {
    const fetchFn = mockFetch({
      '/admin/studio/costs': costs,
      '/admin/studio/v2/options': options,
      '/admin/studio/v2/jobs/j9/pause': { ...running, status: 'paused' },
      '/admin/studio/v2/jobs': { jobs: [running] },
      '/me': session,
    });
    renderWithProviders(<AdminApp />, { path: '/admin/studio', routePath: '/admin/*' });
    const bar = await screen.findByRole('progressbar');
    expect(bar).toHaveAttribute('aria-valuenow', '30');
    expect(bar).toHaveAttribute('aria-valuemax', '150');
    expect(screen.getByText(/30 \/ 150 \(20%\) · saved 28 · skipped 0 · failed 2/)).toBeInTheDocument();
    expect(screen.getByText(/about 20 min left/)).toBeInTheDocument();
    expect(screen.getByText('Now: What Was the Big Bang?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    await vi.waitFor(() =>
      expect(
        fetchFn.mock.calls.some(([u, i]) => String(u).includes('/jobs/j9/pause') && i?.method === 'POST'),
      ).toBe(true),
    );
  });

  it('Summary: totals, categories and the language matrix', async () => {
    mockFetch({
      '/admin/studio/costs': costs,
      '/admin/studio/v2/dashboard': {
        totals: {
          titles: 44722,
          done: 150,
          pending: 44560,
          queued: 0,
          failed: 12,
          articles: 150,
          published: 140,
          drafts: 10,
          tokens_in: 1000,
          tokens_out: 2000,
          cost_usd: 0.3,
          languages: [{ code: 'si', name: 'Sinhala', native: 'සිංහල', published: 75, drafts: 0, total: 75 }],
        },
        categories: [
          {
            id: CAT,
            code: '01',
            name_en: 'Universe and Space',
            titles: 766,
            done: 150,
            failed: 12,
            translations: { si: 75 },
          },
        ],
        jobs: [],
      },
      '/admin/studio/v2/jobs': { jobs: [] },
      '/admin/studio/v2/options': options,
      '/me': session,
    });
    renderWithProviders(<AdminApp />, { path: '/admin/studio', routePath: '/admin/*' });
    fireEvent.click(await screen.findByRole('tab', { name: 'Summary' }));
    expect(await screen.findByText('44,722')).toBeInTheDocument();
    const row = screen.getByRole('button', { name: /01 Universe and Space/ }).closest('tr');
    expect(within(row).getByText('20%')).toBeInTheDocument();
    expect(within(row).getByText('si 75')).toBeInTheDocument();
    expect(screen.getByText('50%')).toBeInTheDocument(); // si: 75 of 150 English articles
  });
});
