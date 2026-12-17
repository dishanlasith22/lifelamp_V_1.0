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
