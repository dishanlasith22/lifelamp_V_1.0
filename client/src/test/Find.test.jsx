import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Find from '../pages/Find.jsx';
import { renderWithProviders, mockFetch } from './renderApp.jsx';

const me = {
  user: { id: 'u1', piUsername: 'p', status: 'active' },
  onboardingRequired: false,
  wallet: { balance: 0 },
};
const mine = {
  intents: [
    {
      id: 'i1',
      kind: 'need',
      type: 'item',
      itemCategory: 'books',
      title: 'Grade 10 books',
      moderationStatus: 'approved',
      status: 'open',
    },
    {
      id: 'i2',
      kind: 'offer',
      type: 'item',
      itemCategory: 'other',
      title: 'Old phone',
      moderationStatus: 'needs_review',
      status: 'open',
    },
  ],
};
const matches = {
  matches: [
    {
      id: 'o1',
      kind: 'offer',
      title: 'Maths books set',
      piUsername: 'amal',
      reputation: 4,
      region: 'LK-11',
      regionNames: { en: 'Colombo' },
      sameRegion: true,
      requestStatus: null,
    },
  ],
};

describe('Find page (goods & help matching)', () => {
  beforeEach(() => localStorage.setItem('ll_token', 'test-token'));

  it('lists my posts with moderation status and sends a match request without contact details', async () => {
    const fetch = mockFetch({
      '/intents/i1/matches': matches,
      '/intents/mine': mine,
      '/match-requests': (_u, init) =>
        init?.method === 'POST'
          ? { __status: 201, body: { id: 'r1', status: 'pending' } }
          : { incoming: [], outgoing: [] },
      '/me': me,
    });
    renderWithProviders(<Find />, { path: '/find' });
    expect(await screen.findByText('Grade 10 books')).toBeInTheDocument();
    expect(screen.getByText('Waiting for review')).toBeInTheDocument();
    // Posts under review cannot search for matches.
    expect(screen.getAllByRole('button', { name: /Find matches/ })).toHaveLength(1);

    await userEvent.click(screen.getByRole('button', { name: /Find matches/ }));
    expect(await screen.findByText('Maths books set')).toBeInTheDocument();
    expect(screen.getByText('@amal')).toBeInTheDocument();
    expect(screen.getByText('Colombo')).toBeInTheDocument();
    expect(screen.getByText('Near you')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /Send request/ }));
    expect(await screen.findByText('Request sent')).toBeInTheDocument();
    const post = fetch.mock.calls.find(
      ([u, i]) => String(u).includes('/match-requests') && i?.method === 'POST',
    );
    expect(JSON.parse(post[1].body)).toEqual({ myIntentId: 'i1', theirIntentId: 'o1' });
  });

  it('prefills a new post from the chat chip and explains a prohibited-item rejection', async () => {
    const fetch = mockFetch({
      '/intents/where-to-find': {},
      '/intents/mine': { intents: [] },
      '/intents': { __status: 201, body: { status: 'rejected', categories: ['medicines'], intent: {} } },
      '/me': me,
    });
    renderWithProviders(<Find />, { path: '/find?kind=offer&category=books&title=Spare%20textbooks' });
    const title = await screen.findByLabelText('Title');
    expect(title).toHaveValue('Spare textbooks');
    expect(screen.getByRole('radio', { name: 'I can give' })).toBeChecked();
    await userEvent.click(screen.getByRole('button', { name: 'Post' }));
    expect(await screen.findByText("This post can't be shared on LifeLamp.")).toBeInTheDocument();
    expect(screen.getByText('It is in a prohibited category: medicines.')).toBeInTheDocument();
    const body = JSON.parse(
      fetch.mock.calls.find(([u, i]) => String(u).endsWith('/intents') && i?.method === 'POST')[1].body,
    );
    expect(body).toMatchObject({
      kind: 'offer',
      type: 'item',
      itemCategory: 'books',
      title: 'Spare textbooks',
    });
  });

  it('accepts an incoming request and opens the chat', async () => {
    mockFetch({
      '/accept': { status: 'accepted', roomId: 'room1' },
      '/match-requests': {
        incoming: [
          {
            id: 'r9',
            status: 'pending',
            otherUsername: 'nimal',
            otherReputation: 2,
            need: { title: 'Bicycle' },
            offer: { title: 'Kids bicycle' },
          },
        ],
        outgoing: [],
      },
      '/me': me,
    });
    renderWithProviders(<Find />, {
      path: '/find?tab=requests',
      routes: { '/find/rooms/:id': <p>room page</p> },
    });
    expect(await screen.findByText('@nimal')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Accept & open chat' }));
    await waitFor(() => expect(screen.getByText('room page')).toBeInTheDocument());
  });
});
