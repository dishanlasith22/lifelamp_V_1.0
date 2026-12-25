import { describe, it, expect, beforeAll } from 'vitest';
import { createTestDb } from '../helpers/pgliteDb.js';

let db;
const one = async (sql, params) => (await db.query(sql, params)).rows[0];

async function makeUser({ balance = 0, tz = 'Asia/Colombo' } = {}) {
  const u = await one(
    `insert into users (pi_uid, pi_username, timezone) values (gen_random_uuid()::text,
       'u_' || substr(md5(random()::text), 1, 10), $1) returning id`,
    [tz],
  );
  await db.query(`insert into point_wallets (user_id, balance) values ($1, $2)`, [u.id, balance]);
  return u.id;
}
const spend = (u, action, key) => one(`select * from spend($1, $2, 'ref', $3)`, [u, action, key]);
const balance = async (u) =>
  Number((await one(`select balance from point_wallets where user_id = $1`, [u])).balance);

const settle = (key, tokens) => one(`select * from settle_spend($1, $2)`, [key, tokens]);
const freeUsed = async (u) => (await one(`select free_chats_used n from users where id = $1`, [u])).n;
const ledgerSum = async (u) =>
  Number((await one(`select coalesce(sum(delta), 0) n from points_ledger where user_id = $1`, [u])).n);

beforeAll(async () => {
  db = await createTestDb();
  // Small allowances so the tests are quick.
  await db.query(`update app_settings set value = '2' where key = 'free_chat_start'`);
  await db.query(
    `update app_settings set value = '{"match_chats":1,"goods_searches":1,"voice_transcriptions":1}' where key = 'weekly_free'`,
  );
}, 120_000);

describe('spend(): AI actions cost the tokens they really used (0039)', () => {
  it('uses the one-time free messages first, then charges the real tokens after the answer', async () => {
    const u = await makeUser({ balance: 5000 });
    expect(await spend(u, 'chat_message', 'k1')).toMatchObject({ source: 'free', cost: 0, free_left: 1 });
    expect(await spend(u, 'chat_message', 'k2')).toMatchObject({ source: 'free', free_left: 0 });
    expect(await settle('k1', 1900)).toMatchObject({ cost: 0 }); // a free message is never charged
    expect(await spend(u, 'chat_message', 'k3')).toMatchObject({ source: 'points', cost: 0 });
    expect(await balance(u)).toBe(5000);
    const s = await settle('k3', 1975);
    expect(s.cost).toBe(1975);
    expect(Number(s.balance)).toBe(3025);
    expect(await one(`select delta, reason from points_ledger where idempotency_key = 'k3'`)).toEqual({
      delta: -1975,
      reason: 'chat_message',
    });
  });

  it('gives the free messages once, not every week', async () => {
    const u = await makeUser({ balance: 0 });
    await spend(u, 'chat_message', 'w1');
    await spend(u, 'where_to_find', 'w2'); // shares the free messages
    await db.query(`delete from weekly_usage where user_id = $1`, [u]); // a new week
    await expect(spend(u, 'chat_message', 'w3')).rejects.toThrow(/INSUFFICIENT_POINTS/);
    expect(await one(`select count(*)::int n from usage_events where idempotency_key = 'w3'`)).toEqual({
      n: 0,
    });
  });

  it('charges once per key and never more than the balance', async () => {
    const u = await makeUser({ balance: 1200 });
    await db.query(`update users set free_chats_used = 2 where id = $1`, [u]);
    await spend(u, 'chat_message', 'd1');
    await Promise.all(Array.from({ length: 10 }, () => settle('d1', 1000)));
    expect(await balance(u)).toBe(200);
    await expect(spend(u, 'chat_message', 'd2')).rejects.toThrow(/INSUFFICIENT_POINTS/); // under the minimum
    await db.query(`update point_wallets set balance = 1000 where user_id = $1`, [u]);
    await spend(u, 'chat_message', 'd3');
    expect((await settle('d3', 9999)).cost).toBe(1000);
    expect(await balance(u)).toBe(0);
  });

  it('50 parallel messages cannot share one balance', async () => {
    const u = await makeUser({ balance: 10000 });
    const ok = (
      await Promise.allSettled(Array.from({ length: 50 }, (_, i) => spend(u, 'chat_message', `p${i}`)))
    ).filter((r) => r.status === 'fulfilled');
    expect(ok).toHaveLength(12); // 2 free + 10 × the 1,000 minimum
    for (let i = 0; i < 50; i++) await settle(`p${i}`, 1500);
    expect(await balance(u)).toBe(0);
    expect(await ledgerSum(u)).toBe(-10000);
  });

  it('a failed answer costs nothing, gives a free message back, and can be tried again', async () => {
    const u = await makeUser({ balance: 3000 });
    await spend(u, 'chat_message', 'r1'); // free
    await one(`select refund_spend('r1')`);
    await one(`select refund_spend('r1')`);
    expect(await freeUsed(u)).toBe(0);
    await db.query(`update users set free_chats_used = 2 where id = $1`, [u]);
    await spend(u, 'stars_guide', 'x').catch(() => {});
    await spend(u, 'chat_message', 'plan:1');
    await one(`select refund_spend('plan:1')`);
    expect((await settle('plan:1', 500)).cost).toBe(0); // refunded: never charged
    expect(await spend(u, 'chat_message', 'plan:1')).toMatchObject({ source: 'points' });
    expect((await settle('plan:1', 500)).cost).toBe(500); // the retry is a normal charge
    expect(await balance(u)).toBe(2500);
  });
});

describe('spend(): fixed prices', () => {
  it('weekly free allowance, then the fixed price; idempotent; refunded once', async () => {
    const u = await makeUser({ balance: 5000 });
    expect(await spend(u, 'goods_search', 'g1')).toMatchObject({ source: 'free' });
    expect(await spend(u, 'goods_search', 'g2')).toMatchObject({ source: 'points', cost: 2000 });
    await spend(u, 'goods_search', 'g2');
    expect(await balance(u)).toBe(3000);
    expect((await settle('g2', 777)).cost).toBe(0); // already charged
    expect((await one(`select refund_spend('g2') ok`)).ok).toBe(true);
    expect((await one(`select refund_spend('g2') ok`)).ok).toBe(false);
    expect(await balance(u)).toBe(5000);
    expect(await ledgerSum(u)).toBe(0);
  });
});

describe('moving points to tokens', () => {
  it('multiplies balances, history and prices by 1,000 exactly once', async () => {
    const { loadSqlFiles } = await import('../../../scripts/bundleSql.mjs');
    const sql = loadSqlFiles().find((f) => f.name.includes('0039')).sql;
    const u = await makeUser({ balance: 80 });
    await db.query(
      `insert into points_ledger (user_id, delta, reason, balance_after) values ($1, 100, 'topup', 100), ($1, -20, 'chat_message', 80)`,
      [u],
    );
    const old = {
      point_costs: `{"chat_message":1,"goods_search":2,"match_chat_open":10,"stars_guide":20}`,
      ad_points_per_1000: '10',
      weekly_free: `{"chat_messages":15,"goods_searches":10}`,
    };
    for (const [k, v] of Object.entries(old))
      await db.query(`update app_settings set value = $2::jsonb where key = $1`, [k, v]);
    await db.query(`delete from app_settings where key = 'wallet_unit'`);
    await db.exec(sql);
    await db.exec(sql);
    expect(await balance(u)).toBe(80000);
    expect(await ledgerSum(u)).toBe(80000);
    const val = async (k) => (await one(`select value from app_settings where key = $1`, [k])).value;
    expect(await val('point_costs')).toMatchObject({
      goods_search: 2000,
      match_chat_open: 10000,
      chat_message: 1000,
    });
    expect(await val('ad_points_per_1000')).toBe(10000);
    expect(await val('weekly_free')).toEqual({ goods_searches: 10 });
    expect((await val('topup_packages')).map((p) => p.pi_amount)).toEqual([1, 2, 5, 10]);
  });
});

describe('record_growth_key()', () => {
  it('increments strength on repeat detection and skips muted keys', async () => {
    const u = await makeUser();
    await one(`select record_growth_key($1, 'procrastination', 'weakness')`, [u]);
    await one(`select record_growth_key($1, 'procrastination', 'weakness')`, [u]);
    expect(await one(`select strength from user_growth_keys where user_id = $1`, [u])).toEqual({
      strength: 2,
    });

    await db.query(`update user_growth_keys set muted = true where user_id = $1`, [u]);
    expect((await one(`select record_growth_key($1, 'procrastination', 'weakness') ok`, [u])).ok).toBe(false);
    expect(await one(`select strength from user_growth_keys where user_id = $1`, [u])).toEqual({
      strength: 2,
    });
  });
});

describe('fire_due_reminders()', () => {
  it('notifies once for one-off reminders and moves repeating ones to the next future date', async () => {
    const u = await makeUser({ tz: 'Asia/Colombo' });
    await db.query(
      `insert into reminders (user_id, text, due_at, repeat) values
         ($1, 'once', now() - interval '1 minute', null),
         ($1, 'daily', now() - interval '3 days 1 minute', 'daily'),
         ($1, 'later', now() + interval '1 hour', null)`,
      [u],
    );
    const n = (await one(`select fire_due_reminders() n`)).n;
    expect(n).toBe(2);
    expect((await one(`select fire_due_reminders() n`)).n).toBe(0);
    const daily = await one(`select due_at > now() future, notified_at from reminders where text = 'daily'`);
    expect(daily).toEqual({ future: true, notified_at: null });
    expect(await one(`select count(*)::int n from notifications where user_id = $1`, [u])).toEqual({ n: 2 });
  });
});
