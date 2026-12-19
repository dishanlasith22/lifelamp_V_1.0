import { describe, it, expect, beforeAll } from 'vitest';
import { createTestDb } from '../helpers/pgliteDb.js';

describe('0013 title catalog tables', () => {
  let db;
  beforeAll(async () => {
    db = await createTestDb();
  }, 120000);

  it('creates the tables with cascading links and unique positions', async () => {
    const {
      rows: [c],
    } = await db.query(`insert into categories (code, name_en, name_si, sort_order)
      values ('01', 'Universe and Space', 'විශ්වය', 1) returning id`);
    const {
      rows: [s],
    } = await db.query(
      `insert into subcategories (category_id, code, name_en, sort_order)
      values ($1, '1.1', 'Big Bang', 1) returning id`,
      [c.id],
    );
    await db.query(`insert into article_titles (subcategory_id, title, sort_order) values ($1, 'A', 1)`, [
      s.id,
    ]);
    await expect(
      db.query(`insert into article_titles (subcategory_id, title, sort_order) values ($1, 'B', 1)`, [s.id]),
    ).rejects.toThrow();
    await db.query('delete from categories where id = $1', [c.id]);
    const {
      rows: [n],
    } = await db.query('select count(*)::int as n from article_titles');
    expect(n.n).toBe(0);
  });
});

describe('0014 sync_title_catalog', () => {
  let db;
  beforeAll(async () => {
    db = await createTestDb();
  }, 120000);

  it('replaces the catalog, keeps personal_growth and reuses existing topic keys', async () => {
    const {
      rows: [u],
    } = await db.query(`insert into users (pi_uid, pi_username) values ('u1', 'u1') returning id`);
    const {
      rows: [old],
    } = await db.query(`select id from life_categories where key = 'health'`);
    await db.query(
      `insert into user_categories (user_id, category_id, slot_source) values ($1, $2, 'free')`,
      [u.id, old.id],
    );

    const {
      rows: [c],
    } = await db.query(`insert into categories (code, name_en, name_si, sort_order)
      values ('18', 'Safety, Emergencies and First Aid', 'ආරක්ෂාව', 1) returning id`);
    await db.query(
      `insert into subcategories (category_id, code, name_en, name_si, sort_order) values
      ($1, '18.1', 'Road Safety', 'මාර්ග', 1), ($1, '18.2', 'Kitchen Fire Basics', null, 2)`,
      [c.id],
    );

    const {
      rows: [{ r }],
    } = await db.query('select sync_title_catalog() as r');
    expect(r.sub_categories).toBe(2);
    expect(r.new_topics).toBe(1);

    const { rows: cats } = await db.query(
      `select key from life_categories where deleted_at is null and active order by sort_order`,
    );
    expect(cats.map((x) => x.key).sort()).toEqual(['personal_growth', 'safety_emergencies_and_first_aid']);

    const {
      rows: [t],
    } = await db.query(
      `select chat_taggable, sensitive, discipline, labels from taxonomy_topics where topic_key = 'kitchen_fire_basics'`,
    );
    expect(t).toMatchObject({ chat_taggable: false, sensitive: true, discipline: 'safety' });
    const {
      rows: [road],
    } = await db.query(`select chat_taggable from taxonomy_topics where topic_key = 'road_safety'`);
    expect(road.chat_taggable).toBe(true); // existing topic reused, unchanged

    const {
      rows: [n],
    } = await db.query('select count(*)::int as n from user_categories where user_id = $1', [u.id]);
    expect(n.n).toBe(0);

    const {
      rows: [{ r: again }],
    } = await db.query('select sync_title_catalog() as r');
    expect(again).toMatchObject({
      categories: 2,
      sub_categories: 2,
      new_topics: 0,
      removed_old_categories: 0,
    });
  });
});

describe('0015 topic lesson titles', () => {
  let db;
  beforeAll(async () => {
    db = await createTestDb();
  }, 120000);

  it('plans lessons from the titles and the feed stops after the last one', async () => {
    const {
      rows: [c],
    } = await db.query(`insert into categories (code, name_en, sort_order)
      values ('01', 'Universe and Space', 1) returning id`);
    const {
      rows: [s],
    } = await db.query(
      `insert into subcategories (category_id, code, name_en, sort_order)
      values ($1, '1.1', 'Big Bang Basics', 1) returning id`,
      [c.id],
    );
    await db.query(
      `insert into article_titles (subcategory_id, title, sort_order) values
      ($1, 'What Was the Big Bang?', 1), ($1, 'How Old Is the Universe?', 2)`,
      [s.id],
    );
    await db.query('select sync_title_catalog()');
    const {
      rows: [{ r }],
    } = await db.query('select sync_topic_lesson_titles() as r');
    expect(r).toMatchObject({ lesson_titles: 2, topics_with_plan: 1 });

    const { rows: plan } = await db.query(
      `select lesson_index, title from topic_lesson_titles where topic_key = 'big_bang_basics' order by 1`,
    );
    expect(plan.map((p) => p.title)).toEqual(['What Was the Big Bang?', 'How Old Is the Universe?']);

    // A user on the new category: lesson 1, then 2, then nothing (2 planned lessons, not max_lessons_per_topic).
    const {
      rows: [ag],
    } = await db.query(`select id from age_groups where key = '23-27'`);
    const {
      rows: [u],
    } = await db.query(
      `insert into users (pi_uid, pi_username, age_group_id, country)
      values ('p1', 'p1', $1, 'LK') returning id`,
      [ag.id],
    );
    const {
      rows: [lc],
    } = await db.query(`select life_category_id as id from categories where code = '01'`);
    await db.query(
      `insert into user_categories (user_id, category_id, slot_source) values ($1, $2, 'free')`,
      [u.id, lc.id],
    );
    const cands = async () =>
      (
        await db.query(
          `select topic_key, lesson_index from feed_candidates($1, current_date + 30)
                        where topic_key = 'big_bang_basics'`,
          [u.id],
        )
      ).rows;
    expect(await cands()).toEqual([{ topic_key: 'big_bang_basics', lesson_index: 1 }]);

    for (const lesson of [1, 2]) {
      const {
        rows: [a],
      } = await db.query(
        `insert into articles_library (topic_key, feed_type, age_group_id, country,
          language, lesson_index, title, summary, body_md, theory_name, discipline, source_refs, confidence, status)
        values ('big_bang_basics', 'world', $1, 'GLOBAL', 'en', $2, 't', 's', 'b', 'th', 'world', '[]', 'high',
          'approved') returning id`,
        [ag.id, lesson],
      );
      await db.query(
        `insert into user_delivered_articles (user_id, article_id, delivered_on)
        values ($1, $2, current_date)`,
        [u.id, a.id],
      );
      if (lesson === 1) expect(await cands()).toEqual([{ topic_key: 'big_bang_basics', lesson_index: 2 }]);
    }
    expect(await cands()).toEqual([]);
  });
});
