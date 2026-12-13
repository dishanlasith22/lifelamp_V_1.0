import { describe, it, expect, beforeAll } from 'vitest';
import { createTestDb } from '../helpers/pgliteDb.js';

let db;
const q = async (sql, p) => (await db.query(sql, p)).rows;
const one = async (sql, p) => (await q(sql, p))[0];

beforeAll(async () => {
  db = await createTestDb();
}, 120_000);

const article = async ({ topic = 'anger_management', lang = 'en', from = null, status = 'draft' } = {}) =>
  (
    await one(
      `insert into articles_library (topic_key, feed_type, age_group_id, country, language, lesson_index, title, summary,
         body_md, theory_name, discipline, source_refs, confidence, status, translated_from_id, machine_translated)
       values ($1, 'weakness', (select id from age_groups where active order by sort_order limit 1), 'GLOBAL', $2,
         (select coalesce(max(lesson_index), 0) + 1 from articles_library where topic_key = $1 and language = $2),
         'T', 'S', 'B', 'ABC', 'psychology', '[]', 'high', $3, $4::uuid, $4::uuid is not null) returning id`,
      [topic, lang, status, from],
    )
  ).id;

describe('content studio SQL', () => {
  it('accepts the reviewer role', async () => {
    const u = await one(
      `insert into users (pi_uid, pi_username, role) values ('r1', 'rev_one', 'reviewer') returning role`,
    );
    expect(u.role).toBe('reviewer');
  });

  it('approving / rejecting a master applies to its draft translations only', async () => {
    const m = await article();
    const si = await article({ lang: 'si', from: m });
    const ta = await article({ lang: 'ta', from: m, status: 'approved' });
    const n = (await one(`select cascade_article_review($1, 'approved', null) as n`, [m])).n;
    expect(n).toBe(1);
    expect((await one(`select status from articles_library where id = $1`, [si])).status).toBe('approved');
    expect((await one(`select status from articles_library where id = $1`, [ta])).status).toBe('approved');
    const m2 = await article();
    const t2 = await article({ lang: 'si', from: m2 });
    await q(`select cascade_article_review($1, 'rejected', null)`, [m2]);
    expect((await one(`select status from articles_library where id = $1`, [t2])).status).toBe('rejected');
  });

  it('reviewer_topic_keys lists the topics of the assigned categories only', async () => {
    const u = (
      await one(
        `insert into users (pi_uid, pi_username, role) values ('r2', 'rev_two', 'reviewer') returning id`,
      )
    ).id;
    const cat = (await one(`select id from life_categories where key = 'financial_literacy'`)).id;
    await q(`insert into reviewer_categories (user_id, category_id) values ($1, $2)`, [u, cat]);
    const keys = (await one(`select reviewer_topic_keys($1) as k`, [u])).k;
    const expected = (await q(`select topic_key from category_topics where category_id = $1`, [cat])).map(
      (r) => r.topic_key,
    );
    expect(keys.sort()).toEqual([...new Set(expected)].sort());
    expect(keys.length).toBeGreaterThan(0);
    // deleting the account drops the access
    await q(`update users set deleted_at = now() where id = $1`, [u]);
    expect((await one(`select count(*)::int n from reviewer_categories where user_id = $1`, [u])).n).toBe(0);
  });

  it('sums a job cost from its own calls and summarises the bill', async () => {
    const job = (await one(`insert into generation_jobs (params) values ('{}') returning id`)).id;
    await q(
      `insert into ai_call_log (purpose, model, est_cost_usd, success, job_id) values
         ('article', 'm1', 0.01, true, $1), ('translation', 'm1', 0.002, true, $1), ('chat', 'm1', 0.5, true, null)`,
      [job],
    );
    expect(Number((await one(`select generation_job_cost($1) as c`, [job])).c)).toBeCloseTo(0.012, 6);
    const s = (await one(`select ai_cost_summary() as s`)).s;
    expect(Number(s.windows.today.content_cost_usd)).toBeGreaterThanOrEqual(0.012);
    expect(Number(s.windows.today.cost_usd)).toBeGreaterThanOrEqual(0.512);
    expect(s.unpriced_models).toContain('m1');
  });
});
