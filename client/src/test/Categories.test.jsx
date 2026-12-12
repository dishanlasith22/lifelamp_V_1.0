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
