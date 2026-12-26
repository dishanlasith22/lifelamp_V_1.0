import { screen } from '@testing-library/react';
import i18n from '../lib/i18n.js';
import InfoPage from '../pages/InfoPage.jsx';
import { renderWithProviders } from './renderApp.jsx';

describe('policy pages', () => {
  afterEach(() => i18n.changeLanguage('en'));

  it('shows the privacy policy with its date', async () => {
    renderWithProviders(<InfoPage page="privacy" />, { path: '/privacy-policy' });
    expect(await screen.findByRole('heading', { level: 1, name: 'Privacy policy' })).toBeInTheDocument();
    expect(screen.getByText(/Last updated: December 26, 2026/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '6. AI services' })).toBeInTheDocument();
    expect(screen.queryByText(/This is a translation/)).not.toBeInTheDocument();
  });

  it('shows the terms in the chosen language and says the English version applies', async () => {
    await i18n.changeLanguage('si');
    renderWithProviders(<InfoPage page="terms" />, { path: '/terms' });
    expect(await screen.findByRole('heading', { level: 1, name: 'නියමයන් සහ කොන්දේසි' })).toBeInTheDocument();
    expect(screen.getByText(/ඉංග්‍රීසි අනුවාදයට වඩා/)).toBeInTheDocument();
  });
});
