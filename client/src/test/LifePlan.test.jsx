import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import LifePlan from '../pages/LifePlan.jsx';
import { LifeFlowchart } from '../components/plan/LifeFlowchart.jsx';
import { renderWithProviders, mockFetch } from './renderApp.jsx';

const dims = ['language', 'thinking', 'attitude', 'knowledge', 'skills', 'values'].map((key, i) => ({
  key,
  labels: { en: key[0].toUpperCase() + key.slice(1) },
  points: 0,
  level: key === 'skills' ? 2 : 1,
  levelLabels: { en: key === 'skills' ? 'Building' : 'Starting' },
  progress: { lessons_completed: 1, actions_done: 0, reflections: 0 },
  nextLevel: {
    level: 3,
    labels: { en: 'Growing' },
    criteria: { lessons_completed: 8, actions_done: 4, reflections: 3 },
  },
  sortOrder: i,
}));
const node = (id, dimension, status, title, extra = {}) => ({
  id,
  dimension,
  stage: status === 'active' ? 'now' : status === 'horizon' ? 'horizon' : 'next',
  title: { en: title },
  description: { en: `${title} description` },
  sortOrder: Number(id.slice(1)),
  parentId: null,
  status,
  personalizedText: null,
  completedAt: null,
  currentTemplate: true,
  topics: [],
  ...extra,
});
const planData = {
  hasTemplate: true,
  weekStart: '2026-12-14',
  reflectionSubmitted: false,
  dimensions: dims,
  nodes: [
    node('n1', 'skills', 'active', 'Manage your time', {
      topics: [{ topicKey: 'time_management', labels: { en: 'Time management' }, done: true }],
    }),
    node('n2', 'skills', 'upcoming', 'Learn a new practical skill'),
    node('n3', 'values', 'completed', 'Keep your word'),
    node('n4', 'values', 'horizon', 'A balanced, meaningful life'),
  ],
};
const me = {
  user: { id: 'u1', piUsername: 'p', status: 'active' },
  onboardingRequired: false,
  wallet: { balance: 0 },
};
const reflection = {
  weekStart: '2026-12-14',
  dimensions: ['language', 'thinking', 'attitude'],
  submitted: false,
  answers: null,
};

describe('Life plan page (list view)', () => {
  beforeEach(() => {
    localStorage.setItem('ll_token', 't');
    localStorage.setItem('ll_plan_view', 'list');
  });

  it('shows dimension levels, the life story columns and filters by dimension', async () => {
    mockFetch({ '/plan': planData, '/reflection/current': reflection, '/me': me });
    renderWithProviders(<LifePlan />, { path: '/plan' });
    expect(await screen.findByRole('meter', { name: 'Skills' })).toHaveAttribute('aria-valuenow', '2');
    expect(screen.getByText('Done')).toBeInTheDocument();
    expect(screen.getByText('Horizon')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Keep your word/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Skills', pressed: false }));
    expect(screen.queryByRole('button', { name: /Keep your word/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /A balanced, meaningful life/ })).toBeInTheDocument(); // horizon stays
  });

  it('opens the node drawer, marks a step done and personalizes it', async () => {
    const fetchMock = mockFetch({
      '/plan/nodes/n1/status': { status: 'completed', pointsAwarded: 3 },
      '/plan/nodes/n1/personalize': { personalizedText: 'Why it matters.\n\n- Plan at 8pm', cached: false },
      '/plan': planData,
      '/reflection/current': reflection,
      '/me': me,
    });
    renderWithProviders(<LifePlan />, { path: '/plan' });
    await userEvent.click(await screen.findByRole('button', { name: /Manage your time/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Manage your time' });
    expect(within(dialog).getByText('Time management')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Lesson completed')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Make this step mine' }));
    expect(await within(dialog).findByText('Plan at 8pm')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Mark as done' }));
    expect(await within(dialog).findByText('+3 growth points')).toBeInTheDocument();
    const statusCall = fetchMock.mock.calls.find(([u]) => String(u).includes('/status'));
    expect(JSON.parse(statusCall[1].body)).toEqual({ status: 'completed' });
  });

  it('weekly reflection: submits answers and shows helplines when crisis words are detected', async () => {
    const fetchMock = mockFetch({
      '/reflection/current': reflection,
      '/reflection': {
        __status: 201,
        body: {
          pointsAwarded: 2,
          nodesActivated: 0,
          crisis: { helplines: [{ country: 'LK', name: 'CCCline', phone: '1333' }] },
        },
      },
      '/plan': planData,
      '/me': me,
    });
    renderWithProviders(<LifePlan />, { path: '/plan' });
    const box = await screen.findByLabelText('What is one decision you thought through carefully this week?');
    await userEvent.type(box, 'Chose a course');
    await userEvent.click(screen.getByRole('button', { name: 'Save reflection' }));
    expect(await screen.findByText('Thank you for reflecting! +2 growth points')).toBeInTheDocument();
    expect(screen.getByText('CCCline')).toBeInTheDocument();
    const post = fetchMock.mock.calls.find(
      ([u, i]) => String(u).endsWith('/reflection') && i?.method === 'POST',
    );
    expect(JSON.parse(post[1].body).answers).toEqual([
      { dimension: 'language', answer: '' },
      { dimension: 'thinking', answer: 'Chose a course' },
      { dimension: 'attitude', answer: '' },
    ]);
  });

  it('explains when there is no plan template for the profile', async () => {
    mockFetch({ '/plan': { ...planData, hasTemplate: false, nodes: [] }, '/me': me });
    renderWithProviders(<LifePlan />, { path: '/plan' });
    expect(await screen.findByText('Your plan is not ready yet')).toBeInTheDocument();
  });
});

describe('LifeFlowchart', () => {
  beforeAll(() => {
    globalThis.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    globalThis.DOMMatrixReadOnly ??= class {
      constructor() {
        this.m22 = 1;
      }
    };
  });

  it('renders the columns and every visible step, and selects a step on click', async () => {
    const onSelect = vi.fn();
    renderWithProviders(
      <LifeFlowchart nodes={planData.nodes} dimensions={dims} filter={null} onSelect={onSelect} />,
    );
    expect(await screen.findByText('Next steps')).toBeInTheDocument();
    for (const n of planData.nodes) expect(screen.getByText(n.title.en)).toBeInTheDocument();
    // Plain click: user-event's mousedown has no `view` in jsdom, which d3-zoom (inside React Flow) needs.
    fireEvent.click(screen.getByText('Learn a new practical skill'));
    await waitFor(() => expect(onSelect).toHaveBeenCalledWith('n2'));
  });
});
