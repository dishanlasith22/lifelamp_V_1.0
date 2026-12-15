import { fireEvent, screen, within } from '@testing-library/react';
import AdminApp from '../admin/AdminApp.jsx';
import { renderWithProviders, mockFetch } from './renderApp.jsx';

// Catalog → Articles → Add article (hand-written or by the AI).
const session = {
  user: { id: 'u1', piUsername: 'boss', role: 'admin', status: 'active' },
  onboardingRequired: false,
  wallet: { balance: 0 },
};
const CAT = '11111111-1111-4111-8111-111111111111';

function setup() {
  return mockFetch({
    '/admin/options/categories': { options: [{ value: CAT, label: 'Universe and Space' }] },
    '/admin/options/taxonomy': { options: [{ value: 'sleep', label: 'Sleep' }] },
    '/admin/r/category_topics': {
      rows: [{ category_id: CAT, topic_key: 'sleep', active: true, article_count: 0 }],
      total: 1,
      page: 1,
      pageSize: 1000,
      meta: { fields: [] },
    },
    '/admin/catalog/articles': { articleId: 'a1', status: 'published', titleId: 't1' },
    '/admin/articles': { articles: [], total: 0, pageSize: 25 },
    '/me': session,
  });
}

async function openForm() {
  renderWithProviders(<AdminApp />, { path: '/admin/catalog', routePath: '/admin/*' });
  fireEvent.click(await screen.findByRole('tab', { name: 'Articles' }));
  const catSel = await screen.findByRole('combobox', { name: 'Category' });
  await screen.findByRole('option', { name: 'Universe and Space' });
  fireEvent.change(catSel, { target: { value: CAT } });
  const sub = await screen.findByRole('combobox', { name: 'Sub category' });
  await screen.findByRole('option', { name: /Sleep/ });
  expect(screen.getByRole('button', { name: 'Add article' })).toBeDisabled();
  fireEvent.change(sub, { target: { value: 'sleep' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add article' }));
  return screen.findByRole('dialog');
}

describe('Catalog: add article', () => {
  beforeEach(() => localStorage.setItem('ll_token', 'test-token'));

  it('hand-written: sends the article with parsed sources and quiz', async () => {
    const fetchFn = setup();
    const d = await openForm();
    const type = (label, value) => fireEvent.change(within(d).getByLabelText(label), { target: { value } });
    type(/^Title/, 'Why Sleep Helps Memory');
    type(/^Summary/, 'Why sleep matters for memory.');
    type(/^Article text/, 'Sleep helps the brain store what you learned during the day.');
    type(/^Theory or field/, 'Memory consolidation');
    type(/^Sources/, 'Why We Sleep | Matthew Walker | 2017\n\n');
    type('Question', 'When does the brain store memories?');
    type(/^Answers/, 'During sleep\nAt lunch');
    type(/^Today’s small action/, 'Go to bed 15 minutes earlier.');
    fireEvent.click(within(d).getByRole('button', { name: 'Save article' }));
    await vi.waitFor(() => {
      const post = fetchFn.mock.calls.find(
        ([u, i]) => String(u).includes('/admin/catalog/articles') && i?.method === 'POST',
      );
      expect(JSON.parse(post[1].body)).toEqual({
        categoryId: CAT,
        topicKey: 'sleep',
        title: 'Why Sleep Helps Memory',
        mode: 'manual',
        article: {
          summary: 'Why sleep matters for memory.',
          body_md: 'Sleep helps the brain store what you learned during the day.',
          theory_name: 'Memory consolidation',
          source_refs: [
            { title: 'Why We Sleep', author_or_org: 'Matthew Walker', year: 2017, type: 'other' },
          ],
          confidence: 'medium',
          quiz: [
            {
              q: 'When does the brain store memories?',
              options: ['During sleep', 'At lunch'],
              answer_index: 0,
              explain: '',
            },
          ],
          action_step: 'Go to bed 15 minutes earlier.',
          dimension_tags: ['knowledge'],
          tags: [],
        },
      });
    });
    expect(await screen.findByText('Article saved and published.')).toBeInTheDocument();
  });

  it('AI: sends only the title and format', async () => {
    const fetchFn = setup();
    const d = await openForm();
    fireEvent.click(within(d).getByRole('radio', { name: 'The AI writes it now' }));
    expect(within(d).queryByLabelText(/^Summary/)).not.toBeInTheDocument();
    fireEvent.change(within(d).getByLabelText(/^Title/), { target: { value: 'Why We Dream' } });
    fireEvent.click(within(d).getByRole('button', { name: 'Write with AI' }));
    await vi.waitFor(() => {
      const post = fetchFn.mock.calls.find(
        ([u, i]) => String(u).includes('/admin/catalog/articles') && i?.method === 'POST',
      );
      expect(JSON.parse(post[1].body)).toEqual({
        categoryId: CAT,
        topicKey: 'sleep',
        title: 'Why We Dream',
        mode: 'ai',
      });
    });
  });
});
