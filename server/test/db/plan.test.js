import { describe, it, expect, beforeAll } from 'vitest';
import { createTestDb } from '../helpers/pgliteDb.js';

let db;
const q = async (sql, p) => (await db.query(sql, p)).rows;
const one = async (sql, p) => (await q(sql, p))[0];
const WEEK = '2026-12-14';

async function makeUser(band = '23-27') {
  const g = (await one(`select id from age_groups where key = $1`, [band])).id;
  return (
    await one(
      `insert into users (pi_uid, pi_username, age_group_id, life_situation, country, timezone)
     values (gen_random_uuid()::text, 'p_' || substr(md5(random()::text),1,10), $1, 'working', 'LK', 'UTC') returning id`,
      [g],
    )
  ).id;
}
const plan = async (u) => (await one(`select get_user_plan($1, $2::date) as p`, [u, WEEK])).p;

// A delivered, approved article tagged with `dims`, then progress recorded.
async function doLesson(u, dims, { quiz = 2, action = false } = {}) {
  const band = (await one(`select age_group_id from users where id = $1`, [u])).age_group_id;
  const a = (
    await one(
      `insert into articles_library (topic_key, feed_type, age_group_id, country, language, lesson_index, title, summary,
       body_md, theory_name, discipline, source_refs, confidence, dimension_tags, status)
     values ('time_management','weakness',$1,'GLOBAL','en', (select coalesce(max(lesson_index),0)+1 from articles_library),
       't','s','b','th','skills','[]','high',$2,'approved') returning id`,
      [band, dims],
    )
  ).id;
  await db.query(`insert into user_delivered_articles (user_id, article_id) values ($1, $2)`, [u, a]);
  await db.query(`select record_article_progress($1, $2, $3, $4)`, [u, a, quiz, action]);
}

beforeAll(async () => {
  db = await createTestDb();
}, 120_000);

describe('plan instantiation', () => {
  it('creates nodes from the age-band template once, with stage → status mapping and translated titles', async () => {
    const u = await makeUser();
    const p = await plan(u);
    expect(p.has_template).toBe(true);
    expect(p.nodes).toHaveLength(13);
    const byStage = (s) => p.nodes.filter((n) => n.stage === s).map((n) => n.status);
    expect(new Set(byStage('now'))).toEqual(new Set(['active']));
    expect(new Set(byStage('next'))).toEqual(new Set(['upcoming']));
    expect(byStage('horizon')).toEqual(['horizon']);
    expect(p.nodes[0].title.si).toBeTruthy();
    expect(
      p.nodes.find((n) => n.stage === 'now' && n.dimension_key === 'skills').topics.map((t) => t.topic_key),
    ).toEqual(['time_management', 'procrastination']);
    await plan(u);
    expect((await one(`select count(*)::int n from user_plan_nodes where user_id = $1`, [u])).n).toBe(13);
    expect(p.dimensions).toHaveLength(6);
    expect(p.dimensions.every((d) => d.level === 1 && d.next_level.level === 2)).toBe(true);
  });

  it('returns no template for a user without an age band', async () => {
    const u = (await one(`insert into users (pi_uid, pi_username) values ('x-nob', 'nob') returning id`)).id;
    const p = await plan(u);
    expect(p).toMatchObject({ has_template: false, nodes: [] });
  });
});

describe('levels are computed from data', () => {
  it('reaches level 2 only when lessons, actions and reflections criteria are all met', async () => {
    const u = await makeUser();
    for (let i = 0; i < 3; i++) await doLesson(u, ['skills'], { action: i === 0 });
    let skills = (await plan(u)).dimensions.find((d) => d.key === 'skills');
    expect(skills.progress).toEqual({ lessons_completed: 3, actions_done: 1, reflections: 0 });
    expect(skills.level).toBe(1); // reflection still missing
    await db.query(`select submit_reflection($1, $2::date, $3)`, [
      u,
      WEEK,
      JSON.stringify([{ dimension_key: 'skills', question: 'q', answer: 'Planned my week' }]),
    ]);
    skills = (await plan(u)).dimensions.find((d) => d.key === 'skills');
    expect(skills.level).toBe(2);
    expect(skills.level_labels.en).toBe('Building');
    expect(skills.next_level.level).toBe(3);
    const node = (await plan(u)).nodes.find((n) => n.stage === 'now' && n.dimension_key === 'skills');
    expect(node.topics.find((t) => t.topic_key === 'time_management').done).toBe(true);
  });
});

describe('node status', () => {
  it('awards +3 once on first completion; only the owner can change it', async () => {
    const u = await makeUser();
    const other = await makeUser();
    const node = (await plan(u)).nodes.find((n) => n.dimension_key === 'values' && n.stage === 'now');
    const r1 = (await one(`select set_plan_node_status($1, $2, 'completed') r`, [u, node.id])).r;
    await db.query(`select set_plan_node_status($1, $2, 'active')`, [u, node.id]);
    const r2 = (await one(`select set_plan_node_status($1, $2, 'completed') r`, [u, node.id])).r;
    expect([r1.points_awarded, r2.points_awarded]).toEqual([3, 0]);
    expect(
      (
        await one(
          `select points from user_dimension_scores where user_id = $1 and dimension_key = 'values'`,
          [u],
        )
      ).points,
    ).toBe(3);
    await expect(
      db.query(`select set_plan_node_status($1, $2, 'completed')`, [other, node.id]),
    ).rejects.toThrow(/PLAN_NODE_NOT_FOUND/);
    await expect(db.query(`select set_plan_node_status($1, $2, 'horizon')`, [u, node.id])).rejects.toThrow(
      /INVALID_STATUS/,
    );
  });

  it('keeps completed nodes from an earlier template as life history', async () => {
    const u = await makeUser('23-27');
    const node = (await plan(u)).nodes.find((n) => n.stage === 'now' && n.dimension_key === 'language');
    await db.query(`select set_plan_node_status($1, $2, 'completed')`, [u, node.id]);
    await db.query(
      `update users set age_group_id = (select id from age_groups where key = '28-32') where id = $1`,
      [u],
    );
    const p = await plan(u);
    expect(p.nodes.filter((n) => n.current_template)).toHaveLength(13);
    expect(p.nodes.filter((n) => !n.current_template).map((n) => n.id)).toEqual([node.id]);
  });
});

describe('weekly reflection', () => {
  it('once per week; answered dimensions get +2 and activate the next node when none is active', async () => {
    const u = await makeUser();
    const p = await plan(u);
    const nowNode = p.nodes.find((n) => n.stage === 'now' && n.dimension_key === 'thinking');
    await db.query(`select set_plan_node_status($1, $2, 'completed')`, [u, nowNode.id]);
    const r = (
      await one(`select submit_reflection($1, $2::date, $3) r`, [
        u,
        WEEK,
        JSON.stringify([
          { dimension_key: 'thinking', question: 'q', answer: 'Used pros and cons' },
          { dimension_key: 'attitude', question: 'q', answer: '  ' },
          { dimension_key: 'language', question: 'q', answer: 'Explained an idea' },
        ]),
      ])
    ).r;
    expect(r).toEqual({ points_awarded: 4, nodes_activated: 1 });
    const after = await plan(u);
    expect(after.reflection_submitted).toBe(true);
    expect(after.nodes.find((n) => n.stage === 'next' && n.dimension_key === 'thinking').status).toBe(
      'active',
    );
    await expect(db.query(`select submit_reflection($1, $2::date, '[]')`, [u, WEEK])).rejects.toThrow(
      /REFLECTION_ALREADY_SUBMITTED/,
    );
  });
});
