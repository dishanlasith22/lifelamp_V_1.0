import { fireEvent, screen, within } from '@testing-library/react';
import AdminApp from '../admin/AdminApp.jsx';
import { parseCatalog } from '../admin/pages/StudioAssistant.jsx';
import { renderWithProviders, mockFetch } from './renderApp.jsx';

const session = (role) => ({
  user: { id: 'u1', piUsername: 'boss', role, status: 'active' },
  onboardingRequired: false,
  wallet: { balance: 0 },
});
const job = {
  id: 'j1',
  status: 'running',
  params: {
    language: 'en',
    translateTo: ['si'],
    lessonFrom: 1,
    lessonTo: 2,
    wordsMin: 150,
    wordsMax: 300,
    country: 'GLOBAL',
  },
  total: 40,
  done: 10,
  created_count: 6,
  translated_count: 3,
  skipped_count: 1,
  failed_count: 0,
  current_item: 'Budgeting · 18-22 · lesson 2 · en',
  est_cost_usd: 0.08,
  budget_usd: 0.12,
  cost_usd: 0.02,
  created_at: '2026-12-13T10:00:00Z',
};
const costs = {
  windows: { today: { calls: 12, cost_usd: 0.03, content_cost_usd: 0.02 }, month: {}, last30: {} },
  unpriced_models: [],
};

describe('Content studio', () => {
  beforeEach(() => localStorage.setItem('ll_token', 'test-token'));

  it('reviewers only get Article review', async () => {
    mockFetch({
      '/admin/articles': { articles: [], total: 0, pageSize: 25 },
      '/admin/options': { categories: [] },
      '/me': session('reviewer'),
    });
    renderWithProviders(<AdminApp />, { path: '/admin', routePath: '/admin/*' });
    const nav = await screen.findByRole('navigation', { name: 'Admin sections' });
    expect(
      within(nav)
        .getAllByRole('link')
        .map((l) => l.textContent.trim()),
    ).toEqual(['Article review']);
    expect(screen.queryByRole('tab', { name: 'Reviewers' })).not.toBeInTheDocument();
  });

  it('shows the bill, the no-card note and job progress', async () => {
    mockFetch({
      '/admin/studio/costs': costs,
      '/admin/studio/jobs': { jobs: [job] },
      '/admin/options': { categories: [], ageGroups: [], languages: [] },
      '/me': session('admin'),
    });
    renderWithProviders(<AdminApp />, { path: '/admin/studio', routePath: '/admin/*' });
    expect(await screen.findByText(/never asks for card numbers/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Legacy (topic × band)' }));
    fireEvent.click(await screen.findByRole('tab', { name: 'Jobs & progress' }));
    const bar = await screen.findByRole('progressbar');
    expect(bar).toHaveAttribute('aria-valuenow', '10');
    expect(bar).toHaveAttribute('aria-valuemax', '40');
    expect(screen.getByText(/10 of 40 steps/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Review these drafts' })).toHaveAttribute(
      'href',
      '/admin/articles?job=j1',
    );
  });

  it('does not crash when scrollIntoView returns a Promise (newer Chrome)', async () => {
    const orig = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = () => Promise.resolve();
    try {
      mockFetch({
        '/admin/studio/costs': costs,
        '/admin/studio/jobs': { jobs: [] },
        '/admin/options': { categories: [], ageGroups: [], languages: [] },
        '/me': session('admin'),
      });
      renderWithProviders(<AdminApp />, { path: '/admin/studio', routePath: '/admin/*' });
      expect(await screen.findByText(/never asks for card numbers/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('tab', { name: 'AI assistant' }));
      expect(await screen.findByRole('button', { name: 'Send' })).toBeInTheDocument();
    } finally {
      Element.prototype.scrollIntoView = orig;
    }
  });

  it('JSON batch: bad JSON is caught locally; a checked batch lists each request', async () => {
    const preview = {
      requests: [
        {
          index: 0,
          label: 'Money basics',
          errors: [],
          warnings: [],
          counts: { generations: 4, translations: 8, existing: 0 },
          estimatedUsd: 0.02,
        },
        {
          index: 1,
          label: 'vehicles',
          errors: ['Unknown category: vehiclez'],
          warnings: [],
          counts: null,
          estimatedUsd: null,
        },
      ],
      totals: { requests: 2, steps: 12, estimatedUsd: 0.02, errors: 1, maxSteps: 5000 },
    };
    const fetchFn = mockFetch({
      '/admin/studio/batch/preview': preview,
      '/admin/studio/costs': costs,
      '/admin/studio/jobs': { jobs: [] },
      '/admin/options': { categories: [], ageGroups: [], languages: [] },
      '/me': session('admin'),
    });
    renderWithProviders(<AdminApp />, { path: '/admin/studio', routePath: '/admin/*' });
    fireEvent.click(await screen.findByRole('tab', { name: 'Legacy (topic × band)' }));
    fireEvent.click(await screen.findByRole('tab', { name: 'JSON batch' }));
    const box = await screen.findByRole('textbox', { name: 'JSON' });
    fireEvent.change(box, { target: { value: '{ nope' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check batch' }));
    expect(await screen.findByText(/not valid JSON/)).toBeInTheDocument();
    expect(fetchFn.mock.calls.some(([u]) => String(u).includes('/batch/preview'))).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Insert example' }));
    fireEvent.click(screen.getByRole('button', { name: 'Check batch' }));
    expect(await screen.findByText(/Unknown category: vehiclez/)).toBeInTheDocument();
    expect(screen.getByText(/new 4 · translations 8/)).toBeInTheDocument();
    expect(screen.getByText(/Fix the errors above/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Create \d+ jobs/ })).not.toBeInTheDocument();
  });
});

describe('parseCatalog', () => {
  it('reads the text format with keys, disciplines and types', () => {
    const c = parseCatalog(
      'Category: Vehicle care (vehicle_care)\n- Tyre safety | safety | weakness\n- **Engine oil basics** – why it matters\n2) Road trips | country',
    );
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ key: 'vehicle_care', label_en: 'Vehicle care' });
    expect(c[0].topics.map((t) => t.topic_key)).toEqual(['tyre_safety', 'engine_oil_basics', 'road_trips']);
    expect(c[0].topics[0]).toMatchObject({ discipline: 'safety', feed_type: 'weakness' });
    expect(c[0].topics[2].country_sensitive).toBe(true);
  });

  it('reads assistant JSON', () => {
    const c = parseCatalog(
      JSON.stringify({
        suggestions: [
          {
            key: 'gardening',
            label_en: 'Gardening',
            topics: [
              { topic_key: 'composting', label_en: 'Composting', feed_type: 'hobby', discipline: 'skills' },
            ],
          },
        ],
      }),
    );
    expect(c[0].topics[0]).toMatchObject({ topic_key: 'composting', include: true });
  });
});
