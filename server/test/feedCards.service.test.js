import { describe, it, expect, vi } from 'vitest';
import { useTestConfig } from './helpers/testConfig.js';
import { fakeDb, opArg } from './helpers/fakeDb.js';

useTestConfig();

let fake;
vi.mock('../src/db.js', () => ({ db: () => fake.client }));
const settings = {};
vi.mock('../src/services/settingsService.js', () => ({
  paymentsEnabled: vi.fn(async () => true),
  getSetting: vi.fn(async (k, d) => settings[k] ?? d),
}));
vi.mock('../src/services/userService.js', () => ({
  getUserById: vi.fn(async () => ({
    id: 'u1',
    age_group_id: 'b1',
    preferred_language: 'si',
    timezone: 'UTC',
  })),
}));
vi.mock('../src/services/geminiService.js', () => ({
  generateJson: vi.fn(),
  AiUnavailableError: class extends Error {},
}));

const { getFeedPage, setRepeat } = await import('../src/services/feedService.js');
const { generateJson } = await import('../src/services/geminiService.js');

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
        users: () => ({ data: { feed_unlocked_at: null } }),
        user_delivered_articles: (ops) => {
          if (ops[0][1] === 'article_id, seq') return { data: [{ article_id: 'si1', seq: 1 }] };
          if (opArg(ops, 'lt', 'delivered_on')) return { count: 0 };
          const byIn = ops.find((o) => o[0] === 'in' && o[1] === 'article_id');
          if (byIn && !byIn[2].includes('si1'))
            return { data: [{ article_id: 'old', feedback: null, articles_library: art('old') }] };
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
        feed_pick: () => ({ data: [] }),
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
      const r = await getFeedPage('u1');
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

  it('shows cards delivered before a language change in the new language, with no AI call', async () => {
    // The user now reads Sinhala; two English cards were delivered earlier today.
    const lib = {
      en1: art('en1', { language: 'en', title: 'Stars' }),
      en2: art('en2', { language: 'en', title: 'Moons' }),
    };
    fake = feedDb({
      delivered: ['en1', 'en2'],
      lib,
      translations: [
        art('si1', { language: 'si', title: 'තරු', translated_from_id: 'en1', machine_translated: true }),
      ],
    });
    const r = await getFeedPage('u1');
    const [stars, moons] = r.cards;
    expect(stars).toMatchObject({ id: 'en1', title: 'තරු', language: 'si', machine_translated: true });
    expect(moons).toMatchObject({ id: 'en2', title: 'Moons', language: 'en' }); // no translation yet
    expect(generateJson).not.toHaveBeenCalled();
  });
});

/**
 * A stateful fake for feed pages: `delivered` = article ids delivered today (in order), `regular` / `skill` = what
 * feed_pick returns, `lib` = articles by id.
 */
function feedDb({
  delivered = [],
  regular = [],
  skill = [],
  lib = {},
  translations = [],
  unlocked = false,
} = {}) {
  const today = delivered.map((id, i) => ({ article_id: id, seq: i + 1, skill: false }));
  const pickCalls = [];
  const fakeArt = (id) => lib[id] ?? art(id, { language: 'si' });
  const f = fakeDb({
    tables: {
      users: () => ({ data: { feed_unlocked_at: unlocked ? '2026-12-01' : null } }),
      user_delivered_articles: (ops) => {
        if (ops[0][1] === 'article_id, seq')
          return { data: today.map(({ article_id, seq }) => ({ article_id, seq })) };
        if (opArg(ops, 'lt', 'delivered_on')) return { count: 0 };
        const ids = ops.find((o) => o[0] === 'in')?.[2] ?? [];
        return {
          data: today
            .filter((r) => ids.includes(r.article_id))
            .reverse()
            .map((r) => ({
              article_id: r.article_id,
              feedback: null,
              skill: r.skill,
              articles_library: fakeArt(r.article_id),
            })),
        };
      },
      user_article_progress: () => ({ data: [] }),
      taxonomy_topics: () => ({ data: [] }),
      user_article_repeats: () => ({ data: [] }),
      article_photos: () => ({ data: [] }),
      article_photo_state: () => ({ data: [] }),
      articles_library: () => ({ data: translations }),
    },
    rpc: {
      feed_pick: (args) => {
        pickCalls.push(args);
        const src = args.p_skill ? skill : regular;
        const taken = new Set([...today.map((r) => r.article_id), ...args.p_exclude]);
        return {
          data: src
            .filter((id) => !taken.has(id))
            .slice(0, args.p_limit)
            .map((id) => ({ article_id: id })),
        };
      },
      deliver_feed_page: ({ p_ids, p_skill }) => {
        for (const id of p_ids)
          today.push({ article_id: id, seq: today.length + 1, skill: p_skill.includes(id) });
        return { data: p_ids.length };
      },
      feed_card_categories: () => ({ data: [] }),
      take_repeat_articles: () => ({ data: [] }),
    },
  });
  f.pickCalls = pickCalls;
  f.today = today;
  return f;
}

const ids = (prefix, n) => Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`);

describe('feed pages (0030: database only, infinite scroll, free limit, skill articles)', () => {
  it('pages of 10 in delivery order, a skill article at every 5th place, no AI', async () => {
    Object.assign(settings, { daily_feed_limit: 20, feed_skill_every: 5 });
    fake = feedDb({ regular: ids('r', 30), skill: ids('s', 10) });
    const p1 = await getFeedPage('u1');
    expect(p1.cards.map((c) => c.id)).toEqual(['r1', 'r2', 'r3', 'r4', 's1', 'r5', 'r6', 'r7', 'r8', 's2']);
    expect(p1.cards.filter((c) => c.skill).map((c) => c.id)).toEqual(['s1', 's2']);
    expect(p1).toMatchObject({ nextOffset: 10, hasMore: true, locked: false, unlock: null });
    const p2 = await getFeedPage('u1', { offset: 10 });
    expect(p2.cards.map((c) => c.id)).toEqual([
      'r9',
      'r10',
      'r11',
      'r12',
      's3',
      'r13',
      'r14',
      'r15',
      'r16',
      's4',
    ]);
    expect(p2.repeats).toEqual([]); // W / M repeats only on the first page
    expect(generateJson).not.toHaveBeenCalled();
  });

  it('a page asked again returns the same cards (stable all day)', async () => {
    Object.assign(settings, { daily_feed_limit: 20, feed_skill_every: 0 });
    fake = feedDb({ regular: ids('r', 30) });
    const a = await getFeedPage('u1');
    const b = await getFeedPage('u1');
    expect(b.cards.map((c) => c.id)).toEqual(a.cards.map((c) => c.id));
    expect(fake.today).toHaveLength(10);
  });

  it('after the free articles of the day the page is locked and carries the unlock offer', async () => {
    Object.assign(settings, {
      daily_feed_limit: 20,
      feed_skill_every: 0,
      feed_lifetime_pi: 0.9,
      feed_unlock_message: { en: 'Pay {{pi}} Pi once' },
    });
    fake = feedDb({ regular: ids('r', 50) });
    await getFeedPage('u1');
    const p2 = await getFeedPage('u1', { offset: 10 });
    expect(p2).toMatchObject({ hasMore: false, locked: true, deliveredToday: 20 });
    expect(p2.unlock).toEqual({
      pi: 0.9,
      message: { en: 'Pay {{pi}} Pi once' },
      freePerDay: 20,
      enabled: true,
    });
    const p3 = await getFeedPage('u1', { offset: 20 });
    expect(p3.cards).toEqual([]);
    expect(fake.today).toHaveLength(20); // nothing more delivered
  });

  it('an unlocked account keeps scrolling past the free articles', async () => {
    Object.assign(settings, { daily_feed_limit: 20, feed_skill_every: 0, feed_unlocked_daily_max: 300 });
    fake = feedDb({ regular: ids('r', 50), unlocked: true });
    await getFeedPage('u1');
    await getFeedPage('u1', { offset: 10 });
    const p3 = await getFeedPage('u1', { offset: 20 });
    expect(p3.cards).toHaveLength(10);
    expect(p3).toMatchObject({ unlocked: true, locked: false, hasMore: true });
  });

  it('says caught up when no more articles exist in the language yet', async () => {
    Object.assign(settings, { daily_feed_limit: 20, feed_skill_every: 0 });
    fake = feedDb({ regular: ids('r', 4) });
    const p = await getFeedPage('u1');
    expect(p.cards).toHaveLength(4);
    expect(p).toMatchObject({ hasMore: false, caughtUp: true, locked: false });
  });
});
