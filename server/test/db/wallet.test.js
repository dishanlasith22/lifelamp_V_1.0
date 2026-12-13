import { describe, it, expect, beforeAll } from 'vitest';
import { createTestDb } from '../helpers/pgliteDb.js';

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
  await db.query(`update app_settings set value = '4' where key = 'category_change_limit_per_30d'`);
  await db.query(`update app_settings set value = '20' where key = 'category_change_limit_per_30d'`);
}, 120_000);

describe('paid extra categories', () => {
  it('free slots first; then 402-style error unless paid is allowed; paid charges this week once', async () => {
    const u = await makeUser(50);
    for (const k of ['health', 'financial_literacy', 'vehicles']) await addCat(u, k);
    await expect(addCat(u, 'cooking_nutrition')).rejects.toThrow(/CATEGORY_LIMIT_REACHED/);
    await addCat(u, 'cooking_nutrition', true);
    expect(await statusOf(u, 'cooking_nutrition')).toEqual({ status: 'active', slot_source: 'paid' });
    expect(await balance(u)).toBe(30);
    const led = await one(`select delta, reason from points_ledger where user_id = $1`, [u]);
    expect(led).toEqual({ delta: -20, reason: 'extra_category_week' });
  });

  it('insufficient points → INSUFFICIENT_POINTS and nothing saved', async () => {
    const u = await makeUser(5);
    for (const k of ['health', 'financial_literacy', 'vehicles']) await addCat(u, k);
    await expect(addCat(u, 'cooking_nutrition', true)).rejects.toThrow(/INSUFFICIENT_POINTS/);
    expect(await statusOf(u, 'cooking_nutrition')).toBeUndefined();
    expect(await balance(u)).toBe(5);
  });

  it('remove + re-add in the same week does not charge twice; freeing a free slot promotes the oldest paid', async () => {
    const u = await makeUser(100);
    for (const k of ['health', 'financial_literacy', 'vehicles']) await addCat(u, k);
    await addCat(u, 'cooking_nutrition', true);
    await db.query(`select remove_user_category($1, $2)`, [u, await cat('cooking_nutrition')]);
    await addCat(u, 'cooking_nutrition', true);
    expect(await balance(u)).toBe(80);
    await db.query(`select remove_user_category($1, $2)`, [u, await cat('health')]);
    expect(await statusOf(u, 'cooking_nutrition')).toEqual({ status: 'active', slot_source: 'free' });
  });
});

describe('weekly billing', () => {
  it('bills once per week; pauses the newest paid categories when points run out; top-up resumes them', async () => {
    const u = await makeUser(100);
    for (const k of ['health', 'financial_literacy', 'vehicles']) await addCat(u, k);
    await addCat(u, 'cooking_nutrition', true); // 80 left
    await addCat(u, 'fitness_sports', true); // 60 left
    await db.query(`update point_wallets set balance = 25 where user_id = $1`, [u]);
    const nextWeek = (await one(`select (user_week_start('Asia/Colombo') + 7)::text as d`)).d;
    const r1 = await one(`select bill_week($1, $2::date) as r`, [u, nextWeek]);
    expect(r1.r).toEqual({ charged: 20, paused: 1 });
    expect(await statusOf(u, 'cooking_nutrition')).toMatchObject({ status: 'active' });
    expect(await statusOf(u, 'fitness_sports')).toMatchObject({ status: 'paused' });
    expect(await balance(u)).toBe(5);
    const again = await one(`select bill_week($1, $2::date) as r`, [u, nextWeek]);
    expect(again.r).toEqual({ already_billed: true });
    expect(
      await one(`select count(*)::int n from notifications where user_id = $1 and type = 'category_paused'`, [
        u,
      ]),
    ).toEqual({ n: 1 });

    await payment(u, 'pay-resume', 100);
    const c = await one(`select complete_pi_payment('pay-resume', 'tx-resume', null) as r`);
    expect(c.r).toMatchObject({ credited: true, points: 100, resumed_categories: 1 });
    expect(await statusOf(u, 'fitness_sports')).toMatchObject({ status: 'active' });
  });

  it('bill_due_weeks only bills users with paid categories whose week is not billed yet', async () => {
    const u = await makeUser(100);
    for (const k of ['health', 'financial_literacy', 'vehicles']) await addCat(u, k);
    await addCat(u, 'travel_culture', true);
    const n1 = (await one(`select bill_due_weeks() as n`)).n;
    expect(n1).toBeGreaterThanOrEqual(1);
    // the current week was already charged at add time → no second charge
    expect(await balance(u)).toBe(80);
    const n2 = (await one(`select bill_due_weeks() as n`)).n;
    expect(n2).toBe(0);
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
    await db.query(`update app_settings set value = '999' where key = 'points_per_pi'`);
    await one(`select complete_pi_payment('pay-fixed', 'tx-fixed', null) as r`);
    expect(await balance(u)).toBe(100);
    await db.query(`update app_settings set value = '100' where key = 'points_per_pi'`);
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
  it('reports usage, upcoming charge and weeks left', async () => {
    const u = await makeUser(200);
    for (const k of ['health', 'financial_literacy', 'vehicles']) await addCat(u, k);
    await addCat(u, 'travel_culture', true); // 180 left, 20/week known cost
    await db.query(`select spend($1, 'chat_message', 'r', 'ov-1')`, [u]);
    const o = (await one(`select wallet_overview($1) as o`, [u])).o;
    expect(o).toMatchObject({
      balance: 180,
      next_weekly_charge: 20,
      paid_categories: { active: 1, paused: 0 },
    });
    expect(o.usage.chat_messages).toBe(1);
    expect(o.free.chat_messages).toBe(100);
    expect(o.weeks_left).toBeGreaterThan(0);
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
