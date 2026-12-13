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
  it('runs the quiz, saves the score and the action, and shows growth points', async () => {
    const fetchMock = mockFetch({ '/progress': { pointsAwarded: 1 } });
    renderWithProviders(<FeedCard card={card} />);
    expect(screen.getByText('Beating procrastination')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Read more' }));
    await userEvent.click(screen.getByRole('radio', { name: 'Starting small' }));
    await userEvent.click(screen.getByRole('button', { name: 'Check' }));
    expect(await screen.findByText('You got 1 of 1')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'I did it' }));
    expect(await screen.findByText('Done. Well done!')).toBeInTheDocument();
    expect(posted(fetchMock, '/feed/a1/progress')).toEqual([{ quizScore: 1 }, { actionDone: true }]);
    await waitFor(() => expect(screen.getByText(/\+2 growth points/)).toBeInTheDocument());
  });

  it('sends helpful feedback and an error report', async () => {
    const fetchMock = mockFetch({ '/feedback': { __status: 204, body: null }, '/reports': { reports: 1 } });
    renderWithProviders(<FeedCard card={card} />);
    await userEvent.click(screen.getByRole('button', { name: 'Helpful' }));
    expect(posted(fetchMock, '/feed/a1/feedback')).toEqual([{ feedback: 'helpful' }]);
    await userEvent.click(screen.getByRole('button', { name: 'Report an error' }));
    await userEvent.click(screen.getByRole('button', { name: 'Send report' }));
    expect(await screen.findByText(/Our team will check this lesson/)).toBeInTheDocument();
    expect(posted(fetchMock, '/reports')[0]).toMatchObject({
      targetType: 'article',
      targetId: 'a1',
      reason: 'wrong_information',
    });
  });
});

describe('Home feed', () => {
  it('shows today\'s cards and a "preparing" placeholder', async () => {
    mockFetch({
      '/me/categories': { categories: [] },
      '/feed/today': { cards: [card], preparing: 1, limit: 5, limitReached: false },
    });
    renderWithProviders(<Home />, { path: '/home' });
    expect(await screen.findByText('The two-minute rule')).toBeInTheDocument();
    expect(screen.getByText('Preparing a new lesson for you…')).toBeInTheDocument();
    expect(screen.getByText('1 of 5 today')).toBeInTheDocument();
  });

  it('shows an empty state with starter lessons when nothing is available', async () => {
    mockFetch({
      '/me/categories': { categories: [] },
      '/feed/today': { cards: [], preparing: 0, limit: 5, limitReached: false },
      '/public/feed': { articles: [{ ...card, id: 's1', title: 'Starter lesson' }] },
    });
    renderWithProviders(<Home />, { path: '/home' });
    expect(await screen.findByText('No lessons yet')).toBeInTheDocument();
    expect(await screen.findByText('Starter lesson')).toBeInTheDocument();
  });
});
