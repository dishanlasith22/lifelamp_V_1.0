import { describe, it, expect, vi } from 'vitest';
import { useTestConfig } from './helpers/testConfig.js';
import { fakeDb } from './helpers/fakeDb.js';

useTestConfig();

let fake;
vi.mock('../src/db.js', () => ({ db: () => fake.client }));
vi.mock('../src/services/settingsService.js', () => ({ getSetting: vi.fn(async (_k, d) => d) }));
vi.mock('../src/services/userService.js', () => ({
  getUserById: vi.fn(async () => ({
    id: 'u1',
    age_group_id: 'b1',
    preferred_language: 'si',
    timezone: 'UTC',
  })),
}));
vi.mock('../src/services/aiUsageService.js', () => ({ countCallsToday: vi.fn(async () => 0) }));
vi.mock('../src/services/catalogArticleService.js', async (orig) => ({
  ...(await orig()),
  translateCatalogArticle: vi.fn(async () => ({ status: 'created' })),
}));

const { getTodayFeed, setRepeat, drainBackgroundJobs } = await import('../src/services/feedService.js');
const { translateCatalogArticle } = await import('../src/services/catalogArticleService.js');

const art = (id, extra = {}) => ({
  id,
  topic_key: 'stars',
  language: 'si',
  title: `Title ${id}`,
  summary: 's',
  body_md: 'b',
  translated_from_id: null,
  ...extra,
});

describe('feed cards', () => {
  it("adds the main category, photos of the master, the W / M setting and today's repeats", async () => {
    const takeArgs = [];
    fake = fakeDb({
      tables: {
        user_delivered_articles: (ops) => {
          const byIn = ops.find((o) => o[0] === 'in' && o[1] === 'article_id');
          if (byIn) return { data: [{ article_id: 'old', feedback: null, articles_library: art('old') }] };
          return {
            data: [
              {
                article_id: 'si1',
                feedback: 'helpful',
                articles_library: art('si1', { translated_from_id: 'en1' }),
              },
            ],
          };
        },
        user_article_progress: () => ({ data: [] }),
        taxonomy_topics: () => ({ data: [{ topic_key: 'stars', labels: { en: 'Stars', si: 'තරු' } }] }),
        user_article_repeats: () => ({ data: [{ article_id: 'si1', every: 'month' }] }),
        article_photos: (ops) => {
          const ids = ops.find((o) => o[0] === 'in')?.[2] ?? [];
          return {
            data: ids.includes('en1')
              ? [
                  {
                    article_id: 'en1',
                    position: 1,
                    provider: 'pexels',
                    url: 'https://images.pexels.com/1',
                    photographer: 'Ana',
                  },
                ]
              : [],
          };
        },
        article_photo_state: () => ({ data: [] }),
      },
      rpc: {
        feed_candidates: () => ({ data: [] }),
        feed_card_categories: () => ({
          data: [
            {
              topic_key: 'stars',
              key: 'universe',
              labels: { en: 'Universe' },
              icon: 'star',
              image_url: 'https://cdn/u.jpg',
            },
          ],
        }),
        take_repeat_articles: (args) => {
          takeArgs.push(args);
          return { data: [{ article_id: 'old', every: 'week' }] };
        },
      },
    });
    {
      const r = await getTodayFeed('u1');
      expect(r.cards).toHaveLength(1);
      const c = r.cards[0];
      expect(c.category).toEqual({
        key: 'universe',
        labels: { en: 'Universe' },
        icon: 'star',
        imageUrl: 'https://cdn/u.jpg',
      });
      expect(c.topic_labels.si).toBe('තරු');
      expect(c.photos).toHaveLength(1); // the Sinhala translation shows its English master's photos
      expect(c.master_id).toBe('en1');
      expect(c.repeat).toBe('month');
      expect(c).not.toHaveProperty('translated_from_id');
      expect(r.repeats.map((x) => [x.id, x.repeatShown])).toEqual([['old', 'week']]);
      expect(takeArgs[0]).toMatchObject({ p_user_id: 'u1' });
    }
  });

  it("setRepeat passes the user's local day to the database", async () => {
    const calls = [];
    fake = fakeDb({
      rpc: {
        set_article_repeat: (args) => {
          calls.push(args);
          return { data: '2026-12-23' };
        },
      },
    });
    expect(await setRepeat('u1', 'a1', 'week')).toEqual({ repeat: 'week', nextOn: '2026-12-23' });
    expect(calls[0]).toMatchObject({ p_user_id: 'u1', p_article_id: 'a1', p_every: 'week' });
    expect(calls[0].p_day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('shows cards delivered before a language change in the new language, translating missing ones', async () => {
    // The user now reads Sinhala; two English cards were delivered earlier today.
    fake = fakeDb({
      tables: {
        user_delivered_articles: (ops) =>
          ops.find((o) => o[0] === 'in')
            ? { data: [] }
            : {
                data: [
                  {
                    article_id: 'en1',
                    feedback: null,
                    articles_library: art('en1', { language: 'en', title: 'Stars' }),
                  },
                  {
                    article_id: 'en2',
                    feedback: null,
                    articles_library: art('en2', { language: 'en', title: 'Moons' }),
                  },
                ],
              },
        user_article_progress: () => ({ data: [] }),
        taxonomy_topics: () => ({ data: [] }),
        user_article_repeats: () => ({ data: [] }),
        article_photos: () => ({ data: [] }),
        article_photo_state: () => ({ data: [] }),
        articles_library: (ops) =>
          ops.find((o) => o[0] === 'eq' && o[1] === 'language')
            ? {
                data: [
                  art('si1', {
                    language: 'si',
                    title: 'තරු',
                    translated_from_id: 'en1',
                    machine_translated: true,
                  }),
                ],
              }
            : {
                data: [
                  { id: 'en1', status: 'approved', catalog_mirror: true },
                  { id: 'en2', status: 'approved', catalog_mirror: true },
                ],
              },
      },
      rpc: {
        feed_candidates: () => ({ data: [] }),
        feed_card_categories: () => ({ data: [] }),
        take_repeat_articles: () => ({ data: [] }),
      },
    });
    const r = await getTodayFeed('u1');
    await drainBackgroundJobs();
    const [stars, moons] = r.cards;
    expect(stars).toMatchObject({ id: 'en1', title: 'තරු', language: 'si', machine_translated: true });
    expect(moons).toMatchObject({ id: 'en2', title: 'Moons', language: 'en' }); // not translated yet
    expect(r.translating).toBe(1);
    expect(translateCatalogArticle).toHaveBeenCalledWith('en2', 'si', { userId: 'u1' });
  });
});
