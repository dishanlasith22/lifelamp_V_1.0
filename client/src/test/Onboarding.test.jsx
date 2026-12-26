import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Onboarding from '../pages/Onboarding.jsx';
import { useAuth } from '../lib/auth.jsx';
import { renderWithProviders, mockFetch } from './renderApp.jsx';

const sit = (key, en, study = false, work = false) => ({
  key,
  labels: { en },
  asks_study_field: study,
  asks_work_field: work,
});
const user = {
  piUsername: 'p',
  adultConfirmed: true,
  termsAccepted: true,
  ageGroupId: 'b1',
  lifeSituation: 'studying_and_working',
  lifeSituations: ['studying', 'working'],
  gender: 'other',
  country: 'LK',
  preferredLanguage: 'en',
};
const Page = () => (useAuth().session ? <Onboarding /> : null);

describe('Onboarding: life situation', () => {
  beforeEach(() => localStorage.setItem('ll_token', 'test-token'));
  afterEach(() => localStorage.clear());

  it('several can be ticked, and all of them are saved', async () => {
    const me = { user, onboardingRequired: false, wallet: { balance: 0 } };
    const fetchMock = mockFetch({
      '/onboarding/options': {
        ageGroups: [{ id: 'b1', labels: { en: '23-27' } }],
        lifeSituations: [
          sit('studying', 'Studying', true),
          sit('working', 'Working', false, true),
          sit('studying_and_working', 'Studying & working', true, true),
          sit('homemaker', 'Homemaker'),
        ],
        fields: [],
      },
      '/regions': { regions: [] },
      '/countries': { countries: [{ code: 'LK', names: { en: 'Sri Lanka' } }] },
      '/languages': { languages: [{ code: 'en', native_name: 'English' }] },
      '/me/profile': me,
      '/me': me,
    });
    renderWithProviders(<Page />, { path: '/onboarding', routes: { '/categories': <p>next page</p> } });
    const next = async () => userEvent.click(await screen.findByRole('button', { name: 'Continue' }));
    await next();

    const box = (name) => screen.getByRole('checkbox', { name });
    expect(box('Studying')).toBeChecked();
    expect(box('Working')).toBeChecked();
    expect(screen.queryByText('Studying & working')).toBeNull();
    // Nothing ticked: cannot go on.
    await userEvent.click(box('Studying'));
    await userEvent.click(box('Working'));
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    await userEvent.click(box('Homemaker'));
    await userEvent.click(box('Studying'));
    await userEvent.click(box('Working'));
    await next();
    // Studying and working are both ticked, so both fields are asked.
    expect(screen.getAllByRole('combobox').length).toBeGreaterThanOrEqual(2);
    await next();
    const buttons = screen.getAllByRole('button');
    await userEvent.click(buttons[buttons.length - 1]);
    await screen.findByText('next page');
    const put = fetchMock.mock.calls.find(
      ([u, i]) => String(u).includes('/me/profile') && i?.method === 'PUT',
    );
    await waitFor(() =>
      expect(JSON.parse(put[1].body).lifeSituations).toEqual(['studying', 'working', 'homemaker']),
    );
    expect(JSON.parse(put[1].body)).not.toHaveProperty('lifeSituation');
  });
});
