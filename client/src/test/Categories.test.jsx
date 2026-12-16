import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Categories from '../pages/Categories.jsx';
import { renderWithProviders, mockFetch } from './renderApp.jsx';

const cat = (id, extra = {}) => ({
  id,
  key: id,
  labels: { en: `Cat ${id}` },
  descriptions: { en: `About ${id}` },
  icon: 'Car',
  topicCount: 4,
  recommended: false,
  added: false,
  alwaysOn: false,
  ...extra,
});

describe('Categories page', () => {
  beforeEach(() => localStorage.setItem('ll_token', 'test-token'));

  it('shows the free slot counter and opens the limit dialog on 402', async () => {
    mockFetch({
      '/me/categories': {
        __status: 402,
        body: { error: { code: 'CATEGORY_LIMIT_REACHED', message: 'limit', weeklyCost: 20 } },
      },
      '/categories': {
        categories: [cat('pg', { alwaysOn: true, added: true }), cat('a', { added: true }), cat('b')],
        usage: { used: 3, freeLimit: 3, paidSlots: 0, changesLeft: 4 },
      },
      '/me': { user: { piUsername: 'p' }, onboardingRequired: false, wallet: { balance: 0 } },
    });
    renderWithProviders(<Categories />, { path: '/categories?q=cat' });
    expect(await screen.findByText('3 of 3 free categories used')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add: Cat b' }));
    expect(await screen.findByText('All free slots used')).toBeInTheDocument();
    expect(screen.getByText(/20 points per week/)).toBeInTheDocument();
  });
});

describe('Categories page: paid extra category', () => {
  beforeEach(() => localStorage.setItem('ll_token', 'test-token'));
  const catalog = {
    categories: [cat('a', { added: true }), cat('b')],
    usage: { used: 3, freeLimit: 3, paidSlots: 0, changesLeft: 4 },
  };
  const me = {
    user: { id: 'u1', piUsername: 'p', status: 'active' },
    onboardingRequired: false,
    wallet: { balance: 0 },
  };

  it('adds as a paid slot after confirming the weekly cost', async () => {
    const fetchMock = mockFetch({
      '/me/categories': (_u, init) => {
        const body = JSON.parse(init.body);
        return body.paid
          ? { __status: 201, body: { categories: [], usage: catalog.usage } }
          : {
              __status: 402,
              body: { error: { code: 'CATEGORY_LIMIT_REACHED', message: 'limit', weeklyCost: 20 } },
            };
      },
      '/categories': catalog,
      '/me': me,
    });
    renderWithProviders(<Categories />, { path: '/categories?q=cat' });
    await userEvent.click(await screen.findByRole('button', { name: 'Add: Cat b' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Add for 20 points/week' }));
    const posts = fetchMock.mock.calls.filter(
      ([u, i]) => String(u).endsWith('/me/categories') && i?.method === 'POST',
    );
    expect(posts.map(([, i]) => JSON.parse(i.body).paid)).toEqual([false, true]);
  });

  it('opens the Pi top-up when points are not enough', async () => {
    mockFetch({
      '/me/categories': (_u, init) =>
        JSON.parse(init.body).paid
          ? {
              __status: 402,
              body: {
                error: { code: 'INSUFFICIENT_POINTS', message: 'x', needed: 20, balance: 0, packages: [] },
              },
            }
          : {
              __status: 402,
              body: { error: { code: 'CATEGORY_LIMIT_REACHED', message: 'limit', weeklyCost: 20 } },
            },
      '/payments/packages': {
        pointsPerPi: 100,
        packages: [{ id: 'pi1', piAmount: 1, basePoints: 100, bonusPoints: 0, points: 100 }],
      },
      '/categories': catalog,
      '/me': me,
    });
    renderWithProviders(<Categories />, { path: '/categories?q=cat' });
    await userEvent.click(await screen.findByRole('button', { name: 'Add: Cat b' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Add for 20 points/week' }));
    expect(await screen.findByRole('dialog', { name: 'Top up with Pi' })).toBeInTheDocument();
    expect(screen.getByText('You need 20 more points for this.')).toBeInTheDocument();
  });
});

describe('Categories page: sub category ticks', () => {
  beforeEach(() => localStorage.setItem('ll_token', 'test-token'));
  const topics = (excluded = []) => ({
    category: { id: 'a', key: 'a', labels: { en: 'Cat a' } },
    added: true,
    topics: ['stars', 'planets', 'moons'].map((k) => ({
      topicKey: k,
      labels: { en: k[0].toUpperCase() + k.slice(1) },
      ticked: !excluded.includes(k),
    })),
  });

  it('shows the sub categories of a category, all ticked, and saves an un-tick', async () => {
    const fetchMock = mockFetch({
      '/topics': (_u, init) =>
        init?.method === 'PUT' ? topics(JSON.parse(init.body).excluded) : topics(),
      '/categories': {
        categories: [cat('a', { added: true })],
        usage: { used: 1, freeLimit: 3, paidSlots: 0, changesLeft: 4 },
      },
      '/me': { user: { piUsername: 'p' }, onboardingRequired: false, wallet: { balance: 0 } },
    });
    renderWithProviders(<Categories />, { path: '/categories?q=cat' });
    await userEvent.click(await screen.findByRole('button', { name: 'Show sub categories of Cat a' }));
    const planets = await screen.findByRole('checkbox', { name: 'Planets' });
    expect(planets).toBeChecked();
    expect(screen.getByText('3 of 3 sub categories in your feed')).toBeInTheDocument();
    await userEvent.click(planets);
    expect(await screen.findByText('2 of 3 sub categories in your feed')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Planets' })).not.toBeChecked();
    const put = fetchMock.mock.calls.find(([u, i]) => String(u).includes('/me/categories/a/topics') && i?.method === 'PUT');
    expect(JSON.parse(put[1].body)).toEqual({ excluded: ['planets'] });
  });

  it('keeps ticks read-only until the category is added', async () => {
    mockFetch({
      '/topics': { ...topics(), added: false },
      '/categories': {
        categories: [cat('a')],
        usage: { used: 0, freeLimit: 3, paidSlots: 0, changesLeft: 4 },
      },
      '/me': { user: { piUsername: 'p' }, onboardingRequired: false, wallet: { balance: 0 } },
    });
    renderWithProviders(<Categories />, { path: '/categories?q=cat' });
    await userEvent.click(await screen.findByRole('button', { name: 'Show sub categories of Cat a' }));
    expect(await screen.findByRole('checkbox', { name: 'Stars' })).toBeDisabled();
    expect(screen.getByText('Add this category to choose its sub categories.')).toBeInTheDocument();
  });
});
