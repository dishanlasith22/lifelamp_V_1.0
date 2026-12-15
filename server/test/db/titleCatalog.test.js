import { describe, it, expect, beforeAll } from 'vitest';
import { createTestDb } from '../helpers/pgliteDb.js';

describe('0013 title catalog tables', () => {
  let db;
  beforeAll(async () => { db = await createTestDb(); }, 120000);

  it('creates the tables with cascading links and unique positions', async () => {
    const { rows: [c] } = await db.query(`insert into categories (code, name_en, name_si, sort_order)
      values ('01', 'Universe and Space', 'විශ්වය', 1) returning id`);
    const { rows: [s] } = await db.query(`insert into subcategories (category_id, code, name_en, sort_order)
      values ($1, '1.1', 'Big Bang', 1) returning id`, [c.id]);
    await db.query(`insert into article_titles (subcategory_id, title, sort_order) values ($1, 'A', 1)`, [s.id]);
    await expect(db.query(`insert into article_titles (subcategory_id, title, sort_order) values ($1, 'B', 1)`, [s.id]))
      .rejects.toThrow();
    await db.query('delete from categories where id = $1', [c.id]);
    const { rows: [n] } = await db.query('select count(*)::int as n from article_titles');
    expect(n.n).toBe(0);
  });
});

describe('0014 sync_title_catalog', () => {
  let db;
  beforeAll(async () => { db = await createTestDb(); }, 120000);

  it('replaces the catalog, keeps personal_growth and reuses existing topic keys', async () => {
    const { rows: [u] } = await db.query(
      `insert into users (pi_uid, pi_username) values ('u1', 'u1') returning id`);
    const { rows: [old] } = await db.query(`select id from life_categories where key = 'health'`);
    await db.query(`insert into user_categories (user_id, category_id, slot_source) values ($1, $2, 'free')`,
      [u.id, old.id]);

    const { rows: [c] } = await db.query(`insert into categories (code, name_en, name_si, sort_order)
      values ('18', 'Safety, Emergencies and First Aid', 'ආරක්ෂාව', 1) returning id`);
    await db.query(`insert into subcategories (category_id, code, name_en, name_si, sort_order) values
      ($1, '18.1', 'Road Safety', 'මාර්ග', 1), ($1, '18.2', 'Kitchen Fire Basics', null, 2)`, [c.id]);

    const { rows: [{ r }] } = await db.query('select sync_title_catalog() as r');
    expect(r.sub_categories).toBe(2);
    expect(r.new_topics).toBe(1);

    const { rows: cats } = await db.query(
      `select key from life_categories where deleted_at is null and active order by sort_order`);
    expect(cats.map((x) => x.key).sort()).toEqual(['personal_growth', 'safety_emergencies_and_first_aid']);

    const { rows: [t] } = await db.query(
      `select chat_taggable, sensitive, discipline, labels from taxonomy_topics where topic_key = 'kitchen_fire_basics'`);
    expect(t).toMatchObject({ chat_taggable: false, sensitive: true, discipline: 'safety' });
    const { rows: [road] } = await db.query(`select chat_taggable from taxonomy_topics where topic_key = 'road_safety'`);
    expect(road.chat_taggable).toBe(true); // existing topic reused, unchanged

    const { rows: [n] } = await db.query('select count(*)::int as n from user_categories where user_id = $1', [u.id]);
    expect(n.n).toBe(0);

    const { rows: [{ r: again }] } = await db.query('select sync_title_catalog() as r');
    expect(again).toMatchObject({ categories: 2, sub_categories: 2, new_topics: 0, removed_old_categories: 0 });
  });
});
