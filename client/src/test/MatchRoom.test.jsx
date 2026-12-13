import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import MatchRoom from '../pages/MatchRoom.jsx';
import { renderWithProviders, mockFetch } from './renderApp.jsx';

vi.mock('react-router-dom', async (orig) => ({ ...(await orig()), useParams: () => ({ id: 'room1' }) }));

const me = {
  user: { id: 'u1', piUsername: 'p', status: 'active' },
  onboardingRequired: false,
  wallet: { balance: 0 },
};
const room = {
  id: 'room1',
  status: 'open',
  otherUserId: 'u2',
  otherUsername: 'amal',
  needTitle: 'Grade 10 books',
  feedbackGiven: false,
};

describe('MatchRoom', () => {
  beforeEach(() => localStorage.setItem('ll_token', 'test-token'));

  it('shows safety tips and messages, warns when contact details are shared', async () => {
    mockFetch({
      '/match-rooms/room1/messages': (_u, init) =>
        init?.method === 'POST'
          ? {
              __status: 201,
              body: {
                message: { id: 2, mine: true, content: 'My number is 0771234567', flagged: true },
                warning: 'contact_shared',
                crisis: null,
              },
            }
          : { messages: [{ id: 1, mine: false, content: 'Hi! When can we meet?' }] },
      '/match-rooms/room1': room,
      '/me': me,
    });
    renderWithProviders(<MatchRoom />, { path: '/find/rooms/room1' });
    expect(await screen.findByText('Never send money or Pi. Everything here is free.')).toBeInTheDocument();
    expect(await screen.findByText('Hi! When can we meet?')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Write a message…'), 'My number is 0771234567');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('My number is 0771234567')).toBeInTheDocument();
    expect(
      screen.getByText('Sharing contact details is your choice. Stay safe: meet in public.'),
    ).toBeInTheDocument();
  });

  it('shows the server reason when a scam message is blocked', async () => {
    mockFetch({
      '/match-rooms/room1/messages': (_u, init) =>
        init?.method === 'POST'
          ? {
              __status: 422,
              body: {
                error: {
                  code: 'MESSAGE_BLOCKED',
                  message: 'For your safety, messages about payments cannot be sent.',
                },
              },
            }
          : { messages: [] },
      '/match-rooms/room1': room,
      '/me': me,
    });
    renderWithProviders(<MatchRoom />, { path: '/find/rooms/room1' });
    await userEvent.type(await screen.findByLabelText('Write a message…'), 'send Pi first');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('messages about payments cannot be sent');
  });

  it('asks for feedback after completion; closed rooms have no input', async () => {
    const fetch = mockFetch({
      '/feedback': { ok: true },
      '/match-rooms/room1/messages': { messages: [] },
      '/match-rooms/room1': { ...room, status: 'completed' },
      '/me': me,
    });
    renderWithProviders(<MatchRoom />, { path: '/find/rooms/room1' });
    expect(await screen.findByText('This exchange is complete.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Write a message…')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Good/ }));
    await userEvent.click(screen.getByRole('button', { name: 'On time' }));
    await waitFor(() => {
      const call = fetch.mock.calls.find(([u]) => String(u).includes('/feedback'));
      expect(JSON.parse(call[1].body)).toEqual({ rating: 1, tag: 'on_time' });
    });
  });
});
