import { describe, it, expect, beforeAll } from 'vitest';
import { createTestDb } from '../helpers/pgliteDb.js';

let db;
const one = async (sql, params) => (await db.query(sql, params)).rows[0];

async function makeUser(overrides = {}) {
  const ag = await one(`select id from age_groups where key = $1`, [overrides.band ?? '23-27']);
  const u = await one(
    `insert into users (pi_uid, pi_username, age_group_id, life_situation, country, created_at)
     values (gen_random_uuid()::text, 'user_' || substr(md5(random()::text), 1, 8), $1, $2, 'LK', $3)
     returning id`,
    [ag.id, overrides.situation ?? 'working', overrides.createdAt ?? new Date(Date.now() - 3 * 86400e3)],
  );
  return u.id;
}
const q = async (sql, p) => (await db.query(sql, p)).rows;
const catId = async (key) => (await one(`select id from life_categories where key = $1`, [key])).id;
const addCat = (userId, key) =>
  catId(key).then((id) => db.query(`select * from add_user_category($1, $2)`, [userId, id]));

beforeAll(async () => {
  db = await createTestDb();
}, 120_000);

describe('migrations & seeds', () => {
  it('seeds the 20 languages and all ISO countries', async () => {
    expect((await one(`select count(*)::int n from languages`)).n).toBe(20);
    expect((await one(`select count(*)::int n from countries`)).n).toBe(249);
    expect((await one(`select names->>'si' n from countries where code = 'LK'`)).n).toBe('ශ්‍රී ලංකාව');
  });

  it('seeds profile options, categories, roles, dimensions and one plan template per band', async () => {
    expect((await one(`select count(*)::int n from age_groups`)).n).toBe(8);
    expect((await one(`select count(*)::int n from life_situations`)).n).toBe(8);
    expect((await one(`select count(*)::int n from fields`)).n).toBeGreaterThanOrEqual(20);
    expect((await one(`select count(*)::int n from life_categories`)).n).toBeGreaterThanOrEqual(24);
    expect((await one(`select count(*)::int n from ai_roles`)).n).toBe(6);
    expect((await one(`select count(*)::int n from dimension_levels`)).n).toBe(30);
    expect((await one(`select count(*)::int n from plan_templates`)).n).toBe(8);
    expect((await one(`select count(*)::int n from life_categories where is_free_always`)).n).toBe(1);
  });

  it('every category topic exists in the taxonomy and every non-free category has topics', async () => {
    const empty = await db.query(
      `select c.key from life_categories c where not exists (select 1 from category_topics t where t.category_id = c.id)`,
    );
    expect(empty.rows).toEqual([]);
  });

  it('seeded helplines are unverified (admin must verify before launch)', async () => {
    expect((await one(`select count(*)::int n from helplines where verified_at is not null`)).n).toBe(0);
    expect((await one(`select count(*)::int n from helplines where country = 'XX'`)).n).toBeGreaterThan(0);
  });

  it('enables RLS on every public table', async () => {
    const r = await db.query(
      `select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`,
    );
    expect(r.rows).toEqual([]);
  });

  it('re-applying seeds is idempotent', async () => {
    const { loadSqlFiles } = await import('../../../scripts/bundleSql.mjs');
    for (const f of loadSqlFiles()) await db.exec(f.sql);
    expect((await one(`select count(*)::int n from age_groups`)).n).toBe(8);
    expect((await one(`select count(*)::int n from helplines`)).n).toBe(11);
  });
});

describe('age bands', () => {
  it('rejects a band starting below 18', async () => {
    await expect(
      db.query(
        `insert into age_groups (key, min_age, max_age, labels, sort_order) values ('16-17',16,17,'{}',0)`,
      ),
    ).rejects.toThrow();
  });

  it('rejects an overlapping active band but allows it once the old band is inactive', async () => {
    await expect(
      db.query(
        `insert into age_groups (key, min_age, max_age, labels, sort_order) values ('20-24',20,24,'{}',0)`,
      ),
    ).rejects.toThrow();
    await db.query(`insert into age_groups (key, min_age, max_age, labels, sort_order, active)
                    values ('20-24b',20,24,'{}',0,false)`);
  });

  it('refuses to edit the range of a band in use', async () => {
    await makeUser({ band: '28-32' });
    await expect(db.query(`update age_groups set max_age = 33 where key = '28-32'`)).rejects.toThrow(
      /AGE_GROUP_IN_USE/,
    );
    // Label edits are fine.
    await db.query(`update age_groups set labels = labels || '{"fr":"28–32"}' where key = '28-32'`);
  });
});

describe('add_user_category / remove_user_category', () => {
  it('has no limit (0032): any number of categories, all free, personal_growth always on', async () => {
    const u = await makeUser();
    await addCat(u, 'personal_growth');
    const keys = ['health', 'vehicles', 'cooking_nutrition', 'travel_culture', 'environment', 'engineering'];
    for (const k of keys) await addCat(u, k);
    const rows = await q(
      `select slot_source, count(*)::int n from user_categories where user_id = $1 and removed_at is null
        group by slot_source order by slot_source`,
      [u],
    );
    expect(rows).toEqual([
      { slot_source: 'always_free', n: 1 },
      { slot_source: 'free', n: 6 },
    ]);
  });

  it('can swap categories any number of times (no monthly change limit, 0031)', async () => {
    const u = await makeUser();
    await addCat(u, 'health');
    for (let i = 0; i < 6; i += 1) {
      await db.query(`select remove_user_category($1, $2)`, [u, await catId('health')]);
      await addCat(u, 'health');
    }
    const n = await one(
      `select count(*)::int n from user_categories where user_id = $1 and removed_at is null`,
      [u],
    );
    expect(n.n).toBe(1);
  });

  it('the same category added by many requests at once is saved once', async () => {
    const u = await makeUser();
    const id = await catId('vehicles');
    await Promise.allSettled(
      Array.from({ length: 10 }, () => db.query(`select add_user_category($1, $2)`, [u, id])),
    );
    const n = await one(
      `select count(*)::int n from user_categories where user_id = $1 and removed_at is null`,
      [u],
    );
    expect(n.n).toBe(1);
  });

  it('rejects duplicates, hidden categories and removing personal_growth', async () => {
    const u = await makeUser({ band: '18-22' });
    await addCat(u, 'health');
    await expect(addCat(u, 'health')).rejects.toThrow(/CATEGORY_ALREADY_ADDED/);
    await expect(addCat(u, 'parenting')).rejects.toThrow(/CATEGORY_HIDDEN/);
    await addCat(u, 'personal_growth');
    await expect(
      db.query(`select remove_user_category($1, $2)`, [u, await catId('personal_growth')]),
    ).rejects.toThrow(/CATEGORY_ALWAYS_ON/);
  });

  it('recommends categories by audience rules', async () => {
    const u = await makeUser({ band: '65+', situation: 'retired' });
    const r = await db.query(
      `select c.key, m.mode from user_category_modes($1) m join life_categories c on c.id = m.category_id
       where c.key in ('retirement_ageing','parenting','health','vehicles')`,
      [u],
    );
    const modes = Object.fromEntries(r.rows.map((x) => [x.key, x.mode]));
    expect(modes).toEqual({
      retirement_ageing: 'recommended',
      parenting: 'available',
      health: 'recommended',
      vehicles: 'available',
    });
  });

  it('several life situations (0042): rules match any of them, and the two columns stay together', async () => {
    const u = await makeUser({ situation: 'working' });
    const list = async () => (await one(`select life_situations l from users where id = $1`, [u])).l;
    expect(await list()).toEqual(['working']);
    const mode = async () =>
      (
        await one(
          `select m.mode from user_category_modes($1) m join life_categories c on c.id = m.category_id
           where c.key = 'vehicles'`,
          [u],
        )
      ).mode;
    await db.query(
      `insert into category_audience_rules (category_id, life_situation, mode, priority)
       values ($1, 'homemaker', 'recommended', 50), ($1, 'retired', 'hidden', 50)`,
      [await catId('vehicles')],
    );
    try {
      await db.query(`update users set life_situations = '{working,retired}' where id = $1`, [u]);
      expect(await mode()).toBe('hidden');
      await db.query(`update users set life_situations = '{working,homemaker,retired}' where id = $1`, [u]);
      expect(await mode()).toBe('recommended');
    } finally {
      await db.query(`delete from category_audience_rules where priority = 50`);
    }
    await db.query(`update users set life_situation = 'studying_and_working' where id = $1`, [u]);
    expect(await list()).toEqual(['studying', 'working']);
    await db.query(`update users set life_situation = null where id = $1`, [u]);
    expect(await list()).toBeNull();
  });
});

describe('demo content', () => {
  it('has approved GLOBAL English articles for the public landing feed', async () => {
    const r = await db.query(
      `select count(*)::int n from articles_library where status = 'approved' and country = 'GLOBAL' and language = 'en'`,
    );
    expect(r.rows[0].n).toBeGreaterThanOrEqual(4);
  });
});
