import { describe, it, expect, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FeedCard } from '../components/FeedCard.jsx';
import Home from '../pages/Home.jsx';
import { renderWithProviders, mockFetch } from './renderApp.jsx';
import i18n from '../lib/i18n.js';

beforeEach(() => i18n.changeLanguage('en'));

const card = {
  id: 'a1',
  topic_key: 'procrastination',
  topic_labels: { en: 'Beating procrastination' },
  lesson_index: 2,
  title: 'The two-minute rule',
  summary: 'Start tiny.',
  body_md: 'Body text here.',
  theory_name: 'Temporal Motivation Theory',
  discipline: 'psychology',
  source_refs: [{ title: 'The Procrastination Equation', author_or_org: 'Piers Steel', year: 2011 }],
  quiz: [
    {
      q: 'What helps most?',
      options: ['Waiting for motivation', 'Starting small'],
      answer_index: 1,
      explain: 'Action creates motivation.',
    },
  ],
  action_step: 'Work on one task for two minutes.',
  dimension_tags: ['attitude'],
  feedback: null,
  progress: null,
};

const posted = (fetchMock, path) =>
  fetchMock.mock.calls
    .filter(([url, init]) => String(url).includes(path) && init?.method === 'POST')
    .map(([, init]) => JSON.parse(init.body));

describe('FeedCard', () => {
  it('opening "See more" completes the lesson once', async () => {
    const fetchMock = mockFetch({ '/progress': { pointsAwarded: 1 } });
    renderWithProviders(<FeedCard card={card} />);
    await userEvent.click(screen.getByRole('button', { name: 'See more' }));
    await userEvent.click(screen.getByRole('button', { name: 'See less' }));
    await userEvent.click(screen.getByRole('button', { name: 'See more' }));
    await waitFor(() => expect(posted(fetchMock, '/feed/a1/progress')).toEqual([{ read: true }]));
  });

  it('does not send it again for a lesson already read', async () => {
    const fetchMock = mockFetch({ '/progress': { pointsAwarded: 0 } });
    renderWithProviders(<FeedCard card={{ ...card, progress: { readAt: '2026-12-16T08:00:00Z' } }} />);
    await userEvent.click(screen.getByRole('button', { name: 'See more' }));
    expect(posted(fetchMock, '/feed/a1/progress')).toEqual([]);
  });

  it('shows no quiz and no action step under the article', async () => {
    mockFetch({ '/progress': { pointsAwarded: 0 } });
    renderWithProviders(<FeedCard card={card} />);
    expect(screen.getByText('Beating procrastination')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'See more' }));
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByText('Starting small')).toBeNull();
    expect(screen.queryByText('Work on one task for two minutes.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'I did it' })).toBeNull();
  });

  it('looks like a post: category picture, title, sub category, text above the photos, photo credit', () => {
    renderWithProviders(
      <FeedCard
        card={{
          ...card,
          category: {
            key: 'study',
            labels: { en: 'Study' },
            icon: 'book',
            imageUrl: 'https://cdn.test/study.jpg',
          },
          photos: [
            {
              provider: 'pexels',
              url: 'https://images.pexels.com/photos/1/a.jpeg',
              alt: 'A desk',
              photographer: 'Ana',
              photographerUrl: 'https://www.pexels.com/@ana',
              providerUrl: 'https://www.pexels.com',
            },
            {
              provider: 'unsplash',
              url: 'https://images.unsplash.com/photo-2',
              alt: 'A clock',
              photographer: 'Ben',
              photographerUrl: 'https://unsplash.com/@ben?utm_source=lifelamp&utm_medium=referral',
              providerUrl: 'https://unsplash.com/?utm_source=lifelamp&utm_medium=referral',
            },
          ],
        }}
      />,
    );
    const article = screen.getByRole('article');
    expect(screen.getByRole('heading', { name: 'The two-minute rule' })).toBeInTheDocument();
    expect(screen.getByText('Beating procrastination')).toBeInTheDocument();
    expect(article.querySelector('img[src="https://cdn.test/study.jpg"]')).not.toBeNull();
    const text = screen.getByTestId('article-text');
    const photo = screen.getByRole('img', { name: 'A desk' });
    // The article text comes before the photos.
    expect(text.compareDocumentPosition(photo) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ana' })).toHaveAttribute('href', 'https://www.pexels.com/@ana');
    expect(screen.getByRole('link', { name: 'Unsplash' })).toHaveAttribute(
      'href',
      'https://unsplash.com/?utm_source=lifelamp&utm_medium=referral',
    );
    expect(screen.queryByRole('button', { name: 'Not helpful' })).toBeNull();
  });

  it('turns W and M on and off', async () => {
    const fetchMock = mockFetch({ '/repeat': { repeat: 'week' } });
    renderWithProviders(<FeedCard card={card} />);
    const w = screen.getByRole('button', { name: 'Show this again in a week' });
    const m = screen.getByRole('button', { name: 'Show this again in a month' });
    expect(w).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(w);
    await waitFor(() => expect(w).toHaveAttribute('aria-pressed', 'true'));
    expect(await screen.findByText(/come back every week/)).toBeInTheDocument();
    await userEvent.click(m); // M replaces W
    await waitFor(() => expect(m).toHaveAttribute('aria-pressed', 'true'));
    expect(w).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(m); // off
    await waitFor(() => expect(m).toHaveAttribute('aria-pressed', 'false'));
    const puts = fetchMock.mock.calls
      .filter(([url, init]) => String(url).includes('/feed/a1/repeat') && init?.method === 'PUT')
      .map(([, init]) => JSON.parse(init.body));
    expect(puts).toEqual([{ every: 'week' }, { every: 'month' }, { every: null }]);
  });

  it('sends useful feedback and an error report', async () => {
    const fetchMock = mockFetch({ '/feedback': { __status: 204, body: null }, '/reports': { reports: 1 } });
    renderWithProviders(<FeedCard card={card} />);
    await userEvent.click(screen.getByRole('button', { name: 'Useful' }));
    expect(posted(fetchMock, '/feed/a1/feedback')).toEqual([{ feedback: 'helpful' }]);
    await userEvent.click(screen.getByRole('button', { name: 'Report' }));
    await userEvent.click(screen.getByRole('button', { name: 'Send report' }));
    expect(await screen.findByText(/Our team will check this lesson/)).toBeInTheDocument();
    expect(posted(fetchMock, '/reports')[0]).toMatchObject({
      targetType: 'article',
      targetId: 'a1',
      reason: 'wrong_information',
    });
  });
});

const page = (over = {}) => ({
  cards: [card],
  repeats: [],
  ads: [],
  offset: 0,
  nextOffset: 1,
  hasMore: false,
  locked: false,
  caughtUp: false,
  unlocked: false,
  freePerDay: 20,
  deliveredToday: 1,
  unlock: null,
  ...over,
});

describe('Home feed', () => {
  it("shows today's cards and the free count, with no AI placeholders", async () => {
    mockFetch({ '/me/categories': { categories: [] }, '/feed/today': page() });
    renderWithProviders(<Home />, { path: '/home' });
    expect(await screen.findByText('The two-minute rule')).toBeInTheDocument();
    expect(screen.getByText('1 of 20 free today')).toBeInTheDocument();
    expect(screen.queryByText('Preparing a new lesson for you…')).toBeNull();
  });

  it('shows W / M repeats first, marked as coming back', async () => {
    mockFetch({
      '/me/categories': { categories: [] },
      '/feed/today': page({
        repeats: [{ ...card, id: 'r1', title: 'Old lesson', repeat: 'week', repeatShown: 'week' }],
      }),
    });
    renderWithProviders(<Home />, { path: '/home' });
    expect(await screen.findByText('Old lesson')).toBeInTheDocument();
    expect(screen.getByText(/Again this week/)).toBeInTheDocument();
    const headings = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(headings.indexOf('Old lesson')).toBeLessThan(headings.indexOf('The two-minute rule'));
    expect(screen.getByText('1 of 20 free today')).toBeInTheDocument(); // repeats are extra
  });

  it('loads the next page, marks skill articles, then offers the lifetime unlock with the admin text', async () => {
    const fetch = mockFetch({
      '/me/categories': { categories: [] },
      '/feed/today': (url) =>
        String(url).includes('offset=1')
          ? page({
              cards: [{ ...card, id: 'a2', title: 'Skill lesson', skill: true }],
              offset: 1,
              nextOffset: 2,
              deliveredToday: 20,
              locked: true,
              unlock: {
                pi: 0.9,
                freePerDay: 20,
                message: { en: 'Pay {{pi}} Pi once. {{free}} free a day.' },
              },
            })
          : page({ hasMore: true }),
    });
    renderWithProviders(<Home />, { path: '/home' });
    await userEvent.click(await screen.findByRole('button', { name: 'Show more' }));
    expect(await screen.findByText('Skill lesson')).toBeInTheDocument();
    expect(screen.getByText(/Skill boost/)).toBeInTheDocument();
    expect(fetch.mock.calls.some(([u]) => String(u).includes('/feed/today?offset=1'))).toBe(true);
    expect(screen.getByText(/You've read today's 20 free articles/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Pay 0.9 Pi' }));
    expect(await screen.findByText('Pay 0.9 Pi once. 20 free a day.')).toBeInTheDocument();
  });

  it('shows an empty state with starter lessons when nothing is available', async () => {
    mockFetch({
      '/me/categories': { categories: [] },
      '/feed/today': page({ cards: [], deliveredToday: 0, caughtUp: true }),
      '/public/feed': { articles: [{ ...card, id: 's1', title: 'Starter lesson' }] },
    });
    renderWithProviders(<Home />, { path: '/home' });
    expect(await screen.findByText('No lessons yet')).toBeInTheDocument();
    expect(await screen.findByText('Starter lesson')).toBeInTheDocument();
  });
});
