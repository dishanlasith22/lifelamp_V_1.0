import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Landing from '../pages/Landing.jsx';
import { renderWithProviders, mockFetch } from './renderApp.jsx';
import { errorMessageKey } from '../components/ui/States.jsx';

const article = (i) => ({
  id: `a${i}`,
  topic_key: `t${i}`,
  title: `Lesson ${i}`,
  summary: `Summary ${i}`,
  body_md: 'Body **bold**',
  theory_name: 'Some theory',
  discipline: 'psychology',
  source_refs: [{ title: 'Book', author_or_org: 'Author', year: 2000 }],
});

describe('Landing page', () => {
  it('is the article feed without auth: every free card is readable', async () => {
    const fetchMock = mockFetch({ '/public/feed': { articles: [1, 2, 3, 4, 5].map(article) } });
    renderWithProviders(<Landing />);
    expect(await screen.findByText('Lesson 1')).toBeInTheDocument();
    expect(screen.getByText('Lesson 5')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'See more' })).toHaveLength(5);
    // No Authorization header on the public request.
    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers.Authorization).toBeUndefined();
  });

  it('past the free articles offers the 0.9 Pi unlock with Pi sign-in', async () => {
    mockFetch({
      '/public/feed': {
        articles: [1, 2].map(article),
        locked: true,
        unlock: { pi: 0.9, freePerDay: 20, message: {} },
      },
    });
    renderWithProviders(<Landing />);
    await userEvent.click(await screen.findByRole('button', { name: 'Pay 0.9 Pi' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('0.9 Pi');
    expect(dialog).toHaveTextContent('Sign in with Pi first');
  });

  it('looks like the app: other tabs ask for Pi sign-in, Home stays on the feed', async () => {
    const fetchMock = mockFetch({ '/public/feed': { articles: [1].map(article) } });
    renderWithProviders(<Landing />);
    await screen.findByText('Lesson 1');
    const [chat] = screen.getAllByRole('button', { name: 'Chat' });
    await userEvent.click(chat);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Sign in to continue');
    expect(within(dialog).getByRole('button', { name: /Sign in with Pi/ })).toBeInTheDocument();
    // Guest mode never calls signed-in endpoints (catalog, reminders, wallet).
    expect(fetchMock.mock.calls.every(([u]) => String(u).includes('/public/feed'))).toBe(true);
  });

  it('has the policy links in the first card, above the articles', async () => {
    mockFetch({ '/public/feed': { articles: [1].map(article) } });
    renderWithProviders(<Landing />);
    const first = await screen.findByText('Lesson 1');
    for (const [name, href] of [
      ['Privacy', '/privacy-policy'],
      ['Terms', '/terms'],
      ['Tokens policy', '/points-policy'],
    ]) {
      const above = screen
        .getAllByRole('link', { name })
        .filter((a) => a.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING);
      expect(above.map((a) => a.getAttribute('href'))).toContain(href);
    }
  });

  it('shows an empty state when there are no articles yet', async () => {
    mockFetch({ '/public/feed': { articles: [] } });
    renderWithProviders(<Landing />);
    expect(await screen.findByText(/Fresh lessons are being prepared/)).toBeInTheDocument();
  });

  it('shows the "Open in Pi Browser" panel when the Pi SDK is unavailable', async () => {
    mockFetch({ '/public/feed': { articles: [] } });
    delete window.Pi;
    renderWithProviders(<Landing />);
    const [button] = await screen.findAllByRole('button', { name: /Sign in with Pi/ });
    await userEvent.click(button);
    await waitFor(() => expect(screen.getByText('Open LifeLamp in Pi Browser')).toBeInTheDocument());
    expect(screen.getByRole('link', { name: /Open in Pi Browser/ })).toBeInTheDocument();
  });

  it('expands an article and renders markdown safely', async () => {
    mockFetch({
      '/public/feed': { articles: [{ ...article(1), body_md: '<img src=x onerror=alert(1)> **safe**' }] },
    });
    const { container } = renderWithProviders(<Landing />);
    await userEvent.click(await screen.findByRole('button', { name: 'See more' }));
    expect(container.querySelector('img[src="x"]')).toBeNull();
    expect(screen.getByText('safe').tagName).toBe('STRONG');
  });

  it('says the server is not answering (not "check your connection") and Try again refetches', async () => {
    let fail = true;
    const fn = vi.fn(async () => {
      if (fail) throw new TypeError('Failed to fetch'); // DNS / CORS / server down look the same to fetch
      return new Response(JSON.stringify({ articles: [article(1)] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fn);
    renderWithProviders(<Landing />);
    expect(await screen.findByText(/server isn't answering/)).toBeInTheDocument();
    fail = false;
    const calls = fn.mock.calls.length;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    // The retry shows the loading state, then the articles.
    expect(await screen.findByText('Lesson 1')).toBeInTheDocument();
    expect(fn.mock.calls.length).toBeGreaterThan(calls);
  });

  it('tells offline, server unreachable and server error apart', () => {
    expect(errorMessageKey({ status: 0 }, false)).toBe('common.offline');
    expect(errorMessageKey({ status: 0 }, true)).toBe('common.serverUnreachable');
    expect(errorMessageKey({ status: 503 }, true)).toBe('common.serverError');
    expect(errorMessageKey({ status: 400 }, true)).toBe('common.error');
  });
});
