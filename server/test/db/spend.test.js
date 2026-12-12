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

beforeAll(async () => {
  db = await createTestDb();
  // Small allowances so the tests are quick.
  await db.query(
    `update app_settings set value = '{"chat_messages":2,"match_chats":1,"goods_searches":1,"voice_transcriptions":1}' where key = 'weekly_free'`,
  );
}, 120_000);

describe('spend()', () => {
  it('uses the weekly free allowance first, then points', async () => {
    const u = await makeUser({ balance: 5 });
    expect(await spend(u, 'chat_message', 'k1')).toMatchObject({ source: 'free', cost: 0, free_left: 1 });
    expect(await spend(u, 'chat_message', 'k2')).toMatchObject({ source: 'free', free_left: 0 });
    const third = await spend(u, 'chat_message', 'k3');
    expect(third).toMatchObject({ source: 'points', cost: 1 });
    expect(Number(third.balance)).toBe(4);
    const ledger = await one(
      `select delta, reason, balance_after from points_ledger where idempotency_key = 'k3'`,
    );
    expect(ledger).toMatchObject({ delta: -1, reason: 'chat_message' });
  });

  it('raises INSUFFICIENT_POINTS and records nothing', async () => {
    const u = await makeUser({ balance: 0 });
    await spend(u, 'chat_message', 'i1');
    await spend(u, 'chat_message', 'i2');
    await expect(spend(u, 'chat_message', 'i3')).rejects.toThrow(/INSUFFICIENT_POINTS/);
    expect(await one(`select count(*)::int n from usage_events where idempotency_key = 'i3'`)).toEqual({
      n: 0,
    });
  });

  it('is idempotent: the same key never charges twice', async () => {
    const u = await makeUser({ balance: 10 });
    await spend(u, 'chat_message', 'd1');
    await spend(u, 'chat_message', 'd2');
    await spend(u, 'chat_message', 'd3');
    await spend(u, 'chat_message', 'd3');
    expect(await balance(u)).toBe(9);
  });

  it('never goes negative under 50 parallel requests', async () => {
    const u = await makeUser({ balance: 10 });
    const results = await Promise.allSettled(
      Array.from({ length: 50 }, (_, i) => spend(u, 'chat_message', `p${i}`)),
    );
    const ok = results.filter((r) => r.status === 'fulfilled');
    expect(ok).toHaveLength(12); // 2 free + 10 paid
    expect(await balance(u)).toBe(0);
  });

  it('refund_spend gives back free allowance or points exactly once', async () => {
    const u = await makeUser({ balance: 3 });
    await spend(u, 'chat_message', 'r1'); // free
    await spend(u, 'chat_message', 'r2'); // free
    await spend(u, 'chat_message', 'r3'); // points
    expect(await balance(u)).toBe(2);
    expect((await one(`select refund_spend('r3') ok`)).ok).toBe(true);
    expect((await one(`select refund_spend('r3') ok`)).ok).toBe(false);
    expect(await balance(u)).toBe(3);
    expect(await one(`select delta, reason from points_ledger where idempotency_key = 'r3:rev'`)).toEqual({
      delta: 1,
      reason: 'reversal',
    });
    await one(`select refund_spend('r1')`);
    expect(await spend(u, 'chat_message', 'r4')).toMatchObject({ source: 'free' });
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
