import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeAll } from 'vitest';
import { createTestDb } from '../helpers/pgliteDb.js';

const RESET = readFileSync(
  new URL('../../../supabase/maintenance/reset_testnet_points.sql', import.meta.url),
  'utf8',
);
let db;
const one = async (sql, p) => (await db.query(sql, p)).rows[0];
const user = async (name, network = 'mainnet') =>
  (
    await one(`insert into users (pi_uid, pi_username, network) values ($1, $2, $3) returning id`, [
      name,
      name,
      network,
    ])
  ).id;
const pay = (u, id, network) =>
  db.query(
    `insert into pi_u2a_transactions (pi_payment_id, user_id, package_id, amount, points_to_credit, status, raw_payment)
     values ($1, $2, 'pi1', 1, 100, 'approved', $3)`,
    [id, u, JSON.stringify({ network })],
  );
const complete = (id) => db.query(`select complete_pi_payment($1, $2, null)`, [id, `tx-${id}`]);
const balance = async (u) =>
  Number((await one(`select balance from point_wallets where user_id = $1`, [u])).balance);

beforeAll(async () => {
  db = await createTestDb();
}, 120_000);

describe('reset_testnet_points.sql', () => {
  it('zeroes test points, unlocks and payments, keeps the ledger adding up, and is safe to run again', async () => {
    const a = await user('tester_a');
    const b = await user('tester_b');
    await pay(a, 'p1', 'Pi Testnet');
    await complete('p1');
    await db.query(`update users set feed_unlocked_at = now() where id = $1`, [b]);
    expect(await balance(a)).toBe(100);
    const t = await user('tester_a', 'testnet'); // same Pi user on the Testnet site: a separate account
    await pay(t, 'p1t', 'Pi Testnet');
    await complete('p1t');

    await db.exec(RESET);
    expect(await balance(a)).toBe(0);
    expect(await balance(t)).toBe(100); // the Testnet site keeps its test points
    const sum = await one(`select sum(delta)::int as s from points_ledger where user_id = $1`, [a]);
    expect(sum.s).toBe(0);
    expect((await one(`select feed_unlocked_at from users where id = $1`, [b])).feed_unlocked_at).toBeNull();
    expect((await one(`select count(*)::int as n from pi_u2a_transactions`)).n).toBe(1);
    expect((await one(`select count(*)::int as n from users where id in ($1, $2)`, [a, b])).n).toBe(2);
    const log = await one(`select metadata from audit_log where action = 'points.testnet_reset'`);
    expect(log.metadata).toEqual({ wallets: 1, points: 100, unlocks: 1, payments: 1 });

    await db.exec(RESET);
    expect(await balance(a)).toBe(0);
  });

  it('changes nothing once a real Mainnet payment exists', async () => {
    const c = await user('real_user');
    await pay(c, 'p2', 'Pi Network');
    await complete('p2');
    await expect(db.exec(RESET)).rejects.toThrow(/MAINNET_PAYMENT_FOUND/);
    expect(await balance(c)).toBe(100);
    expect((await one(`select count(*)::int as n from pi_u2a_transactions`)).n).toBe(2);
  });
});

describe('dashboard money (0038)', () => {
  it('counts Mainnet accounts only', async () => {
    const o = (await one(`select admin_overview() as o`)).o;
    expect(o.pi_received.count_30d).toBe(1);
    expect(o.points.outstanding).toBe(100);
  });
});
