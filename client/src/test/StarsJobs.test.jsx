import { describe, it, expect, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StarsJobs } from '../components/stars/StarsJobs.jsx';
import { renderWithProviders, mockFetch } from './renderApp.jsx';
import i18n from '../lib/i18n.js';

beforeEach(() => i18n.changeLanguage('en'));

const summary = (target = null) => ({
  jobs: {
    version: 1,
    weights: { traits: 0.5, methods: 0.3, life: 0.2 },
    top: [
      { key: 'mechanic', labels: { en: 'Vehicle mechanic' }, total: 71, parts: { traits: 80, methods: 60, life: null } },
      { key: 'teacher', labels: { en: 'School teacher' }, total: 40, parts: { traits: 30, methods: 50, life: null } },
    ],
    all: [
      { key: 'teacher', labels: { en: 'School teacher' } },
      { key: 'mechanic', labels: { en: 'Vehicle mechanic' } },
    ],
    target,
    lifeTraits: 0,
    feed: true,
    limits: { target: 3, auto: 2 },
    lessons: [{ topicKey: 'public_speaking', labels: { en: 'Public speaking' } }],
  },
});
const detail = (key) => ({
  match: {
    key,
    total: key === 'teacher' ? 40 : 71,
    labels: { en: key === 'teacher' ? 'School teacher' : 'Vehicle mechanic' },
    weights: { traits: 0.5, methods: 0.3, life: 0.2 },
    target: false,
    parts: {
      traits: {
        score: key === 'teacher' ? 30 : 80,
        rows: [{ trait: 'patience', weight: 3, rating: 2, tendency: false, fit: 0.25, gap: true }],
      },
      methods: {
        score: 50,
        matched: 1,
        available: 2,
        rows: [
          { key: 'lagna_10th', graha: 'jupiter', agreement: 60, match: 1, fields: ['teaching'] },
          { key: 'dasamsa', graha: 'saturn', agreement: 40, match: 0, fields: [] },
        ],
      },
      life: { score: null, rows: [] },
    },
    gaps: ['patience'],
  },
});

describe('StarsJobs', () => {
  it('shows the best job’s three bars, a gap, and switches job from the dropdown', async () => {
    mockFetch({
      '/horoscope/jobs/teacher': detail('teacher'),
      '/horoscope/jobs/mechanic': detail('mechanic'),
      '/horoscope/jobs': summary(),
    });
    renderWithProviders(<StarsJobs />, { path: '/stars' });
    const traits = await screen.findByRole('progressbar', { name: 'Chart traits' });
    expect(traits).toHaveAttribute('aria-valuenow', '80');
    expect(screen.getByRole('progressbar', { name: 'Real life (from chat)' })).toHaveAttribute(
      'aria-valuetext',
      'No data',
    );
    expect(screen.getByText('1 of the 2 methods with data point to this kind of work.')).toBeInTheDocument();
    expect(screen.getByText('gap')).toBeInTheDocument();
    expect(screen.getByText(/Tell LifeLamp in chat/)).toBeInTheDocument();
    expect(screen.getByText('Public speaking')).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText('Choose a job'), 'teacher');
    expect(await screen.findByRole('progressbar', { name: 'Overall match' })).toHaveAttribute('aria-valuenow', '40');
  });

  it('“Prepare me for this job” saves the chosen job', async () => {
    const fetch = mockFetch({
      '/horoscope/jobs/target': summary('mechanic'),
      '/horoscope/jobs/mechanic': detail('mechanic'),
      '/horoscope/jobs': summary(),
    });
    renderWithProviders(<StarsJobs />, { path: '/stars' });
    await userEvent.click(await screen.findByRole('button', { name: /Prepare me for this job/ }));
    const put = fetch.mock.calls.find(([u, init]) => String(u).includes('/target') && init?.method === 'PUT');
    expect(JSON.parse(put[1].body)).toEqual({ jobKey: 'mechanic' });
    expect(await screen.findByRole('button', { name: /Preparing for this job/ })).toBeInTheDocument();
  });
});
