import { describe, it, expect, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import MyAds from '../pages/MyAds.jsx';
import { AdCard } from '../components/AdCard.jsx';
import { renderWithProviders, mockFetch } from './renderApp.jsx';
import i18n from '../lib/i18n.js';

const session = {
  user: { id: 'u1', piUsername: 'seller', role: 'user', status: 'active' },
  onboardingRequired: false,
  wallet: { balance: 250 },
  features: {},
};
const options = {
  pointsPer1000: 100,
  balance: 250,
  country: 'LK',
  categories: [{ id: 'c1', key: 'cooking', labels: { en: 'Cooking' } }],
  maxVideoSeconds: 30,
  minEndDate: '2026-12-19',
  maxEndDate: '2027-03-19',
};
const ad = {
  id: 'a1',
  kind: 'image',
  title: 'Fresh mangoes',
  body: 'From our garden',
  mediaUrl: 'https://signed/a1.jpg',
  category: { id: 'c1', labels: { en: 'Cooking' } },
  pointsPer1000: 100,
  budgetPoints: 500,
  pointsSpent: 120,
  views: 1200,
  endsAt: '2027-01-10T00:00:00Z',
  status: 'approved',
};

beforeEach(() => {
  i18n.changeLanguage('en');
  localStorage.setItem('ll_token', 'test-token');
});

describe('MyAds', () => {
  it('lists my ads with views and points spent of the budget', async () => {
    mockFetch({ '/me': session, '/ads/options': options, '/ads/mine': { ads: [ad] } });
    renderWithProviders(<MyAds />, { path: '/ads' });
    expect(await screen.findByText('Fresh mangoes')).toBeInTheDocument();
    expect(screen.getByText('1,200')).toBeInTheDocument();
    expect(screen.getByText('120 of 500')).toBeInTheDocument();
    expect(screen.getByText('Showing')).toBeInTheDocument();
  });

  it('the new ad form shows the price per 1,000 views, the balance and the views a budget buys', async () => {
    mockFetch({ '/me': session, '/ads/options': options, '/ads/mine': { ads: [] } });
    renderWithProviders(<MyAds />, { path: '/ads' });
    await userEvent.click(await screen.findByRole('button', { name: /New ad/ }));
    expect(screen.getByText('Price: 100 tokens for every 1,000 views')).toBeInTheDocument();
    expect(screen.getByText('Your balance: 250 tokens')).toBeInTheDocument();
    const budget = screen.getByLabelText(/Budget/);
    await userEvent.clear(budget);
    await userEvent.type(budget, '500');
    expect(screen.getByText('About 5000 views')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send for review' })).toBeDisabled();
  });
});

describe('AdCard', () => {
  it('is marked Sponsored with the advertiser’s Pi username', () => {
    mockFetch({ '/me': session });
    renderWithProviders(<AdCard ad={{ ...ad, owner: 'seller' }} />);
    expect(screen.getByText(/Sponsored · @seller/)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Fresh mangoes' })).toBeInTheDocument();
  });
});
