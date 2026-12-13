import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Privacy from '../pages/Privacy.jsx';
import { renderWithProviders, mockFetch } from './renderApp.jsx';

const me = {
  user: { id: 'u1', piUsername: 'kamal', role: 'user', status: 'active' },
  onboardingRequired: false,
  wallet: { balance: 0 },
};

describe('Privacy: delete account', () => {
  beforeEach(() => localStorage.setItem('ll_token', 'test-token'));

  it('needs the Pi username typed before deleting, then signs out', async () => {
    const fetch = mockFetch({
      '/growth-keys': { keys: [], autoTaggingEnabled: true },
      '/me': (_u, init) => (init?.method === 'DELETE' ? { ok: true } : me),
    });
    renderWithProviders(<Privacy />, { path: '/privacy', routes: { '/': <p>landing</p> } });
    await userEvent.click(await screen.findByRole('button', { name: /Delete my account/ }));
    const confirm = screen.getByRole('button', { name: 'Delete forever' });
    expect(confirm).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/Type your Pi username/), 'kamal');
    expect(confirm).toBeEnabled();
    await userEvent.click(confirm);
    await waitFor(() => expect(screen.getByText('landing')).toBeInTheDocument());
    const [, init] = fetch.mock.calls.find(([, i]) => i?.method === 'DELETE');
    expect(JSON.parse(init.body)).toEqual({ confirm: 'kamal' });
    expect(localStorage.getItem('ll_token')).toBeNull();
  });
});
