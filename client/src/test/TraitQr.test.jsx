import { describe, it, expect, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StarsQr } from '../components/stars/StarsQr.jsx';
import ReadTraitQr from '../pages/ReadTraitQr.jsx';
import { renderWithProviders, mockFetch } from './renderApp.jsx';
import i18n from '../lib/i18n.js';

const session = {
  user: { id: 'u2', piUsername: 'employer1', role: 'user', status: 'active' },
  onboardingRequired: false,
  wallet: { balance: 0 },
  features: { stars: true },
};
const history = {
  history: [
    {
      id: 'a',
      recipient: 'employer1',
      status: 'active',
      readCount: 2,
      createdAt: '2026-12-19T00:00:00Z',
      expiresAt: '2027-01-18T00:00:00Z',
    },
  ],
};

beforeEach(() => {
  i18n.changeLanguage('en');
  localStorage.setItem('ll_token', 'test-token');
});

describe('StarsQr', () => {
  it('needs the consent tick, then shows the QR once; the birth date is sent only in the request', async () => {
    const fetch = mockFetch({
      '/horoscope/qr': (_url, init) =>
        init?.method === 'POST'
          ? {
              qr: {
                id: 'n',
                code: 'AQ' + 'x'.repeat(160),
                recipient: 'employer1',
                traitCount: 36,
                createdAt: '2026-12-19T00:00:00Z',
                expiresAt: '2027-01-18T00:00:00Z',
              },
            }
          : history,
    });
    renderWithProviders(<StarsQr />, { path: '/stars' });
    expect(await screen.findByText('@employer1')).toBeInTheDocument();
    expect(screen.getByText('read 2 times', { exact: false })).toBeInTheDocument();

    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/Pi username of the person/), '@employer1');
    await user.type(screen.getByLabelText(/^Your birth date/), '1990-04-02');
    const make = screen.getByRole('button', { name: /Make the QR/ });
    expect(make).toBeDisabled();
    await user.click(screen.getByRole('checkbox'));
    await user.click(make);

    expect(await screen.findByText('QR for @employer1')).toBeInTheDocument();
    expect(screen.getByText(/shown only now/)).toBeInTheDocument();
    const post = fetch.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(JSON.parse(post[1].body)).toEqual({
      recipient: '@employer1',
      birthDate: { year: 1990, month: 4, day: 2 },
      consent: true,
    });
  });
});

describe('ReadTraitQr', () => {
  it('opens a pasted QR and shows username, birth date and traits by group', async () => {
    mockFetch({
      '/horoscope/qr/read': {
        reading: {
          owner: 'owner1',
          birthDate: '1990-04-02',
          createdAt: '2026-12-19T00:00:00Z',
          expiresAt: '2027-01-18T00:00:00Z',
          rulesVersion: 2,
          traits: [
            { key: 'patience', rating: 2, group: 'character', tendency: false },
            { key: 'travel', rating: 5, group: 'lifestyle', tendency: true },
          ],
        },
      },
      '/me': session,
    });
    renderWithProviders(<ReadTraitQr />, { path: '/qr' });
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Or paste the QR text'), 'AQabc');
    await user.click(screen.getByRole('button', { name: 'Open' }));
    expect(await screen.findByText('Checked by LifeLamp: @owner1')).toBeInTheDocument();
    expect(screen.getByText('@owner1')).toBeInTheDocument();
    expect(screen.getByText(/April 2, 1990/)).toBeInTheDocument();
    expect(screen.getByText('Patience & temper control')).toBeInTheDocument();
    expect(screen.getByText('Love of travel')).toBeInTheDocument();
    expect(screen.getByText(/not science/)).toBeInTheDocument();
  });

  it('a QR made for someone else shows a clear message and nothing else', async () => {
    mockFetch({
      '/horoscope/qr/read': { __status: 403, body: { error: { code: 'QR_NOT_FOR_YOU', message: 'x' } } },
      '/me': session,
    });
    renderWithProviders(<ReadTraitQr />, { path: '/qr' });
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Or paste the QR text'), 'AQabc');
    await user.click(screen.getByRole('button', { name: 'Open' }));
    expect(await screen.findByText(/made for another LifeLamp user/)).toBeInTheDocument();
    expect(screen.queryByText(/Checked by LifeLamp/)).toBeNull();
  });
});
