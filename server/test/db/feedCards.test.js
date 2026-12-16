import { describe, it, expect, beforeAll } from 'vitest';
import { createTestDb } from '../helpers/pgliteDb.js';

// 0017: sub category choices, W / M repeats, card category, photo queue.
let db;
let band;
const q = async (sql, p) => (await db.query(sql, p)).rows;
const one = async (sql, p) => (await q(sql, p))[0];
const DAY = '2026-12-14';

async function makeUser() {
  return (
    await one(
      `insert into users (pi_uid, pi_username, age_group_id, life_situation, country, preferred_language, created_at)
       values (gen_random_uuid()::text, 'c_' || substr(md5(random()::text),1,10), $1, 'studying', 'LK', 'en',
               now() - interval '3 days') returning id`,
      [band],
    )
  ).id;
}
const catId = async (key) => (await one(`select id from life_categories where key = $1`, [key])).id;
const addCategory = async (u, key) => db.query(`select add_user_category($1, $2)`, [u, await catId(key)]);
const catTopics = async (u, day = DAY) =>
  (await q(`select * from feed_candidates($1, $2::date)`, [u, day]))
    .filter((r) => r.source === 'category')
    .map((r) => r.topic_key);
async function article(topic, status = 'approved') {
  return (
    await one(
      `insert into articles_library (topic_key, feed_type, age_group_id, life_situation, country, language, lesson_index,
         title, summary, body_md, theory_name, discipline, source_refs, confidence, status)
       values ($1, 'weakness', $2, 'any', 'GLOBAL', 'en', 90 + floor(random() * 1000)::int, 't', 's', 'b', 'theory',
               'psychology', '[]', 'high', $3) returning id`,
      [topic, band, status],
    )
  ).id;
}
const err = (p) => p.then(() => null).catch((e) => e.message);

beforeAll(async () => {
  db = await createTestDb();
  band = (await one(`select id from age_groups where key = '18-22'`)).id;
}, 120_000);

describe('sub category choices', () => {
  it('skips un-ticked sub categories and keeps at least one ticked', async () => {
    const u = await makeUser();
    await addCategory(u, 'education_study_skills');
    const cat = await catId('education_study_skills');
    const topics = (
      await q(`select topic_key from category_topics where category_id = $1 and active`, [cat])
    ).map((r) => r.topic_key);
    expect(topics.length).toBeGreaterThan(1);
    const before = await catTopics(u);
    const drop = before[0];
    expect(drop).toBeTruthy();

    await db.query(`select set_user_topic_selection($1, $2, $3)`, [u, cat, [drop]]);
    const after = await catTopics(u);
    expect(after).not.toContain(drop);

    expect(await err(db.query(`select set_user_topic_selection($1, $2, $3)`, [u, cat, topics]))).toMatch(
      /SUBCATEGORY_MIN_ONE/,
    );
    // Ticking everything again clears the stored choices.
    await db.query(`select set_user_topic_selection($1, $2, '{}')`, [u, cat]);
    expect(await q(`select * from user_topic_exclusions where user_id = $1`, [u])).toHaveLength(0);
  });

  it('refuses a category the user has not added', async () => {
    const u = await makeUser();
    const cat = await catId('financial_literacy');
    expect(await err(db.query(`select set_user_topic_selection($1, $2, '{}')`, [u, cat]))).toMatch(
      /CATEGORY_NOT_ADDED/,
    );
  });
});

describe('W / M repeats', () => {
  it('brings a delivered article back after a week, stable for the day, then a week later', async () => {
    const u = await makeUser();
    const a = await article('procrastination');
    expect(await err(db.query(`select set_article_repeat($1, $2, 'week', $3::date)`, [u, a, DAY]))).toMatch(
      /NOT_DELIVERED/,
    );
    await db.query(`select deliver_feed_articles($1, array[$2]::uuid[], $3::date)`, [u, a, DAY]);
    const next = await one(`select set_article_repeat($1, $2, 'week', $3::date) as d`, [u, a, DAY]);
    expect(next.d.toISOString().slice(0, 10)).toBe('2026-12-21');

    const take = (day) => q(`select * from take_repeat_articles($1, $2::date)`, [u, day]);
    expect(await take('2026-12-20')).toHaveLength(0);
    expect(await take('2026-12-21')).toEqual([{ article_id: a, every: 'week' }]);
    expect(await take('2026-12-21')).toHaveLength(1); // same day: still there
    expect(await take('2026-12-22')).toHaveLength(0);
    expect(await take('2026-12-28')).toHaveLength(1);

    // M: a month from the day it is switched; off removes it.
    const m = await one(`select set_article_repeat($1, $2, 'month', '2026-12-28'::date) as d`, [u, a]);
    expect(m.d.toISOString().slice(0, 10)).toBe('2027-01-28');
    await db.query(`select set_article_repeat($1, $2, null, $3::date)`, [u, a, DAY]);
    expect(await q(`select * from user_article_repeats where user_id = $1`, [u])).toHaveLength(0);
  });

  it('does not bring back an archived article', async () => {
    const u = await makeUser();
    const a = await article('procrastination');
    await db.query(`select deliver_feed_articles($1, array[$2]::uuid[], $3::date)`, [u, a, DAY]);
    await db.query(`select set_article_repeat($1, $2, 'week', $3::date)`, [u, a, DAY]);
    await db.query(`update articles_library set status = 'archived' where id = $1`, [a]);
    expect(await q(`select * from take_repeat_articles($1, '2026-12-21'::date)`, [u])).toHaveLength(0);
  });

  it('drops choices and repeats when the account is deleted', async () => {
    const u = await makeUser();
    await addCategory(u, 'education_study_skills');
    const cat = await catId('education_study_skills');
    const a = await article('procrastination');
    await db.query(`select deliver_feed_articles($1, array[$2]::uuid[], $3::date)`, [u, a, DAY]);
    await db.query(`select set_article_repeat($1, $2, 'week', $3::date)`, [u, a, DAY]);
    const t = (
      await one(`select topic_key from category_topics where category_id = $1 and active limit 1`, [cat])
    ).topic_key;
    await db.query(`select set_user_topic_selection($1, $2, $3)`, [u, cat, [t]]);
    await db.query(`select delete_user_account($1)`, [u]);
    expect(await q(`select * from user_article_repeats where user_id = $1`, [u])).toHaveLength(0);
    expect(await q(`select * from user_topic_exclusions where user_id = $1`, [u])).toHaveLength(0);
  });
});

describe('card category and photos', () => {
  it("prefers the user's own category for the card picture", async () => {
    const u = await makeUser();
    const shared = await one(
      `select ct.topic_key from category_topics ct group by ct.topic_key having count(*) > 1 limit 1`,
    );
    const keys = (await q(`select topic_key from category_topics where topic_key = $1`, [shared?.topic_key]))
      .length;
    if (!shared || keys < 2) return; // seed without shared topics: nothing to compare
    const cats = await q(
      `select lc.key from category_topics ct join life_categories lc on lc.id = ct.category_id
        where ct.topic_key = $1 order by lc.sort_order desc`,
      [shared.topic_key],
    );
    await addCategory(u, cats[0].key);
    const r = await one(`select * from feed_card_categories($1, $2)`, [u, [shared.topic_key]]);
    expect(r.key).toBe(cats[0].key);
  });

  it('queues master articles without photos and accepts only Pexels / Unsplash CDN URLs', async () => {
    const a = await article('procrastination');
    const queued = (await q(`select article_id from photo_fill_queue(50)`)).map((r) => r.article_id);
    expect(queued).toContain(a);
    expect(
      await err(
        db.query(
          `insert into article_photos (article_id, position, provider, provider_photo_id, url, photographer)
           values ($1, 1, 'pexels', '1', 'https://evil.example.com/x.jpg', 'A')`,
          [a],
        ),
      ),
    ).toMatch(/check constraint/);
    await db.query(
      `insert into article_photos (article_id, position, provider, provider_photo_id, url, photographer)
       values ($1, 1, 'pexels', '1', 'https://images.pexels.com/photos/1/x.jpeg', 'A')`,
      [a],
    );
    await db.query(`insert into article_photo_state (article_id, status) values ($1, 'done')`, [a]);
    const again = (await q(`select article_id from photo_fill_queue(50)`)).map((r) => r.article_id);
    expect(again).not.toContain(a);
  });
});
