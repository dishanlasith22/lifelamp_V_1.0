import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PiSignInButton } from '../components/PiSignInButton.jsx';
import { renderWithProviders, mockFetch } from './renderApp.jsx';

const session = {
  token: 't1',
  user: { id: 'u1', piUsername: 'pioneer' },
  onboardingRequired: false,
  wallet: { balance: 0 },
};
const authCalls = (fetchMock) =>
  fetchMock.mock.calls.filter(([u, i]) => String(u).includes('/auth/pi') && i?.method === 'POST');

let initDone;
beforeEach(() => {
  localStorage.clear();
  initDone = false;
  window.Pi = {
    // A slow init (as in the Pi Browser): authenticate must wait for it.
    init: vi.fn(() => new Promise((r) => setTimeout(() => ((initDone = true), r()), 50))),
    authenticate: vi.fn(),
  };
});
afterEach(() => {
  delete window.Pi;
});

describe('Sign in with Pi', () => {
  it('waits for Pi.init and retries once when the first authenticate fails', async () => {
    window.Pi.authenticate
      .mockImplementationOnce(async () => {
        if (!initDone) throw new Error('called before init');
        throw new Error('channel not ready');
      })
      .mockImplementationOnce(async () => ({
        accessToken: 'pi-token',
        user: { uid: 'x', username: 'pioneer' },
      }));
    const fetchMock = mockFetch({ '/auth/pi': session, '/me': session });
    renderWithProviders(<PiSignInButton />);
    await userEvent.click(screen.getByRole('button', { name: /Sign in with Pi/ }));
    await waitFor(() => expect(authCalls(fetchMock)).toHaveLength(1), { timeout: 4000 });
    expect(window.Pi.authenticate).toHaveBeenCalledTimes(2);
    expect(JSON.parse(authCalls(fetchMock)[0][1].body)).toEqual({
      accessToken: 'pi-token',
      network: 'testnet',
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps trying when the first two authenticate calls fail (no more 3 taps)', async () => {
    window.Pi.authenticate
      .mockRejectedValueOnce(new Error('channel not ready'))
      .mockRejectedValueOnce(new Error('channel not ready'))
      .mockResolvedValueOnce({ accessToken: 'pi-token', user: { uid: 'x', username: 'pioneer' } });
    const fetchMock = mockFetch({ '/auth/pi': session, '/me': session });
    renderWithProviders(<PiSignInButton />);
    await userEvent.click(screen.getByRole('button', { name: /Sign in with Pi/ }));
    await waitFor(() => expect(authCalls(fetchMock)).toHaveLength(1), { timeout: 5000 });
    expect(window.Pi.authenticate).toHaveBeenCalledTimes(3);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('gets a fresh Pi token and tries again when the server refuses the first one', async () => {
    window.Pi.authenticate
      .mockResolvedValueOnce({ accessToken: 'pi-token-1', user: { uid: 'x', username: 'p' } })
      .mockResolvedValueOnce({ accessToken: 'pi-token-2', user: { uid: 'x', username: 'p' } });
    let n = 0;
    const fetchMock = mockFetch({
      '/auth/pi': () =>
        ++n === 1
          ? { __status: 401, body: { error: { code: 'PI_TOKEN_INVALID', message: 'not verified' } } }
          : session,
      '/me': session,
    });
    renderWithProviders(<PiSignInButton />);
    await userEvent.click(screen.getByRole('button', { name: /Sign in with Pi/ }));
    await waitFor(() => expect(authCalls(fetchMock)).toHaveLength(2), { timeout: 4000 });
    expect(JSON.parse(authCalls(fetchMock)[1][1].body)).toEqual({
      accessToken: 'pi-token-2',
      network: 'testnet',
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('retries the server once after a 502 and does not show the "Open in Pi Browser" panel', async () => {
    window.Pi.authenticate.mockResolvedValue({ accessToken: 'pi-token', user: { uid: 'x', username: 'p' } });
    let n = 0;
    const fetchMock = mockFetch({
      '/auth/pi': () =>
        ++n === 1
          ? { __status: 502, body: { error: { code: 'PI_UNAVAILABLE', message: 'Could not reach Pi' } } }
          : session,
      '/me': session,
    });
    renderWithProviders(<PiSignInButton />);
    await userEvent.click(screen.getByRole('button', { name: /Sign in with Pi/ }));
    await waitFor(() => expect(authCalls(fetchMock)).toHaveLength(2), { timeout: 4000 });
    expect(screen.queryByText('Open LifeLamp in Pi Browser')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows a normal error (not the Pi Browser panel) when the server keeps failing', async () => {
    window.Pi.authenticate.mockResolvedValue({ accessToken: 'pi-token', user: { uid: 'x', username: 'p' } });
    mockFetch({
      '/auth/pi': {
        __status: 502,
        body: { error: { code: 'PI_UNAVAILABLE', message: 'Could not reach Pi' } },
      },
    });
    renderWithProviders(<PiSignInButton />);
    await userEvent.click(screen.getByRole('button', { name: /Sign in with Pi/ }));
    expect(await screen.findByRole('alert', {}, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.queryByText('Open LifeLamp in Pi Browser')).toBeNull();
  });

  it('in a normal browser tab, an SDK that cannot sign in opens the "Open in Pi Browser" panel', async () => {
    // A build made with VITE_PI_SANDBOX=true lets a normal tab try the SDK; it can never finish there.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      window.Pi.authenticate.mockRejectedValue(new Error('Pi SDK not ready'));
      mockFetch({});
      renderWithProviders(<PiSignInButton />);
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await user.click(screen.getByRole('button', { name: /Sign in with Pi/ }));
      await vi.advanceTimersByTimeAsync(15_000);
      expect(await screen.findByText('Open LifeLamp in Pi Browser')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
