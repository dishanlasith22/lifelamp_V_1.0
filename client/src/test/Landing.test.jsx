import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Landing from '../pages/Landing.jsx';
import { renderWithProviders, mockFetch } from './renderApp.jsx';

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
  it('shows the public feed without auth: first 3 cards readable, the rest gated', async () => {
    const fetchMock = mockFetch({ '/public/feed': { articles: [1, 2, 3, 4, 5].map(article) } });
    renderWithProviders(<Landing />);
    expect(await screen.findByText('Lesson 1')).toBeInTheDocument();
    expect(screen.getByText('Lesson 5')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Read more' })).toHaveLength(3);
    // No Authorization header on the public request.
    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers.Authorization).toBeUndefined();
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
    await userEvent.click(await screen.findByRole('button', { name: 'Read more' }));
    expect(container.querySelector('img[src="x"]')).toBeNull();
    expect(screen.getByText('safe').tagName).toBe('STRONG');
  });
});
