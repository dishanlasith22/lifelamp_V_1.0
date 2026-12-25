import { describe, it, expect, beforeAll } from 'vitest';
import { createTestDb } from '../helpers/pgliteDb.js';

// 0023: My Stars chart storage, save limit, account deletion, place search.
let db;
const q = async (sql, p) => (await db.query(sql, p)).rows;
const one = async (sql, p) => (await q(sql, p))[0];
const err = (p) => p.then(() => null).catch((e) => e.message);

async function makeUser() {
  return (
    await one(
      `insert into users (pi_uid, pi_username, country, preferred_language)
       values (gen_random_uuid()::text, 's_' || substr(md5(random()::text),1,10), 'LK', 'en') returning id`,
    )
  ).id;
}
const save = (u, chart = { v: 1 }) =>
  one(
    `select save_horoscope_chart($1, $2::jsonb, 'exact', 5::smallint, 6::smallint, 14::smallint, 1, 'v1') as r`,
    [u, JSON.stringify(chart)],
  ).then((x) => x.r);

beforeAll(async () => {
  db = await createTestDb();
  await db.exec(`insert into places (id, name, ascii_name, alt_names, country, admin1, lat, lon, timezone, population) values
    (1248991, 'Colombo', 'Colombo', 'කොළඹ,கொழும்பு', 'LK', 'Western', 6.93194, 79.84778, 'Asia/Colombo', 648034),
    (1241622, 'Kandy', 'Kandy', 'මහනුවර', 'LK', 'Central', 7.2955, 80.6356, 'Asia/Colombo', 111701),
    (9999001, 'Colombo Hills', 'Colombo Hills', null, 'US', 'Ohio', 40.1, -83.0, 'America/New_York', 120)`);
});

describe('horoscope settings', () => {
  it('is off by default with 3 corrections', async () => {
    expect((await one(`select value from app_settings where key = 'horoscope_enabled'`)).value).toBe(false);
    expect((await one(`select value from app_settings where key = 'horoscope_max_edits'`)).value).toBe(3);
  });
});

describe('horoscope_charts', () => {
  it('has no birth date, time or place columns', async () => {
    const cols = (
      await q(`select column_name from information_schema.columns where table_name = 'horoscope_charts'`)
    ).map((r) => r.column_name);
    expect(cols.some((c) => /birth|date_of|dob|place|lat|lon|timezone/.test(c))).toBe(false);
  });

  it('allows 1 save + horoscope_max_edits corrections, also across delete + re-create', async () => {
    const u = await makeUser();
    await db.query(`update app_settings set value = '2' where key = 'horoscope_max_edits'`);
    expect(await save(u)).toMatchObject({ saves: 1, edits_left: 2 });
    expect(await save(u, { v: 2 })).toMatchObject({ saves: 2, edits_left: 1 });
    await db.query(`delete from horoscope_charts where user_id = $1`, [u]);
    expect(await save(u, { v: 3 })).toMatchObject({ saves: 3, edits_left: 0 });
    expect(await err(save(u))).toMatch(/HOROSCOPE_EDIT_LIMIT/);
    expect((await one(`select chart from horoscope_charts where user_id = $1`, [u])).chart).toEqual({ v: 3 });
    await db.query(`update app_settings set value = '3' where key = 'horoscope_max_edits'`);
  });

  it('is deleted with the account', async () => {
    const u = await makeUser();
    await save(u);
    await db.query(`update users set deleted_at = now() where id = $1`, [u]);
    expect(await one(`select 1 as x from horoscope_charts where user_id = $1`, [u])).toBeUndefined();
  });
});

describe('search_places', () => {
  it('finds by English or Sinhala name, exact and bigger places first', async () => {
    const r = await q(`select * from search_places('colombo')`);
    expect(r.map((x) => x.name)).toEqual(['Colombo', 'Colombo Hills']);
    expect((await q(`select * from search_places('මහනුවර')`))[0].name).toBe('Kandy');
    expect((await q(`select * from search_places('colombo', 'US')`)).map((x) => x.name)).toEqual([
      'Colombo Hills',
    ]);
  });
  it('returns no coordinates', async () => {
    const r = await one(`select * from search_places('kandy')`);
    expect(Object.keys(r).sort()).toEqual(['admin1', 'country', 'id', 'name', 'population']);
  });
});

// 0024: the AI guide cache and its price.
describe('horoscope_guides (0024)', () => {
  const addGuide = (u, lang = 'en') =>
    db.query(
      `insert into horoscope_guides (user_id, language, guide, model, prompt_version) values ($1, $2, '{}', 'm', 'v')`,
      [u, lang],
    );
  const count = async (u) =>
    (await one(`select count(*)::int as n from horoscope_guides where user_id = $1`, [u])).n;

  it('drops the guides when the chart changes, keeps them when it does not', async () => {
    const u = await makeUser();
    await save(u, { v: 1 });
    await addGuide(u, 'en');
    await addGuide(u, 'si');
    await db.query(`update horoscope_charts set terms_version = 'v2' where user_id = $1`, [u]);
    expect(await count(u)).toBe(2);
    await save(u, { v: 2 });
    expect(await count(u)).toBe(0);
  });

  it('goes with the chart and the account', async () => {
    const u = await makeUser();
    await save(u);
    await addGuide(u);
    await db.query(`update users set deleted_at = now() where id = $1`, [u]);
    expect(await count(u)).toBe(0);
  });

  it('is paid with the tokens it used, never the free chats, and costs nothing when it fails', async () => {
    const u = await makeUser();
    expect(
      (await one(`select value->'stars_guide' as c from app_settings where key = 'point_costs'`)).c,
    ).toBe(10000);
    expect(await err(one(`select * from spend($1, 'stars_guide', null, 'k-none')`, [u]))).toMatch(
      /INSUFFICIENT_POINTS/,
    );
    await db.query(
      `insert into point_wallets (user_id, balance) values ($1, 25000)
      on conflict (user_id) do update set balance = 25000`,
      [u],
    );
    const r = await one(`select * from spend($1, 'stars_guide', null, 'k1')`, [u]);
    expect(r).toMatchObject({ source: 'points', cost: 0 });
    await one(`select refund_spend('k1')`);
    expect(Number((await one(`select balance from point_wallets where user_id = $1`, [u])).balance)).toBe(
      25000,
    );
    await one(`select * from spend($1, 'stars_guide', null, 'k1')`, [u]);
    await one(`select * from settle_spend('k1', 8863)`);
    // the same key never charges twice
    await one(`select * from spend($1, 'stars_guide', null, 'k1')`, [u]);
    expect(Number((await one(`select balance from point_wallets where user_id = $1`, [u])).balance)).toBe(
      16137,
    );
    expect((await one(`select reason from points_ledger where idempotency_key = 'k1'`)).reason).toBe(
      'stars_guide',
    );
  });
});

// 0025: traits saved per chart; weak traits feed lessons as 'stars' growth keys.
describe('horoscope_traits (0025)', () => {
  const traits = JSON.stringify([
    { key: 'speech', rating: 1, score: -2.5, reasons: [{ type: 'yoga', yoga: 'kemadruma', effect: -1 }] },
    { key: 'courage', rating: 5, score: 4.2, reasons: [] },
  ]);
  const sync = (u, topics, feed = true) =>
    one(`select save_horoscope_traits($1, 1, $2::jsonb, $3::text[], $4) as n`, [
      u,
      traits,
      topics,
      feed,
    ]).then((x) => x.n);
  const keys = (u) =>
    q(`select topic_key, source, signal from user_growth_keys where user_id = $1 order by topic_key`, [u]);

  it('saves the traits and adds weak-trait lessons as stars keys (active topics only)', async () => {
    const u = await makeUser();
    await save(u);
    expect(await sync(u, ['public_speaking', 'no_such_topic'])).toBe(1);
    expect(
      await q(`select trait, rating from horoscope_traits where user_id = $1 order by trait`, [u]),
    ).toEqual([
      { trait: 'courage', rating: 5 },
      { trait: 'speech', rating: 1 },
    ]);
    expect(await keys(u)).toEqual([{ topic_key: 'public_speaking', source: 'stars', signal: 'weakness' }]);
  });

  it('replaces stars keys on a new sync, keeps chat and muted keys, and skips when feed is off', async () => {
    const u = await makeUser();
    await save(u);
    await one(`select record_growth_key($1, 'social_skills', 'weakness')`, [u]);
    await sync(u, ['public_speaking', 'social_skills', 'anger_management']);
    await q(
      `update user_growth_keys set muted = true where user_id = $1 and topic_key = 'anger_management'`,
      [u],
    );
    expect((await keys(u)).find((k) => k.topic_key === 'social_skills').source).toBe('chat');
    await sync(u, ['self_confidence']);
    expect((await keys(u)).map((k) => k.topic_key)).toEqual([
      'anger_management',
      'self_confidence',
      'social_skills',
    ]);
    expect(await sync(u, ['public_speaking'], false)).toBe(0);
    expect((await keys(u)).map((k) => k.topic_key)).toEqual([
      'anger_management',
      'self_confidence',
      'social_skills',
    ]);
  });

  it('chat turns a stars key into a chat key', async () => {
    const u = await makeUser();
    await save(u);
    await sync(u, ['public_speaking']);
    await one(`select record_growth_key($1, 'public_speaking', 'weakness')`, [u]);
    expect((await keys(u))[0].source).toBe('chat');
  });

  it('adds nothing when auto-tagging is off', async () => {
    const u = await makeUser();
    await save(u);
    await q(`update users set auto_tagging_enabled = false where id = $1`, [u]);
    expect(await sync(u, ['public_speaking'])).toBe(0);
    expect(await keys(u)).toEqual([]);
  });

  it('deleting the chart removes its traits and its (unmuted) lessons', async () => {
    const u = await makeUser();
    await save(u);
    await sync(u, ['public_speaking', 'self_confidence']);
    await q(`update user_growth_keys set muted = true where user_id = $1 and topic_key = 'self_confidence'`, [
      u,
    ]);
    await q(`delete from horoscope_charts where user_id = $1`, [u]);
    expect((await one(`select count(*)::int as n from horoscope_traits where user_id = $1`, [u])).n).toBe(0);
    expect((await keys(u)).map((k) => k.topic_key)).toEqual(['self_confidence']);
  });

  it('has the default trait → topic map', async () => {
    const v = (await one(`select value from app_settings where key = 'horoscope_trait_topics'`)).value;
    expect(v.speech).toEqual(['public_speaking', 'workplace_communication']);
  });
});

// 0026: career guess cache.
describe('horoscope_career', () => {
  const put = (u) =>
    q(
      `insert into horoscope_career (user_id, rules_version, result, top_fields, work_mode)
       values ($1, 1, '{"methods":[]}', '{trade,it}', 'business')`,
      [u],
    );

  it('caches one row per chart and finds people by kind of work', async () => {
    const u = await makeUser();
    await save(u);
    await put(u);
    const r = await q(`select user_id from horoscope_career where top_fields @> '{it}'`);
    expect(r.map((x) => x.user_id)).toContain(u);
    expect(await err(q(`update horoscope_career set work_mode = 'maybe' where user_id = $1`, [u]))).toMatch(
      /check/,
    );
  });

  it('a changed chart drops the cached result; the same chart keeps it', async () => {
    const u = await makeUser();
    await save(u);
    await put(u);
    await q(`update horoscope_charts set terms_version = 'x' where user_id = $1`, [u]);
    expect((await one(`select count(*)::int as n from horoscope_career where user_id = $1`, [u])).n).toBe(1);
    await q(`update horoscope_charts set chart = '{"v":2}' where user_id = $1`, [u]);
    expect((await one(`select count(*)::int as n from horoscope_career where user_id = $1`, [u])).n).toBe(0);
  });

  it('goes with the chart', async () => {
    const u = await makeUser();
    await save(u);
    await put(u);
    await q(`delete from horoscope_charts where user_id = $1`, [u]);
    expect((await one(`select count(*)::int as n from horoscope_career where user_id = $1`, [u])).n).toBe(0);
  });
});
