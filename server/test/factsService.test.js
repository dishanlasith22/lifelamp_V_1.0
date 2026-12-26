import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useTestConfig } from './helpers/testConfig.js';

useTestConfig();
const { factSentences, findFacts, scorePage, setFactsFetch, setFactsPace } =
  await import('../src/services/factsService.js');
const { buildUserContent, SYSTEM_PROMPT } = await import('../src/services/prompts/articleGenerate.v2.js');

const reply = (pages) => ({ ok: true, status: 200, json: async () => ({ query: { pages } }) });
const italy = {
  pageid: 1,
  index: 1,
  title: 'Italy',
  extract:
    'Italy is a boot shaped country in Europe, covering 301,340 km2, with nearly 59 million inhabitants.',
};
const waits = [];

beforeEach(() => {
  waits.length = 0;
  setFactsPace(0, async (ms) => void waits.push(ms));
});

describe('reference facts', () => {
  it('finds the page of the main subject and adds the sentences with figures', async () => {
    const fetch = vi.fn(async (url) =>
      String(url).includes('generator=search')
        ? reply([italy, { pageid: 2, index: 2, title: 'Boot', extract: 'A boot is footwear.' }])
        : reply([
            {
              ...italy,
              extract: `${italy.extract}\n== Economy ==\nItaly exported goods worth 612 billion euros in 2024.\nThe food is good and loved by many people.\n== References ==\nPage 12 of a book with 300 pages in it.`,
            },
          ]),
    );
    setFactsFetch(fetch);
    const f = await findFacts({ title: 'Italy: The Boot of Europe', subcategory: 'Countries of Europe' });
    expect(new URL(fetch.mock.calls[0][0]).searchParams.get('gsrsearch')).toBe('Italy');
    expect(f.pages[0]).toBe('Italy');
    expect(f.text).toContain('301,340 km2');
    expect(f.text).toContain('612 billion euros in 2024');
    expect(f.text).not.toContain('loved by many');
    expect(f.text).not.toContain('Page 12');
  });

  it('waits as long as Wikipedia asks on 429, then tries again', async () => {
    let n = 0;
    setFactsFetch(async () =>
      n++ ? reply([italy]) : { ok: false, status: 429, headers: new Headers({ 'retry-after': '13' }) },
    );
    expect((await findFacts({ title: 'Italy', subcategory: 'Countries of Europe' })).pages).toEqual([
      'Italy',
    ]);
    expect(waits).toContain(13_000);
  });

  it('a failed lookup or an unrelated page gives no facts and never throws', async () => {
    setFactsFetch(async () => {
      throw new Error('offline');
    });
    expect(await findFacts({ title: 'Italy', subcategory: 'x' })).toBe(null);
    setFactsFetch(async () => reply([{ pageid: 9, title: 'Motor racing', extract: 'Cars.' }]));
    expect(await findFacts({ title: 'Saving Money', subcategory: 'Budgeting' })).toBe(null);
  });

  it('skips disambiguation pages and prefers recent, measured facts when space is short', () => {
    expect(scorePage({ ...italy, pageprops: { disambiguation: '' } }, 'Italy', '')).toBe(0);
    const text =
      'The town had a small market in 1204 near a river.\nThe population was 58 million people in 2024 there.';
    expect(factSentences(text, 60)).toEqual(['The population was 58 million people in 2024 there.']);
  });

  it('the prompt carries the facts as data, or says there are none', () => {
    const base = { title: 'Italy', category: 'c', subcategory: 's', discipline: 'world', siblings: [] };
    expect(buildUserContent({ ...base, facts: 'F1' })).toContain('<reference>\nF1\n</reference>');
    expect(buildUserContent(base)).toContain('REFERENCE FACTS: none found');
    expect(SYSTEM_PROMPT).toContain('FACTS FIRST');
  });
});
