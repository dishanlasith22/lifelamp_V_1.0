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

const { getTodayFeed, setRepeat } = await import('../src/services/feedService.js');

const art = (id, extra = {}) => ({
  id,
  topic_key: 'stars',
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
});
