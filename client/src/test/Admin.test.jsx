import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AdminApp from '../admin/AdminApp.jsx';
import { toCsv } from '../admin/ui.jsx';
import { renderWithProviders, mockFetch } from './renderApp.jsx';

const session = (role) => ({
  user: { id: 'u1', piUsername: 'boss', role, status: 'active' },
  onboardingRequired: false,
  wallet: { balance: 0 },
});
const overview = {
  users: { total: 120, new_1d: 2, new_7d: 10, new_30d: 40, active_1d: 30, active_7d: 70, active_30d: 100 },
  by_country: [{ key: 'LK', count: 90 }],
  by_language: [{ key: 'si', count: 60 }],
  by_age_band: [],
  by_situation: [],
  top_categories: [{ key: 'health', labels: { en: 'Health' }, count: 33 }],
  pi_received: { d1: 1, d7: 5, d30: 20 },
  points: { issued_7d: 500, issued_30d: 2000, spent_7d: 300, spent_30d: 1500, outstanding: 800 },
  ai: {
    calls_1d: 50,
    calls_7d: 300,
    calls_30d: 1200,
    tokens_1d: 1,
    tokens_30d: 99999,
    cost_1d: 0.01,
    cost_7d: 0.1,
    cost_30d: 0.5,
    failures_7d: 0,
  },
  ai_by_purpose: [{ key: 'chat', calls: 1000, cost: 0.4 }],
  ai_by_role: [{ key: 'teacher', calls: 400 }],
  ai_daily: [
    { day: '2026-12-01', calls: 40 },
    { day: '2026-12-02', calls: 60 },
  ],
  feed: { deliveries_30d: 1000, generations_30d: 50, approved_articles: 80 },
  queues: {
    draft_articles: 3,
    article_reports: 0,
    open_reports: 2,
    intents_review: 1,
    frozen_rooms: 0,
    age_review: 1,
  },
  payments: { failed_7d: 0, cancelled_7d: 1, stuck: 0 },
  ai_kill_switch: true,
};

describe('Admin console', () => {
  beforeEach(() => localStorage.setItem('ll_token', 'test-token'));

  it('shows the overview with nav, kill-switch warning, queues and a chart with a table view', async () => {
    mockFetch({ '/admin/overview': overview, '/me': session('admin') });
    renderWithProviders(<AdminApp />, { path: '/admin/overview', routePath: '/admin/*' });
    expect(await screen.findByText(/kill switch is ON/i)).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Admin sections' });
    expect(within(nav).getByRole('link', { name: /Tokens & pricing/ })).toBeInTheDocument();
    expect(screen.getByText('120')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /: 60$/ }).length).toBe(1); // one hit target per bar
    await userEvent.click(screen.getAllByRole('button', { name: 'Show as table' })[0]);
    expect(screen.getByRole('table')).toBeInTheDocument();
  });

  it('moderators only see review sections; users are refused', async () => {
    mockFetch({ '/me': session('moderator'), '/admin/reports': { rows: [], total: 0, page: 1 } });
    renderWithProviders(<AdminApp />, { path: '/admin/overview', routePath: '/admin/*' });
    const nav = await screen.findByRole('navigation', { name: 'Admin sections' });
    const links = within(nav)
      .getAllByRole('link')
      .map((a) => a.textContent.trim());
    expect(links).toEqual(['Article review', 'Moderation', 'User ads']);
  });

  it('refuses non-staff', async () => {
    mockFetch({ '/me': session('user') });
    renderWithProviders(<AdminApp />, { path: '/admin/overview', routePath: '/admin/*' });
    expect(await screen.findByText('403')).toBeInTheDocument();
  });

  it('generic editor lists rows and sends only filled fields on create', async () => {
    const meta = {
      name: 'helplines',
      pk: ['id'],
      canEdit: true,
      canCreate: true,
      remove: 'hard',
      search: true,
      history: false,
      fields: [
        { name: 'country', type: 'text', required: true, list: true, filter: true },
        { name: 'category', type: 'enum', options: ['general_crisis', 'police'], required: true, list: true },
        { name: 'name', type: 'text', required: true, list: true },
        { name: 'phone', type: 'text', list: true },
      ],
    };
    const fetch = mockFetch({
      '/admin/r/helplines': (_u, init) =>
        init?.method === 'POST'
          ? { __status: 201, body: { _id: 'h2' } }
          : {
              meta,
              rows: [
                { _id: 'h1', id: 'h1', country: 'LK', category: 'police', name: 'Police', phone: '119' },
              ],
              total: 1,
              page: 1,
              pageSize: 25,
            },
      '/admin/r/countries': { meta, rows: [], total: 0 },
      '/me': session('admin'),
    });
    renderWithProviders(<AdminApp />, { path: '/admin/helplines', routePath: '/admin/*' });
    expect(await screen.findByText('Police')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Add/ }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Country/), 'LK');
    await userEvent.selectOptions(within(dialog).getByLabelText(/Category/), 'general_crisis');
    await userEvent.type(within(dialog).getByLabelText(/^Name/), 'CCCline');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fetch.mock.calls.some(([, i]) => i?.method === 'POST')).toBe(true));
    const [, init] = fetch.mock.calls.find(([, i]) => i?.method === 'POST');
    expect(JSON.parse(init.body)).toEqual({ country: 'LK', category: 'general_crisis', name: 'CCCline' });
  });

  it('pricing uses real form fields (no JSON) and saves structured values', async () => {
    const settings = {
      settings: [
        {
          key: 'tokens_usd_per_million',
          group: 'pricing',
          type: 'int',
          editable: true,
          role: 'super_admin',
          value: 100,
        },
        {
          key: 'weekly_free',
          group: 'pricing',
          type: 'json',
          editable: true,
          role: 'super_admin',
          value: { goods_searches: 10, match_chats: 1 },
        },
        {
          key: 'point_costs',
          group: 'pricing',
          type: 'json',
          editable: true,
          role: 'super_admin',
          value: { chat_message: 1, goods_search: 2, match_chat_open: 10, extra_category_per_week: 20 },
        },
        {
          key: 'topup_packages',
          group: 'pricing',
          type: 'json',
          editable: true,
          role: 'super_admin',
          value: [{ id: 'pi1', pi_amount: 1, bonus_points: 0 }],
        },
      ],
    };
    const fetch = mockFetch({
      '/admin/settings/': (_u, init) => ({ key: 'x', value: JSON.parse(init.body).value }),
      '/admin/settings': settings,
      '/me': session('super_admin'),
    });
    renderWithProviders(<AdminApp />, { path: '/admin/pricing', routePath: '/admin/*' });
    expect(await screen.findByText('Top-up packages')).toBeInTheDocument();
    expect(screen.queryByText(/"pi_amount"/)).not.toBeInTheDocument(); // no raw JSON
    const chat = screen.getByLabelText('Goods searches');
    await userEvent.clear(chat);
    await userEvent.type(chat, '150');
    const weekly = chat.closest('form');
    await userEvent.click(within(weekly).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(
        fetch.mock.calls.some(([u, i]) => String(u).includes('/settings/weekly_free') && i?.method === 'PUT'),
      ).toBe(true),
    );
    const [, init] = fetch.mock.calls.find(([u]) => String(u).includes('/settings/weekly_free'));
    expect(JSON.parse(init.body).value).toEqual({ goods_searches: 150, match_chats: 1 });
    // packages: add a row and save as an array
    const pk = screen.getByText('Top-up packages').closest('form');
    await userEvent.click(within(pk).getByRole('button', { name: /Add/ }));
    await userEvent.type(within(pk).getByLabelText('Package id 2'), 'pi5');
    await userEvent.type(within(pk).getByLabelText('Pi 2'), '5');
    await userEvent.click(within(pk).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(fetch.mock.calls.some(([u]) => String(u).includes('/settings/topup_packages'))).toBe(true),
    );
    const [, pInit] = fetch.mock.calls.find(([u]) => String(u).includes('/settings/topup_packages'));
    expect(JSON.parse(pInit.body).value).toEqual([
      { id: 'pi1', pi_amount: 1, bonus_points: 0 },
      { id: 'pi5', pi_amount: 5, bonus_points: 0 },
    ]);
  });

  it('settings: categories, texts and trait lessons are real forms (no JSON), and the search finds them', async () => {
    const base = { type: 'json', editable: true, role: 'admin' };
    const fetch = mockFetch({
      '/admin/options/life_category_keys': {
        options: [
          { value: 'careers', label: 'Careers and jobs (careers)' },
          { value: 'health', label: 'Health (health)' },
        ],
      },
      '/admin/options/taxonomy': {
        options: [{ value: 'goal_setting', label: 'Goal setting (goal_setting)' }],
      },
      '/admin/settings/': (_u, init) => ({ key: 'x', value: JSON.parse(init.body).value }),
      '/admin/settings': {
        settings: [
          { ...base, key: 'feed_skill_categories', group: 'feed', value: ['careers'] },
          { ...base, key: 'feed_unlock_message', group: 'unlock', value: { en: 'Read on', si: 'කියවන්න' } },
          {
            ...base,
            key: 'horoscope_trait_topics',
            group: 'stars',
            value: {},
            defaults: { patience: ['goal_setting'] },
          },
        ],
      },
      '/me': session('super_admin'),
    });
    renderWithProviders(<AdminApp />, { path: '/admin/settings', routePath: '/admin/*' });
    expect(await screen.findByText('Careers and jobs')).toBeInTheDocument();
    expect(await screen.findByText('Goal setting')).toBeInTheDocument();
    expect(screen.queryByText(/[[{]"/)).toBeNull();
    expect(screen.getByText(/Keep \{\{pi\}\}/)).toBeInTheDocument();

    const saved = (key) => {
      const c = fetch.mock.calls.find(
        ([u, i]) => String(u).includes(`/settings/${key}`) && i?.method === 'PUT',
      );
      return c && JSON.parse(c[1].body).value;
    };
    await userEvent.click(screen.getByRole('button', { name: 'Add to Skill development categories' }));
    await userEvent.type(screen.getByRole('searchbox', { name: /Search: Skill/ }), 'heal');
    await userEvent.click(screen.getByRole('button', { name: 'Health' }));
    const skill = screen.getByText('Skill development categories').closest('form');
    await userEvent.click(within(skill).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved('feed_skill_categories')).toEqual(['careers', 'health']));

    await userEvent.clear(screen.getByLabelText('සිංහල')); // an emptied language is left out
    const texts = screen.getByLabelText('English').closest('form');
    await userEvent.click(within(texts).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved('feed_unlock_message')).toEqual({ en: 'Read on' }));

    await userEvent.type(screen.getByRole('searchbox', { name: /Search settings/ }), 'unlock popup');
    expect(screen.getByText('Unlock popup text, per language')).toBeInTheDocument();
    expect(screen.queryByText('Skill development categories')).toBeNull();
  });

  it('CSV export quotes cells and neutralises formulas', () => {
    const csv = toCsv([{ a: '=HYPERLINK("x")', b: 'he said "hi"' }], ['a', 'b']);
    expect(csv).toBe('"a","b"\r\n"\'=HYPERLINK(""x"")","he said ""hi"""');
  });
});
