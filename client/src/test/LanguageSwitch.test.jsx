import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../lib/auth.jsx';
import { LanguageSwitcher } from '../components/LanguageSwitcher.jsx';
import { endpoints } from '../api/endpoints.js';
import i18n from '../lib/i18n.js';
import { renderWithProviders, mockFetch } from './renderApp.jsx';

const me = (lang) => ({
  user: { id: 'u1', piUsername: 'p', preferredLanguage: lang, role: 'user', status: 'active' },
  onboardingRequired: false,
  wallet: { balance: 0 },
});

function Page() {
  const { t } = useTranslation();
  const { changeLanguage, session } = useAuth();
  const feed = useQuery({ queryKey: ['feedToday'], queryFn: endpoints.feedToday });
  return (
    <div>
      <LanguageSwitcher onChange={changeLanguage} />
      <p>{t('feed.useful')}</p>
      <p>profile:{session?.user?.preferredLanguage}</p>
      <p>feed:{feed.data?.cards?.[0]?.title}</p>
    </div>
  );
}

beforeEach(async () => {
  localStorage.setItem('ll_token', 'test-token');
  await i18n.changeLanguage('en');
});
afterEach(() => i18n.changeLanguage('en'));

describe('language switch from the menu', () => {
  it('switches the UI at once, saves the language and reloads the feed in the new language', async () => {
    let lang = 'en';
    const fetchMock = mockFetch({
      '/me/language': (_u, init) => {
        lang = JSON.parse(init.body).language;
        return { token: 'x', ...me(lang) };
      },
      '/feed/today': () => ({ cards: [{ id: 'a1', title: lang === 'si' ? 'තරු' : 'Stars' }] }),
      '/me': () => me(lang),
    });
    renderWithProviders(<Page />);
    expect(await screen.findByText('feed:Stars')).toBeInTheDocument();
    expect(await screen.findByText('profile:en')).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByRole('combobox'), 'si');

    expect(await screen.findByText('ප්‍රයෝජනවත්')).toBeInTheDocument(); // UI text in Sinhala
    expect(await screen.findByText('feed:තරු')).toBeInTheDocument(); // feed fetched again
    expect(screen.getByText('profile:si')).toBeInTheDocument();
    const patch = fetchMock.mock.calls.find(
      ([u, i]) => String(u).includes('/me/language') && i?.method === 'PATCH',
    );
    expect(JSON.parse(patch[1].body)).toEqual({ language: 'si' });
    // The UI does not flip back to the old language when the profile is read again.
    await waitFor(() => expect(i18n.language).toBe('si'));
  });
});
