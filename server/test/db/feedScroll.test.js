import { describe, it, expect, beforeAll } from 'vitest';
import { createTestDb } from '../helpers/pgliteDb.js';

// 0030: DB-only feed pages, skill articles, lifetime unlock, articles made ahead.
let db;
let band;
const q = async (sql, p) => (await db.query(sql, p)).rows;
const one = async (sql, p) => (await q(sql, p))[0];
const DAY = '2026-12-19';

async function makeUser(language = 'en') {
  return (
    await one(
      `insert into users (pi_uid, pi_username, age_group_id, life_situation, country, preferred_language, created_at)
       values (gen_random_uuid()::text, 's_' || substr(md5(random()::text),1,10), $1, 'studying', 'LK', $2,
               now() - interval '3 days') returning id`,
      [band, language],
    )
  ).id;
}
const catId = async (key) => (await one(`select id from life_categories where key = $1`, [key])).id;
const addCategory = async (u, key) => db.query(`select add_user_category($1, $2)`, [u, await catId(key)]);
const topicsOf = async (key) =>
  (
    await q(
      `select ct.topic_key from category_topics ct join life_categories lc on lc.id = ct.category_id
        where lc.key = $1 and ct.active order by ct.sort_order, ct.topic_key`,
      [key],
    )
  ).map((r) => r.topic_key);
async function article(topic, lesson, language = 'en') {
  return (
    await one(
      `insert into articles_library (topic_key, feed_type, age_group_id, life_situation, country, language, lesson_index,
         title, summary, body_md, theory_name, discipline, source_refs, confidence, status)
       values ($1, 'weakness', $2, 'any', 'GLOBAL', $3, $4, 't', 's', 'b', 'theory', 'psychology', '[]', 'high', 'approved')
       returning id`,
      [topic, band, language, lesson],
    )
  ).id;
}
const pick = async (u, n, skill = false, exclude = []) =>
  (await q(`select * from feed_pick($1, $2, $3, $4::uuid[])`, [u, n, skill, exclude])).map(
    (r) => r.article_id,
  );

beforeAll(async () => {
  db = await createTestDb();
  band = (await one(`select id from age_groups where key = '18-22'`)).id;
}, 120_000);

describe('feed_pick', () => {
  it("only the user's language, lesson 1 of every topic before lesson 2, round-robin over categories", async () => {
    const u = await makeUser();
    await addCategory(u, 'education_study_skills');
    await addCategory(u, 'financial_literacy');
    const [e1] = await topicsOf('education_study_skills');
    const [f1] = await topicsOf('financial_literacy');
    const e1l2 = await article(e1, 2);
    const e1l1 = await article(e1, 1);
    const f1l1 = await article(f1, 1);
    const si = await article(f1, 2, 'si');
    const got = await pick(u, 10);
    expect(got).not.toContain(si);
    expect(got.slice(0, 2).sort()).toEqual([e1l1, f1l1].sort());
    expect(got.indexOf(e1l2)).toBeGreaterThan(got.indexOf(e1l1));
  });

  it('delivers a page in order and never picks a delivered or excluded article again', async () => {
    const u = await makeUser();
    await addCategory(u, 'education_study_skills');
    const topics = await topicsOf('education_study_skills');
    const ids = [];
    for (const t of topics.slice(0, 3)) ids.push(await article(t, 5)); // lesson 5: no clash with the test above
    const first = await pick(u, 2);
    expect(first).toHaveLength(2);
    await db.query(`select deliver_feed_page($1, $2::uuid[], $3::uuid[], $4::date)`, [
      u,
      [first[1], first[0]],
      [first[0]],
      DAY,
    ]);
    const rows = await q(
      `select article_id, skill from user_delivered_articles where user_id = $1 order by seq`,
      [u],
    );
    expect(rows.map((r) => r.article_id)).toEqual([first[1], first[0]]);
    expect(rows.map((r) => r.skill)).toEqual([false, true]);
    const next = await pick(u, 10, false, [ids.find((i) => !first.includes(i))]);
    expect(next.filter((i) => first.includes(i))).toEqual([]);
    expect(next).not.toContain(ids.find((i) => !first.includes(i)));
  });

  it('skill articles come from the admin skill categories, followed or not', async () => {
    const u = await makeUser();
    await addCategory(u, 'education_study_skills');
    await db.query(
      `update app_settings set value = '["career_growth"]'::jsonb where key = 'feed_skill_categories'`,
    );
    const [c1] = await topicsOf('career_growth');
    const a = await article(c1, 1);
    expect(await pick(u, 5, true)).toContain(a);
    expect(await pick(u, 50, false)).not.toContain(a);
  });
});

describe('lifetime unlock (feed_lifetime payment)', () => {
  it('unlocks once (idempotent), with no points and no wallet change', async () => {
    const u = await makeUser();
    await db.query(`insert into point_wallets (user_id, balance) values ($1, 1000)`, [u]);
    await db.query(
      `insert into pi_u2a_transactions (pi_payment_id, user_id, package_id, amount, points_to_credit, status)
       values ('p-unlock', $1, 'feed_lifetime', 0.9, 0, 'approved')`,
      [u],
    );
    const r1 = (await one(`select complete_pi_payment('p-unlock', 'tx1', null) as r`)).r;
    expect(r1).toMatchObject({ credited: true, unlocked: true, points: 0 });
    const r2 = (await one(`select complete_pi_payment('p-unlock', 'tx1', null) as r`)).r;
    expect(r2.credited).toBe(false);
    expect(
      (await one(`select feed_unlocked_at from users where id = $1`, [u])).feed_unlocked_at,
    ).toBeTruthy();
    expect(Number((await one(`select balance from point_wallets where user_id = $1`, [u])).balance)).toBe(
      1000,
    );
    const notes = await q(`select 1 from notifications where user_id = $1 and type = 'feed_unlocked'`, [u]);
    expect(notes).toHaveLength(1);
  });
});

describe('feed_ahead_plan (catalog)', () => {
  let cdb;
  beforeAll(async () => {
    cdb = await createTestDb();
  }, 120_000);

  it('plans English masters and translations so each followed topic stays ahead of its readers', async () => {
    const one2 = async (sql, p) => (await cdb.query(sql, p)).rows[0];
    const c = await one2(
      `insert into categories (code, name_en, sort_order) values ('01', 'Universe and Space', 1) returning id`,
    );
    const s = await one2(
      `insert into subcategories (category_id, code, name_en, sort_order) values ($1, '1.1', 'Big Bang Basics', 1)
       returning id`,
      [c.id],
    );
    await cdb.query(
      `insert into article_titles (subcategory_id, title, sort_order) values
       ($1, 'T1', 1), ($1, 'T2', 2), ($1, 'T3', 3), ($1, 'T4', 4)`,
      [s.id],
    );
    await cdb.query('select sync_title_catalog()');
    await cdb.query('select sync_topic_lesson_titles()');
    const titles = (
      await cdb.query(`select id from article_titles where subcategory_id = $1 order by sort_order`, [s.id])
    ).rows;
    const b = (await one2(`select id from age_groups where key = '18-22'`)).id;
    const u = (
      await one2(
        `insert into users (pi_uid, pi_username, age_group_id, life_situation, country, preferred_language)
         values ('x1', 'reader1', $1, 'studying', 'LK', 'si') returning id`,
        [b],
      )
    ).id;
    await cdb.query(
      `select add_user_category($1, (select id from life_categories where key = 'universe_and_space'))`,
      [u],
    );
    await cdb.query(
      `insert into articles (title_id, category_id, subcategory_id, slug, title, summary, body_md, theory_name,
         discipline, source_refs, confidence, status)
       values ($1, $2, $3, 'a1', 'T1', 's', 'b', 'th', 'science', '[]', 'high', 'published')`,
      [titles[0].id, c.id, s.id],
    );
    const plan = (await cdb.query(`select * from feed_ahead_plan(2, 50)`)).rows;
    const gen = plan.filter((p) => p.kind === 'generate');
    const tr = plan.filter((p) => p.kind === 'translate');
    expect(gen.map((g) => g.item_id)).toEqual([titles[1].id]); // need 2 masters, 1 exists
    expect(tr).toHaveLength(1); // the one published master, into Sinhala
    expect(tr[0].lang).toBe('si');
    expect((await cdb.query(`select * from feed_ahead_plan(2, 1)`)).rows).toHaveLength(1);
  });
});
