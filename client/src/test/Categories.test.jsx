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

describe('Categories page: every category is free (0032)', () => {
  beforeEach(() => localStorage.setItem('ll_token', 'test-token'));

  it('says every category is free and adds a category without any paid flag or limit dialog', async () => {
    const fetchMock = mockFetch({
      '/me/categories': { __status: 201, body: { categories: [], usage: { used: 12, unlimited: true } } },
      '/categories': {
        categories: [cat('pg', { alwaysOn: true, added: true }), cat('a', { added: true }), cat('b')],
        usage: { used: 11, unlimited: true },
      },
      '/me': { user: { piUsername: 'p' }, onboardingRequired: false, wallet: { balance: 0 } },
    });
    renderWithProviders(<Categories />, { path: '/categories?q=cat' });
    expect(await screen.findByText(/every category is free/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add: Cat b' }));
    const posts = fetchMock.mock.calls.filter(
      ([u, i]) => String(u).endsWith('/me/categories') && i?.method === 'POST',
    );
    expect(posts).toHaveLength(1);
    expect(JSON.parse(posts[0][1].body).paid).toBeUndefined();
    expect(screen.queryByRole('dialog')).toBeNull();
    // The row changes at once, without loading the whole catalog again.
    expect(await screen.findByRole('button', { name: 'Remove: Cat b' })).toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([u]) => /\/api\/categories$/.test(String(u)))).toHaveLength(1);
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
      '/topics': (_u, init) => (init?.method === 'PUT' ? topics(JSON.parse(init.body).excluded) : topics()),
      '/categories': {
        categories: [cat('a', { added: true })],
        usage: { used: 1, unlimited: true },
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
    const put = fetchMock.mock.calls.find(
      ([u, i]) => String(u).includes('/me/categories/a/topics') && i?.method === 'PUT',
    );
    expect(JSON.parse(put[1].body)).toEqual({ excluded: ['planets'] });
  });

  it('keeps ticks read-only until the category is added', async () => {
    mockFetch({
      '/topics': { ...topics(), added: false },
      '/categories': {
        categories: [cat('a')],
        usage: { used: 0, unlimited: true },
      },
      '/me': { user: { piUsername: 'p' }, onboardingRequired: false, wallet: { balance: 0 } },
    });
    renderWithProviders(<Categories />, { path: '/categories?q=cat' });
    await userEvent.click(await screen.findByRole('button', { name: 'Show sub categories of Cat a' }));
    expect(await screen.findByRole('checkbox', { name: 'Stars' })).toBeDisabled();
    expect(screen.getByText('Add this category to choose its sub categories.')).toBeInTheDocument();
  });
});
