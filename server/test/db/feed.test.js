import { describe, it, expect, beforeAll } from 'vitest';
import { createTestDb } from '../helpers/pgliteDb.js';

let db;
let band; // 18-22
let band2; // 23-27
const q = async (sql, p) => (await db.query(sql, p)).rows;
const one = async (sql, p) => (await q(sql, p))[0];
const DAY = '2026-12-14';

async function makeUser({ language = 'en', country = 'LK', ageGroup = band, situation = 'studying' } = {}) {
  const u = await one(
    `insert into users (pi_uid, pi_username, age_group_id, life_situation, country, preferred_language, created_at)
     values (gen_random_uuid()::text, 'f_' || substr(md5(random()::text),1,10), $1, $2, $3, $4, now() - interval '3 days')
     returning id`,
    [ageGroup, situation, country, language],
  );
  return u.id;
}
const addCategory = (u, key) =>
  db.query(`select add_user_category($1, (select id from life_categories where key = $2))`, [u, key]);
const candidates = (u, day = DAY) => q(`select * from feed_candidates($1, $2::date)`, [u, day]);
async function article({
  topic,
  lesson = 1,
  status = 'approved',
  language = 'en',
  country = 'GLOBAL',
  ageGroup = band,
  situation = 'any',
  tags = '{thinking}',
}) {
  return (
    await one(
      `insert into articles_library (topic_key, feed_type, age_group_id, life_situation, country, language, lesson_index,
         title, summary, body_md, theory_name, discipline, source_refs, confidence, status, dimension_tags)
       values ($1, 'weakness', $2, $3, $4, $5, $6, 't', 's', 'b', 'theory', 'psychology', '[]', 'high', $7, $8)
       returning id`,
      [topic, ageGroup, situation, country, language, lesson, status, tags],
    )
  ).id;
}

beforeAll(async () => {
  db = await createTestDb();
  band = (await one(`select id from age_groups where key = '18-22'`)).id;
  band2 = (await one(`select id from age_groups where key = '23-27'`)).id;
}, 120_000);

describe('feed_candidates', () => {
  it('puts due weakness growth keys first, then a round-robin over active categories', async () => {
    const u = await makeUser();
    await addCategory(u, 'education_study_skills');
    await addCategory(u, 'financial_literacy');
    await db.query(`select record_growth_key($1, 'anger_management', 'weakness')`, [u]);
    const c = await candidates(u);
    expect(c[0]).toMatchObject({ topic_key: 'anger_management', source: 'growth', lesson_index: 1 });
    const firstCats = c.slice(1, 3).map((r) => r.category_id);
    expect(new Set(firstCats).size).toBe(2); // one from each category before seconds
    expect(new Set(c.map((r) => r.topic_key)).size).toBe(c.length); // no duplicate topics
  });

  it('skips muted / deleted growth keys and keys not yet due', async () => {
    const u = await makeUser();
    await db.query(`select record_growth_key($1, 'stress_management', 'weakness')`, [u]);
    await db.query(`select record_growth_key($1, 'procrastination', 'weakness')`, [u]);
    await db.query(`select record_growth_key($1, 'self_confidence', 'weakness')`, [u]);
    await db.query(
      `update user_growth_keys set muted = true where user_id = $1 and topic_key = 'stress_management'`,
      [u],
    );
    await db.query(
      `update user_growth_keys set next_drip_at = now() + interval '1 day' where user_id = $1 and topic_key = 'procrastination'`,
      [u],
    );
    const keys = (await candidates(u)).map((r) => r.topic_key);
    expect(keys).toEqual(['self_confidence']);
  });

  it('finds the approved article (cache hit) and excludes delivered ones', async () => {
    const u = await makeUser();
    await db.query(`select record_growth_key($1, 'habit_building', 'weakness')`, [u]);
    const [c] = await candidates(u);
    expect(c.article_id).toBeTruthy(); // demo seed article for 18-22 GLOBAL en
    await db.query(`select deliver_feed_articles($1, array[$2]::uuid[], $3::date)`, [u, c.article_id, DAY]);
    // same day: the topic is not offered again
    expect((await candidates(u)).map((r) => r.topic_key)).not.toContain('habit_building');
    // drip advanced to lesson 2, due in weakness_drip_days
    const g = await one(
      `select next_lesson_index, next_drip_at > now() as later from user_growth_keys where user_id = $1 and topic_key = 'habit_building'`,
      [u],
    );
    expect(g).toEqual({ next_lesson_index: 2, later: true });
  });

  it('never serves drafts, other age bands, or GLOBAL content for country-sensitive topics', async () => {
    const u = await makeUser();
    await db.query(`select record_growth_key($1, 'focus_attention', 'weakness')`, [u]);
    await db.query(`select record_growth_key($1, 'goal_setting', 'goal')`, [u]);
    await db.query(`select record_growth_key($1, 'workplace_rights', 'interest')`, [u]);
    await db.query(`update articles_library set status = 'draft' where topic_key = 'focus_attention'`);
    await article({ topic: 'goal_setting', lesson: 1, ageGroup: band2 }); // wrong band only
    await db.query(
      `update articles_library set deleted_at = now() where topic_key = 'goal_setting' and age_group_id = $1`,
      [band],
    );
    await article({ topic: 'workplace_rights', country: 'GLOBAL' }); // country-sensitive → GLOBAL not allowed
    const c = Object.fromEntries((await candidates(u)).map((r) => [r.topic_key, r]));
    expect(c.focus_attention).toMatchObject({ article_id: null, existing_status: 'draft' });
    expect(c.goal_setting).toMatchObject({ article_id: null, existing_status: null });
    expect(c.workplace_rights).toMatchObject({ article_id: null, gen_country: 'LK' });
    await db.query(`update articles_library set status = 'approved' where topic_key = 'focus_attention'`);
  });

  it('respects topic min_age against the band', async () => {
    await db.query(`update taxonomy_topics set min_age = 25 where topic_key = 'retirement_planning'`);
    const u = await makeUser();
    await db.query(`select record_growth_key($1, 'retirement_planning', 'goal')`, [u]);
    expect((await candidates(u)).map((r) => r.topic_key)).not.toContain('retirement_planning');
    const band3 = (await one(`select id from age_groups where key = '28-32'`)).id;
    const older = await makeUser({ ageGroup: band3 });
    await db.query(`select record_growth_key($1, 'retirement_planning', 'goal')`, [older]);
    expect((await candidates(older)).map((r) => r.topic_key)).toContain('retirement_planning');
  });

  it('offers an approved master in another language for translation', async () => {
    const u = await makeUser({ language: 'si' });
    await db.query(`select record_growth_key($1, 'time_management', 'weakness')`, [u]);
    const [c] = await candidates(u);
    expect(c).toMatchObject({ topic_key: 'time_management', article_id: null, existing_status: null });
    expect(c.master_id).toBeTruthy();
  });
});

describe('generation lock', () => {
  it('only one holder per cache key; release frees it; stale locks expire', async () => {
    const got = await Promise.all(
      Array.from({ length: 10 }, () => one(`select try_generation_lock('k1') as ok`)),
    );
    expect(got.filter((r) => r.ok)).toHaveLength(1);
    await db.query(`select release_generation_lock('k1')`);
    expect((await one(`select try_generation_lock('k1') as ok`)).ok).toBe(true);
    await db.query(
      `update article_generation_locks set locked_at = now() - interval '3 minutes' where cache_key = 'k1'`,
    );
    expect((await one(`select try_generation_lock('k1') as ok`)).ok).toBe(true);
  });
});

describe('record_article_progress', () => {
  it('rejects undelivered articles and awards dimension points only once', async () => {
    const u = await makeUser();
    const a = await article({ topic: 'critical_thinking', tags: '{thinking,knowledge}' });
    await expect(db.query(`select record_article_progress($1, $2, 2, false)`, [u, a])).rejects.toThrow(
      /NOT_DELIVERED/,
    );
    await db.query(`select deliver_feed_articles($1, array[$2]::uuid[], $3::date)`, [u, a, DAY]);
    const r1 = await one(`select record_article_progress($1, $2, 2, false) as r`, [u, a]);
    expect(r1.r.points_awarded).toBe(1);
    const r2 = await one(`select record_article_progress($1, $2, 3, true) as r`, [u, a]);
    expect(r2.r.points_awarded).toBe(2);
    const r3 = await one(`select record_article_progress($1, $2, 3, true) as r`, [u, a]);
    expect(r3.r.points_awarded).toBe(0);
    const scores = await q(
      `select dimension_key, points from user_dimension_scores where user_id = $1 order by 1`,
      [u],
    );
    expect(scores).toEqual([
      { dimension_key: 'knowledge', points: 3 },
      { dimension_key: 'thinking', points: 3 },
    ]);
  });
});

describe('report_article', () => {
  it('sends a non-sensitive article back to review only after 3 distinct reporters', async () => {
    const a = await article({ topic: 'chess' });
    for (let i = 0; i < 2; i++) {
      const u = await makeUser();
      await db.query(`select report_article($1, $2, 'wrong_information', 'x')`, [u, a]);
      await db.query(`select report_article($1, $2, 'wrong_information', 'x')`, [u, a]); // duplicate ignored
    }
    expect((await one(`select status from articles_library where id = $1`, [a])).status).toBe('approved');
    const u3 = await makeUser();
    const r = await one(`select report_article($1, $2, 'other', null) as r`, [u3, a]);
    expect(r.r).toMatchObject({ reports: 3, back_to_review: true });
    expect((await one(`select status from articles_library where id = $1`, [a])).status).toBe('draft');
  });

  it('counts reports as a share of views (0020): 3 of 100 views stays, 5 of 100 goes back at 5%', async () => {
    const a = await article({ topic: 'photography' });
    for (let i = 0; i < 100; i++) {
      const v = await makeUser();
      await db.query(`insert into user_delivered_articles (user_id, article_id) values ($1, $2)`, [v, a]);
    }
    let r;
    for (let i = 0; i < 4; i++) {
      r = (await one(`select report_article($1, $2, 'wrong_information', null) as r`, [await makeUser(), a]))
        .r;
    }
    expect(r).toMatchObject({ reports: 4, views: 100, back_to_review: false });
    r = (await one(`select report_article($1, $2, 'other', null) as r`, [await makeUser(), a])).r;
    expect(r).toMatchObject({ reports: 5, report_percent: 5, back_to_review: true });

    // 0 = the reporter count alone decides
    await db.query(`update app_settings set value = '0' where key = 'article_report_percent'`);
    const b = await article({ topic: 'astronomy' });
    for (let i = 0; i < 50; i++) {
      await db.query(`insert into user_delivered_articles (user_id, article_id) values ($1, $2)`, [
        await makeUser(),
        b,
      ]);
    }
    for (let i = 0; i < 3; i++) {
      r = (await one(`select report_article($1, $2, 'other', null) as r`, [await makeUser(), b])).r;
    }
    expect(r.back_to_review).toBe(true);
    await db.query(`update app_settings set value = '5' where key = 'article_report_percent'`);
  });

  it('sends a sensitive article back to review on the first report', async () => {
    const a = await article({ topic: 'anxiety_coping' });
    const u = await makeUser();
    const r = await one(`select report_article($1, $2, 'wrong_information', null) as r`, [u, a]);
    expect(r.r.back_to_review).toBe(true);
  });
});

describe('sub categories (category_topics.active) and admin counts', () => {
  it('feed skips deactivated sub categories; counts articles per topic and views per article', async () => {
    const u = await makeUser();
    await addCategory(u, 'financial_literacy');
    const cat = (await one(`select id from life_categories where key = 'financial_literacy'`)).id;
    const before = (await candidates(u)).map((r) => r.topic_key);
    const off = before[0];
    await db.query(`update category_topics set active = false where category_id = $1 and topic_key = $2`, [
      cat,
      off,
    ]);
    const after = (await candidates(u)).map((r) => r.topic_key);
    expect(after).not.toContain(off);
    await db.query(`update category_topics set active = true where category_id = $1 and topic_key = $2`, [
      cat,
      off,
    ]);

    const countChess = async () =>
      Number((await one(`select articles from admin_topic_article_counts(array['chess'])`))?.articles ?? 0);
    const base = await countChess();
    const a1 = await article({ topic: 'chess', lesson: 7 });
    await article({ topic: 'chess', lesson: 8, status: 'draft' });
    await db.query(
      `update articles_library set deleted_at = now() where topic_key = 'chess' and lesson_index = 8`,
    );
    await article({ topic: 'chess', lesson: 9, status: 'archived' });
    expect(await countChess()).toBe(base + 2); // the deleted row is not counted

    const u2 = await makeUser();
    await db.query(`insert into user_delivered_articles (user_id, article_id) values ($1, $3), ($2, $3)`, [
      u,
      u2,
      a1,
    ]);
    const views = await q(`select * from admin_article_views(array[$1]::uuid[])`, [a1]);
    expect(Number(views[0].views)).toBe(2);
  });
});

describe('reading a lesson completes it (0018)', () => {
  it('counts a read once, gives +1 per dimension, and counts as a completed lesson', async () => {
    const u = await makeUser();
    const a = await article({ topic: 'decision_making', lesson: 7, tags: '{thinking}' });
    await db.query(`select deliver_feed_articles($1, array[$2]::uuid[], $3::date)`, [u, a, DAY]);
    const r1 = await one(`select record_article_progress($1, $2, null, false, true) as r`, [u, a]);
    expect(r1.r.points_awarded).toBe(1);
    const r2 = await one(`select record_article_progress($1, $2, null, false, true) as r`, [u, a]);
    expect(r2.r.points_awarded).toBe(0);
    const p = await one(`select read_at from user_article_progress where user_id = $1 and article_id = $2`, [
      u,
      a,
    ]);
    expect(p.read_at).not.toBeNull();
    const prog = await one(`select * from dimension_progress($1) where dimension_key = 'thinking'`, [u]);
    expect(prog.lessons_completed).toBe(1);
  });

  it('asks for no small actions in the rubric any more', async () => {
    const n = await one(
      `select count(*)::int as n from dimension_levels where coalesce((criteria->>'actions_done')::int, 0) > 0`,
    );
    expect(n.n).toBe(0);
  });
});
