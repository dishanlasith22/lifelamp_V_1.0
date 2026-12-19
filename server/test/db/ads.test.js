import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { createTestDb } from '../helpers/pgliteDb.js';

// 0029: user ads in the feed: placement, per-view charging, budget, reports, account deletion.
let db;
const q = async (sql, p) => (await db.query(sql, p)).rows;
const one = async (sql, p) => (await q(sql, p))[0];
let catA;
let catB;

async function makeUser({ country = 'LK', points = 0, cats = [] } = {}) {
  const u = await one(
    `insert into users (pi_uid, pi_username, country, preferred_language)
       values (gen_random_uuid()::text, 'ad_' || substr(md5(random()::text),1,10), $1, 'en') returning id`,
    [country],
  );
  await q(`insert into point_wallets (user_id, balance) values ($1, $2)`, [u.id, points]);
  for (const c of cats)
    await q(`insert into user_categories (user_id, category_id, slot_source) values ($1, $2, 'free')`, [
      u.id,
      c,
    ]);
  return u.id;
}
async function makeAd(owner, o = {}) {
  return (
    await one(
      `insert into ads (owner_id, kind, title, category_id, country, points_per_1000, budget_points, ends_at, status)
       values ($1, 'image', 'Ad', $2, $3, $4, $5, now() + interval '7 days', $6) returning id`,
      [owner, o.cat ?? catA, o.country ?? 'LK', o.rate ?? 1000, o.budget ?? 100, o.status ?? 'approved'],
    )
  ).id;
}
const assign = async (u, slot) => (await one(`select assign_ad_slot($1, $2) as a`, [u, slot])).a;
const view = async (ad, u) => (await one(`select record_ad_view($1, $2) as r`, [ad, u])).r;
const balance = async (u) =>
  Number((await one(`select balance from point_wallets where user_id = $1`, [u])).balance);
const ad = (id) => one(`select status, views, points_spent from ads where id = $1`, [id]);

beforeAll(async () => {
  db = await createTestDb();
  catA = (
    await one(`insert into life_categories (key, labels) values ('ad_test_a', '{"en":"A"}') returning id`)
  ).id;
  catB = (
    await one(`insert into life_categories (key, labels) values ('ad_test_b', '{"en":"B"}') returning id`)
  ).id;
});
// Every test starts with no live ads from earlier tests.
beforeEach(async () => {
  await q(`update ads set status = 'stopped' where status = 'approved'`);
});

describe('assign_ad_slot', () => {
  it('places a live ad of the reader’s category and country; the slot is stable; each ad once per user', async () => {
    const owner = await makeUser({ points: 500 });
    const a1 = await makeAd(owner);
    const reader = await makeUser({ cats: [catA] });
    expect(await assign(reader, 10)).toBe(a1);
    expect(await assign(reader, 10)).toBe(a1);
    // Already placed for this user → not placed again in a later slot.
    expect(await assign(reader, 20)).toBeNull();
  });

  it('skips other countries, other categories, own ads, blocked owners, empty wallets, pending and expired ads', async () => {
    const owner = await makeUser({ points: 500 });
    const poor = await makeUser({ points: 0 });
    await makeAd(owner, { country: 'IN' });
    await makeAd(owner, { cat: catB });
    await makeAd(owner, { status: 'pending' });
    await makeAd(poor);
    const expired = await makeAd(owner);
    await q(`update ads set ends_at = now() - interval '1 minute' where id = $1`, [expired]);
    const reader = await makeUser({ cats: [catA] });
    expect(await assign(reader, 10)).toBeNull();
    // Own ad never shown to its owner.
    const self = await makeUser({ points: 500, cats: [catA] });
    await makeAd(self);
    expect(await assign(self, 10)).toBeNull();
    await q(`update ads set status = 'stopped' where owner_id = $1`, [self]);
    // A live ad from a blocked owner is not shown either.
    const blocked = await makeUser({ points: 500 });
    await makeAd(blocked);
    await q(`insert into user_blocks values ($1, $2)`, [reader, blocked]);
    expect(await assign(reader, 10)).toBeNull();
  });
});

describe('record_ad_view', () => {
  it('counts a view once, charges floor(views × rate / 1000) and ends the ad at its budget', async () => {
    const owner = await makeUser({ points: 50 });
    const a = await makeAd(owner, { rate: 1500, budget: 4 }); // 1.5 points per view
    const readers = [];
    for (let i = 0; i < 4; i++) readers.push(await makeUser({ cats: [catA] }));
    for (const r of readers) expect(await assign(r, 10)).toBe(a);
    expect((await view(a, readers[0])).points_spent).toBe(1);
    expect((await view(a, readers[0])).counted).toBe(false); // second look is not a new view
    expect((await view(a, readers[1])).points_spent).toBe(3);
    const third = await view(a, readers[2]);
    expect(third.points_spent).toBe(4); // capped by the budget
    expect(third.status).toBe('ended');
    expect(await balance(owner)).toBe(46);
    const led = await q(`select delta from points_ledger where user_id = $1 and reason = 'ad_views'`, [
      owner,
    ]);
    expect(led.map((r) => r.delta).reduce((s, d) => s + d, 0)).toBe(-4);
    expect((await ad(a)).views).toBe(3);
  });

  it('never takes the wallet below zero; the rest is charged after a top-up', async () => {
    const owner = await makeUser({ points: 1 });
    const a = await makeAd(owner, { rate: 2000, budget: 100 }); // 2 points per view
    const r1 = await makeUser({ cats: [catA] });
    const r2 = await makeUser({ cats: [catA] });
    await assign(r1, 10);
    await assign(r2, 10);
    expect((await view(a, r1)).points_spent).toBe(1);
    expect(await balance(owner)).toBe(0);
    const n = await one(
      `select count(*)::int n from notifications where user_id = $1 and type = 'ad_no_points'`,
      [owner],
    );
    expect(n.n).toBe(1);
    await q(`update point_wallets set balance = 10 where user_id = $1`, [owner]);
    expect((await view(a, r2)).points_spent).toBe(4); // 2 views × 2 points
    expect(await balance(owner)).toBe(7);
  });
});

describe('report_ad / end_expired_ads / account deletion', () => {
  it('enough reporters (or one sexual_content report) send the ad back to review', async () => {
    const owner = await makeUser({ points: 100 });
    const a = await makeAd(owner);
    for (let i = 0; i < 2; i++) await q(`select report_ad($1, $2, 'spam')`, [a, await makeUser()]);
    expect((await ad(a)).status).toBe('approved');
    await q(`select report_ad($1, $2, 'spam')`, [a, await makeUser()]);
    expect((await ad(a)).status).toBe('pending');
    const b = await makeAd(owner);
    await q(`select report_ad($1, $2, 'sexual_content')`, [b, await makeUser()]);
    expect(await one(`select status, reported from ads where id = $1`, [b])).toEqual({
      status: 'pending',
      reported: true,
    });
  });

  it('ends ads past their end date and drops videos never uploaded', async () => {
    const owner = await makeUser({ points: 100 });
    const a = await makeAd(owner);
    await q(`update ads set ends_at = now() - interval '1 hour' where id = $1`, [a]);
    const up = await makeAd(owner, { status: 'uploading' });
    await q(`update ads set created_at = now() - interval '2 days' where id = $1`, [up]);
    await q(`select end_expired_ads()`);
    expect((await ad(a)).status).toBe('ended');
    expect(await ad(up)).toBeUndefined();
  });

  it('deleting an account removes its ads and its views', async () => {
    const owner = await makeUser({ points: 100 });
    const a = await makeAd(owner);
    const reader = await makeUser({ cats: [catA] });
    expect(await assign(reader, 10)).toBe(a);
    await q(`update users set deleted_at = now() where id = $1`, [reader]);
    expect(await one(`select 1 from ad_views where user_id = $1`, [reader])).toBeUndefined();
    await q(`update users set deleted_at = now() where id = $1`, [owner]);
    expect(await ad(a)).toBeUndefined();
  });
});
