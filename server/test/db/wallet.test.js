import { describe, it, expect, beforeAll } from 'vitest';
import { createTestDb } from '../helpers/pgliteDb.js';
import { loadSqlFiles } from '../../../scripts/bundleSql.mjs';

let db;
const q = async (sql, p) => (await db.query(sql, p)).rows;
const one = async (sql, p) => (await q(sql, p))[0];
const cat = async (key) => (await one(`select id from life_categories where key = $1`, [key])).id;
const balance = async (u) =>
  Number((await one(`select balance from point_wallets where user_id = $1`, [u]))?.balance ?? 0);
const statusOf = async (u, key) =>
  await one(
    `select uc.status, uc.slot_source from user_categories uc join life_categories c on c.id = uc.category_id
              where uc.user_id = $1 and c.key = $2 and uc.removed_at is null`,
    [u, key],
  );

async function makeUser(points = 0) {
  const band = (await one(`select id from age_groups where key = '18-22'`)).id;
  const u = (
    await one(
      `insert into users (pi_uid, pi_username, age_group_id, life_situation, timezone, created_at)
     values (gen_random_uuid()::text, 'w_' || substr(md5(random()::text),1,10), $1, 'working', 'Asia/Colombo', now() - interval '3 days')
     returning id`,
      [band],
    )
  ).id;
  await db.query(`insert into point_wallets (user_id, balance) values ($1, $2)`, [u, points]);
  return u;
}
const addCat = async (u, key, paid = false) =>
  db.query(`select add_user_category($1, $2, $3)`, [u, await cat(key), paid]);
async function payment(u, id, points, status = 'approved') {
  await db.query(
    `insert into pi_u2a_transactions (pi_payment_id, user_id, package_id, amount, points_to_credit, status)
     values ($1, $2, 'pi1', 1, $3, $4)`,
    [id, u, points, status],
  );
}

beforeAll(async () => {
  db = await createTestDb();
}, 120_000);

describe('categories are free (0032)', () => {
  it('a category asked as paid is added free, charges nothing, and weekly billing has nothing to charge', async () => {
    const u = await makeUser(100);
    for (const k of ['health', 'financial_literacy', 'vehicles', 'cooking_nutrition', 'travel_culture'])
      await addCat(u, k, true);
    expect(await balance(u)).toBe(100);
    expect(await statusOf(u, 'travel_culture')).toEqual({ status: 'active', slot_source: 'free' });
    await db.query(`select bill_week($1, current_date)`, [u]);
    expect(await balance(u)).toBe(100);
  });

  it('0040 puts the no-limit rules back when 0030 (with its change limit) was run again later', async () => {
    const files = loadSqlFiles();
    const sql = (n) => files.find((f) => f.name.includes(n)).sql;
    const fns = sql('/0030_').slice(sql('/0030_').indexOf('create or replace function add_user_category'));
    await db.exec(fns);
    const u = await makeUser(0);
    // An old account: the 24 hour grace of new accounts does not apply.
    await db.query(`update users set created_at = now() - interval '60 days' where id = $1`, [u]);
    const keys = [
      'health',
      'financial_literacy',
      'vehicles',
      'cooking_nutrition',
      'travel_culture',
      'engineering',
    ];
    await expect(
      (async () => {
        for (const k of keys) await addCat(u, k, false);
      })(),
    ).rejects.toThrow(/CATEGORY_(CHANGE_)?LIMIT/);
    await db.exec(sql('/0040_'));
    await db.query(`delete from user_categories where user_id = $1`, [u]);
    for (let round = 0; round < 3; round++)
      for (const k of keys) {
        await addCat(u, k, false);
        await db.query(
          `select remove_user_category($1, (select id from life_categories where key = $2 and deleted_at is null))`,
          [u, k],
        );
      }
  });
});

describe('complete_pi_payment', () => {
  it('credits exactly once, even with 20 parallel completions', async () => {
    const u = await makeUser(0);
    await payment(u, 'pay-par', 150);
    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        one(`select complete_pi_payment('pay-par', 'tx-par', '{"x":1}') as r`),
      ),
    );
    expect(results.filter((r) => r.r.credited)).toHaveLength(1);
    expect(await balance(u)).toBe(150);
    expect(
      await one(`select count(*)::int n from points_ledger where user_id = $1 and reason = 'topup'`, [u]),
    ).toEqual({ n: 1 });
    expect(
      await one(`select status, credited, txid from pi_u2a_transactions where pi_payment_id = 'pay-par'`),
    ).toEqual({
      status: 'completed',
      credited: true,
      txid: 'tx-par',
    });
    expect(await one(`select count(*)::int n from audit_log where target_id = 'pay-par'`)).toEqual({ n: 1 });
  });

  it('uses the points fixed at approve time and never credits cancelled payments', async () => {
    const u = await makeUser(0);
    await payment(u, 'pay-fixed', 100);
    await db.query(`update app_settings set value = '1' where key = 'tokens_usd_per_million'`);
    await one(`select complete_pi_payment('pay-fixed', 'tx-fixed', null) as r`);
    expect(await balance(u)).toBe(100);
    await db.query(`update app_settings set value = '3' where key = 'tokens_usd_per_million'`);
    await payment(u, 'pay-cancelled', 100, 'cancelled');
    const r = await one(`select complete_pi_payment('pay-cancelled', 'tx-c', null) as r`);
    expect(r.r).toMatchObject({ credited: false, status: 'cancelled' });
    expect(await balance(u)).toBe(100);
    await expect(db.query(`select complete_pi_payment('nope', 'x', null)`)).rejects.toThrow(
      /PAYMENT_NOT_FOUND/,
    );
  });
});

describe('wallet_overview & reminders', () => {
  it('reports usage and no weekly category charge', async () => {
    const u = await makeUser(200);
    for (const k of ['health', 'financial_literacy', 'vehicles', 'travel_culture']) await addCat(u, k);
    await db.query(`select spend($1, 'chat_message', 'r', 'ov-1')`, [u]);
    const o = (await one(`select wallet_overview($1) as o`, [u])).o;
    expect(o).toMatchObject({
      balance: 200,
      next_weekly_charge: 0, // categories are free (0032)
      paid_categories: { active: 0, paused: 0 },
    });
    expect(o.free_chat).toEqual({ limit: 15, used: 1 });
  });

  it('sends a low-balance reminder once a week, only to users who spend', async () => {
    const spender = await makeUser(25);
    await db.query(`select charge_points($1, 5, 'admin_adjust', null, null, 'lb-1')`, [spender]);
    const idle = await makeUser(0);
    await db.query(`select notify_wallet_reminders()`);
    await db.query(`select notify_wallet_reminders()`);
    const n = async (u) =>
      (
        await one(`select count(*)::int n from notifications where user_id = $1 and type = 'low_balance'`, [
          u,
        ])
      ).n;
    expect(await n(spender)).toBe(1);
    expect(await n(idle)).toBe(0);
  });
});
