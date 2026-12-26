import { screen, waitFor } from '@testing-library/react';
import { api } from '../api/client.js';
import { useAuth } from '../lib/auth.jsx';
import { renderWithProviders, mockFetch } from './renderApp.jsx';

const me = { user: { id: 'u1', piUsername: 'pioneer' }, onboardingRequired: false, wallet: { balance: 0 } };
const Who = () => {
  const { session, isSignedIn } = useAuth();
  return <p>{isSignedIn ? (session?.user.piUsername ?? 'loading') : 'signed out'}</p>;
};

describe('Staying signed in', () => {
  beforeEach(() => localStorage.setItem('ll_token', 'old'));
  afterEach(() => localStorage.clear());

  it('keeps the fresh token that GET /me sends', async () => {
    mockFetch({ '/me': { ...me, token: 'new' } });
    renderWithProviders(<Who />);
    await screen.findByText('pioneer');
    expect(localStorage.getItem('ll_token')).toBe('new');
  });

  it('does not sign in again when the user signed out while GET /me was running', async () => {
    const fetchMock = mockFetch({
      '/me': () => {
        localStorage.removeItem('ll_token');
        return { ...me, token: 'new' };
      },
    });
    renderWithProviders(<Who />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await screen.findByText('pioneer');
    expect(localStorage.getItem('ll_token')).toBeNull();
  });

  it('a late 401 for the old token does not drop the renewed sign-in; one for the current token does', async () => {
    let renew = true;
    mockFetch({
      '/x': () => {
        if (renew) localStorage.setItem('ll_token', 'new');
        return { __status: 401, body: { error: { code: 'UNAUTHENTICATED' } } };
      },
    });
    await expect(api('/x')).rejects.toMatchObject({ status: 401 });
    expect(localStorage.getItem('ll_token')).toBe('new');
    renew = false;
    await expect(api('/x')).rejects.toMatchObject({ status: 401 });
    expect(localStorage.getItem('ll_token')).toBeNull();
  });
});
