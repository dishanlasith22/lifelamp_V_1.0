import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PiTopUpModal } from '../components/PiTopUpModal.jsx';
import Wallet from '../pages/Wallet.jsx';
import { renderWithProviders, mockFetch } from './renderApp.jsx';

const me = {
  user: { id: 'u1', piUsername: 'p', status: 'active' },
  onboardingRequired: false,
  wallet: { balance: 0 },
};
const packages = {
  piUsd: 0.06,
  usdPerMillion: 3,
  packages: [
    { id: 'pi1', piAmount: 1, usd: 0.06, basePoints: 20000, bonusPoints: 0, points: 20000 },
    { id: 'pi5', piAmount: 5, usd: 0.3, basePoints: 100000, bonusPoints: 25, points: 100025 },
  ],
};

function inPiBrowser() {
  const ua = Object.getOwnPropertyDescriptor(Navigator.prototype, 'userAgent');
  Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 PiBrowser/1.0', configurable: true });
  return () => {
    delete navigator.userAgent;
    if (ua) Object.defineProperty(Navigator.prototype, 'userAgent', ua);
  };
}

describe('PiTopUpModal', () => {
  beforeEach(() => localStorage.setItem('ll_token', 'test-token'));
  afterEach(() => {
    delete window.Pi;
  });

  it('shows server packages with bonus and the closed-loop policy', async () => {
    mockFetch({ '/payments/packages': packages, '/me': me });
    renderWithProviders(<PiTopUpModal open onClose={() => {}} />);
    expect(await screen.findByText('100,025 tokens')).toBeInTheDocument();
    expect(screen.getByText('+25 bonus tokens')).toBeInTheDocument();
    expect(screen.getByText(/1 π ≈ \$0\.06 \(OKX\)\. \$3 = 1,000,000 tokens/)).toBeInTheDocument();
    expect(screen.getByText(/cannot be withdrawn or converted back to Pi/)).toBeInTheDocument();
  });

  it('runs the Pi U2A flow: server approve, then complete, then success', async () => {
    const restore = inPiBrowser();
    window.Pi = {
      init: vi.fn(),
      authenticate: vi.fn(async () => ({ accessToken: 't', user: { uid: 'x', username: 'p' } })),
      createPayment: vi.fn((data, cb) => {
        setTimeout(() => cb.onReadyForServerApproval('pay_1'), 0);
        setTimeout(() => cb.onReadyForServerCompletion('pay_1', 'tx_1'), 5);
      }),
    };
    const fetchMock = mockFetch({
      '/payments/packages': packages,
      '/payments/approve': { status: 'approved', points: 525 },
      '/payments/complete': { status: 'completed', credited: true, points: 525, balance: 525 },
      '/me': me,
    });
    renderWithProviders(<PiTopUpModal open onClose={() => {}} />);
    await userEvent.click(await screen.findByLabelText(/5 π/));
    await userEvent.click(screen.getByRole('button', { name: 'Pay 5 π' }));
    expect(await screen.findByText('525 tokens added!')).toBeInTheDocument();
    const [data] = window.Pi.createPayment.mock.calls[0];
    expect(data).toEqual({
      amount: 5,
      memo: 'LifeLamp wallet top-up: 100,025 tokens',
      metadata: { packageId: 'pi5', appUserId: 'u1' },
    });
    const bodies = fetchMock.mock.calls
      .filter(([u]) => /payments\/(approve|complete)/.test(String(u)))
      .map(([, i]) => JSON.parse(i.body));
    expect(bodies).toEqual([{ paymentId: 'pay_1' }, { paymentId: 'pay_1', txid: 'tx_1' }]);
    restore();
  });

  it('reports a cancelled payment and tells the server', async () => {
    const restore = inPiBrowser();
    window.Pi = {
      init: vi.fn(),
      authenticate: vi.fn(async () => ({ accessToken: 't', user: { uid: 'x', username: 'p' } })),
      createPayment: vi.fn((d, cb) => setTimeout(() => cb.onCancel('pay_2'), 0)),
    };
    const fetchMock = mockFetch({
      '/payments/packages': packages,
      '/payments/cancel': { status: 'cancelled' },
      '/me': me,
    });
    renderWithProviders(<PiTopUpModal open onClose={() => {}} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Pay 1 π' }));
    expect(await screen.findByText('Payment cancelled. Nothing was charged.')).toBeInTheDocument();
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/payments/cancel'))).toBe(true),
    );
    restore();
  });

  it('blocks top-ups for accounts under age review', async () => {
    mockFetch({
      '/payments/packages': packages,
      '/me': { ...me, user: { ...me.user, status: 'age_review' } },
    });
    renderWithProviders(<PiTopUpModal open onClose={() => {}} />);
    expect(
      await screen.findByText('Top-ups are not available for this account right now.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Pay/ })).not.toBeInTheDocument();
  });
});

describe('Wallet dashboard', () => {
  beforeEach(() => localStorage.setItem('ll_token', 'test-token'));

  it('shows balance, weeks left, usage meters, upcoming charge and history', async () => {
    mockFetch({
      '/wallet/ledger': {
        entries: [
          { id: 2, delta: 525, reason: 'topup', balanceAfter: 545, createdAt: '2026-12-10T10:00:00Z' },
        ],
        nextCursor: null,
      },
      '/wallet': {
        balance: 545,
        weeksLeft: 9,
        lowBalance: false,
        freeChat: { limit: 15, used: 9 },
        usage: { voice_transcriptions: 0, match_chats: 0, goods_searches: 4 },
        free: { voice_transcriptions: 20, match_chats: 1, goods_searches: 10 },
        costs: { chat_message: 1 },
        paidCategories: { active: 2, paused: 0 },
        nextWeeklyCharge: 40,
        nextWeekStart: '2026-12-14',
      },
      '/me': me,
    });
    renderWithProviders(<Wallet />, { path: '/wallet' });
    expect(await screen.findByText('Lasts about 9 weeks at your current usage')).toBeInTheDocument();
    expect(screen.getByRole('meter', { name: 'Chat messages' })).toHaveAttribute('aria-valuenow', '9');
    expect(screen.getByText(/Next charge: 40 tokens/)).toBeInTheDocument();
    expect(await screen.findByText('Top-up with Pi')).toBeInTheDocument();
    expect(screen.getByText('+525')).toBeInTheDocument();
  });
});
