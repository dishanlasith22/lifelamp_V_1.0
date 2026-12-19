import { describe, it, expect, beforeAll } from 'vitest';
import { createTestDb } from '../helpers/pgliteDb.js';
import { TRAIT_KEYS } from '../../src/services/astro/traits.js';
import { FIELD_KEYS } from '../../src/services/astro/careerConfig.js';
import { WORK_STYLES } from '../../src/services/astro/jobMatchConfig.js';

// 0027: My Stars job matching.
let db;
const q = async (sql, p) => (await db.query(sql, p)).rows;
const one = async (sql, p) => (await q(sql, p))[0];
const n = async (sql, p) => (await one(sql, p)).n;

async function makeUser() {
  return (
    await one(
      `insert into users (pi_uid, pi_username, country, preferred_language)
       values (gen_random_uuid()::text, 'j_' || substr(md5(random()::text),1,10), 'LK', 'en') returning id`,
    )
  ).id;
}
const saveChart = (u) =>
  q(
    `select save_horoscope_chart($1, '{"v":1}'::jsonb, 'exact', 5::smallint, 6::smallint, 14::smallint, 1, 'v1')`,
    [u],
  );
const life = (u, trait, value) =>
  one(`select record_life_trait($1, $2, $3::smallint) as r`, [u, trait, value]).then((x) => x.r);
const jobKeys = (u, topics) =>
  one(`select save_job_growth_keys($1, $2::text[]) as r`, [u, topics]).then((x) => x.r);

beforeAll(async () => {
  db = await createTestDb();
});

describe('job_profiles seed', () => {
  it('has 80 active jobs whose traits, kinds of work and styles are all known keys', async () => {
    const rows = await q(`select key, labels, traits, fields, work_styles, status from job_profiles`);
    expect(rows.length).toBe(80);
    for (const r of rows) {
      expect(r.status).toBe('active');
      expect(r.labels.en && r.labels.si && r.labels.ta).toBeTruthy();
      const traits = Object.entries(r.traits);
      expect(traits.length).toBeGreaterThanOrEqual(3);
      for (const [k, w] of traits) {
        expect(TRAIT_KEYS).toContain(k);
        expect([1, 2, 3]).toContain(w);
      }
      for (const f of r.fields) expect(FIELD_KEYS).toContain(f);
      for (const s of r.work_styles) expect(WORK_STYLES).toContain(s);
    }
  });

  it('rejects a bad key or status', async () => {
    await expect(
      q(`insert into job_profiles (key, labels, traits) values ('Bad Key', '{"en":"x"}', '{}')`),
    ).rejects.toThrow(/check/);
    await expect(q(`update job_profiles set status = 'live' where key = 'teacher'`)).rejects.toThrow(/check/);
  });
});

describe('record_life_trait', () => {
  it('same direction grows, the other direction starts again, muted is never changed, 0 is ignored', async () => {
    const u = await makeUser();
    expect(await life(u, 'hands_on', 1)).toBe(true);
    expect(await life(u, 'hands_on', 2)).toBe(true);
    let r = await one(
      `select value, strength from user_life_traits where user_id = $1 and trait = 'hands_on'`,
      [u],
    );
    expect(r).toEqual({ value: 2, strength: 2 });
    await life(u, 'hands_on', -1);
    r = await one(`select value, strength from user_life_traits where user_id = $1 and trait = 'hands_on'`, [
      u,
    ]);
    expect(r).toEqual({ value: -1, strength: 1 });
    await q(`update user_life_traits set muted = true where user_id = $1`, [u]);
    expect(await life(u, 'hands_on', 2)).toBe(false);
    r = await one(`select value from user_life_traits where user_id = $1 and trait = 'hands_on'`, [u]);
    expect(r.value).toBe(-1);
    expect(await life(u, 'patience', 0)).toBe(false);
  });

  it('goes with the account (deleted_at set)', async () => {
    const u = await makeUser();
    await life(u, 'people', 1);
    await q(`insert into user_job_targets (user_id, job_key) values ($1, 'teacher')`, [u]);
    await q(`update users set deleted_at = now() where id = $1`, [u]);
    expect(await n(`select count(*)::int as n from user_life_traits where user_id = $1`, [u])).toBe(0);
    expect(await n(`select count(*)::int as n from user_job_targets where user_id = $1`, [u])).toBe(0);
  });
});

describe('save_job_growth_keys', () => {
  it('adds job keys, never over chat / stars / muted keys, and replaces old job keys', async () => {
    const u = await makeUser();
    await q(
      `insert into user_growth_keys (user_id, topic_key, signal, source) values
      ($1, 'stress_management', 'weakness', 'chat'),
      ($1, 'public_speaking', 'weakness', 'stars')`,
      [u],
    );
    await q(
      `insert into user_growth_keys (user_id, topic_key, signal, muted) values ($1, 'time_management', 'weakness', true)`,
      [u],
    );
    expect(
      await jobKeys(u, ['stress_management', 'public_speaking', 'time_management', 'goal_setting']),
    ).toBe(1);
    const rows = await q(
      `select topic_key, source from user_growth_keys where user_id = $1 order by topic_key`,
      [u],
    );
    expect(rows).toEqual([
      { topic_key: 'goal_setting', source: 'job' },
      { topic_key: 'public_speaking', source: 'stars' },
      { topic_key: 'stress_management', source: 'chat' },
      { topic_key: 'time_management', source: 'chat' },
    ]);
    await jobKeys(u, ['habit_building']);
    const job = await q(`select topic_key from user_growth_keys where user_id = $1 and source = 'job'`, [u]);
    expect(job.map((r) => r.topic_key)).toEqual(['habit_building']);
  });

  it('adds nothing with auto-tagging off', async () => {
    const u = await makeUser();
    await q(`update users set auto_tagging_enabled = false where id = $1`, [u]);
    expect(await jobKeys(u, ['goal_setting'])).toBe(0);
  });

  it('deleting the chart removes job keys (not muted ones) and the chosen job', async () => {
    const u = await makeUser();
    await saveChart(u);
    await jobKeys(u, ['goal_setting', 'habit_building']);
    await q(`update user_growth_keys set muted = true where user_id = $1 and topic_key = 'habit_building'`, [
      u,
    ]);
    await q(`insert into user_job_targets (user_id, job_key) values ($1, 'nurse')`, [u]);
    await q(`delete from horoscope_charts where user_id = $1`, [u]);
    const rows = await q(`select topic_key from user_growth_keys where user_id = $1`, [u]);
    expect(rows.map((r) => r.topic_key)).toEqual(['habit_building']);
    expect(await n(`select count(*)::int as n from user_job_targets where user_id = $1`, [u])).toBe(0);
  });

  it('rejects an unknown growth key source', async () => {
    const u = await makeUser();
    await expect(
      q(
        `insert into user_growth_keys (user_id, topic_key, signal, source) values ($1, 'goal_setting', 'goal', 'x')`,
        [u],
      ),
    ).rejects.toThrow(/check/);
  });
});

describe('job settings', () => {
  it('has the gap lesson limits', async () => {
    expect((await one(`select value from app_settings where key = 'job_gap_lessons_target'`)).value).toBe(3);
    expect((await one(`select value from app_settings where key = 'job_gap_lessons_auto'`)).value).toBe(2);
  });
});
