import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useTestConfig } from './helpers/testConfig.js';
import { fakeDb, opArg, hasOp } from './helpers/fakeDb.js';

useTestConfig({ PI_API_KEY: 'test-key', PI_SANDBOX: 'true' });

const U = { id: 'u1', pi_uid: 'pi-1', status: 'active' };
const OTHER = { id: 'u2', pi_uid: 'pi-2', status: 'active' };
const users = { u1: U, u2: OTHER };
vi.mock('../src/services/userService.js', () => ({
  getUserById: vi.fn(async (id) => users[id] && { ...users[id] }),
}));
const extraSettings = { feed_lifetime_pi: 0.9 };
let unlockedAt = null;
vi.mock('../src/services/settingsService.js', () => ({
  getSetting: vi.fn(async (k, d) => extraSettings[k] ?? d),
  paymentsEnabled: vi.fn(async (n) => extraSettings[`pi_${n}_payments_enabled`] ?? true),
  getSettings: vi.fn(async () => ({
    tokens_usd_per_million: 3,
    min_topup_pi: 1,
    topup_packages: [
      { id: 'pi1', pi_amount: 1, bonus_points: 0 },
      { id: 'pi5', pi_amount: 5, bonus_points: 25 },
      { id: 'pi10', pi_amount: 10, bonus_points: 0 },
    ],
  })),
}));

let piUsd = 0.06; // 1 Pi = 20,000 tokens at $3 a million
vi.mock('../src/services/piRateService.js', () => ({
  getPiUsd: vi.fn(async () => ({ rate: piUsd, at: Date.now() })),
}));

let fake;
vi.mock('../src/db.js', () => ({ db: () => fake.client }));

const svc = await import('../src/services/paymentService.js');
const { setPiFetch } = await import('../src/services/piU2aService.js');

// ---- in-memory pi_u2a_transactions + crediting (mirrors complete_pi_payment) ----
let txs;
let credits;
function makeDb() {
  txs = new Map();
  credits = [];
  const matches = (row, ops) =>
    ops.every((o) => {
      if (o[0] === 'eq') return row[o[1]] === o[2];
      if (o[0] === 'in') return o[2].includes(row[o[1]]);
      return true;
    });
  fake = fakeDb({
    tables: {
      pi_u2a_transactions: (ops) => {
        if (hasOp(ops, 'insert')) {
          const row = ops.find((o) => o[0] === 'insert')[1];
          if (txs.has(row.pi_payment_id)) return { error: { code: '23505' } };
          const r = { credited: false, ...row };
          txs.set(row.pi_payment_id, r);
          return { data: r };
        }
        if (hasOp(ops, 'update')) {
          const patch = ops.find((o) => o[0] === 'update')[1];
          for (const r of txs.values()) if (matches(r, ops)) Object.assign(r, patch);
          return { data: null };
        }
        if (hasOp(ops, 'lt'))
          return { data: [...txs.values()].filter((r) => matches(r, ops)).map((r) => ({ ...r })) };
        const r = txs.get(opArg(ops, 'eq', 'pi_payment_id'));
        return { data: r ? { ...r } : null };
      },
      point_wallets: () => ({ data: { balance: credits.reduce((a, b) => a + b, 0) } }),
      users: () => ({ data: { feed_unlocked_at: unlockedAt } }),
    },
    rpc: {
      complete_pi_payment: ({ p_payment_id, p_txid }) => {
        const r = txs.get(p_payment_id);
        if (r && !r.credited && ['created', 'approved'].includes(r.status)) {
          Object.assign(r, { credited: true, status: 'completed', txid: p_txid });
          credits.push(r.points_to_credit);
          return {
            data: { credited: true, points: r.points_to_credit, balance: credits.reduce((a, b) => a + b, 0) },
          };
        }
        return {
          data: { credited: false, points: r?.points_to_credit, balance: credits.reduce((a, b) => a + b, 0) },
        };
      },
    },
  });
}

// ---- fake Pi Platform API ----
let piPayments;
let piCalls;
function dto(over = {}) {
  return {
    identifier: 'pay1',
    user_uid: 'pi-1',
    amount: 5,
    memo: 'LifeLamp wallet top-up',
    metadata: { packageId: 'pi5', appUserId: 'u1' },
    direction: 'user_to_app',
    network: 'Pi Testnet',
    status: {
      developer_approved: false,
      transaction_verified: false,
      developer_completed: false,
      cancelled: false,
      user_cancelled: false,
    },
    transaction: null,
    ...over,
  };
}
function setupPi() {
  piPayments = new Map();
  piCalls = [];
  setPiFetch(async (url, init) => {
    const m = /\/v2\/payments\/([^/]+)(?:\/(approve|complete|cancel))?$/.exec(url);
    piCalls.push([init.method, m?.[2] ?? 'get', init.headers.Authorization]);
    const p = piPayments.get(decodeURIComponent(m[1]));
    if (!p) return new Response(JSON.stringify({ error: 'not_found' }), { status: 404 });
    if (m[2] === 'approve') p.status.developer_approved = true;
    if (m[2] === 'complete') p.status.developer_completed = true;
    if (m[2] === 'cancel') p.status.cancelled = true;
    return new Response(JSON.stringify(p), { status: 200 });
  });
}
const signed = (p, txid = 'tx123456789') => {
  p.transaction = { txid, verified: true, _link: 'x' };
  p.status.transaction_verified = true;
};

beforeEach(() => {
  makeDb();
  setupPi();
  U.status = 'active';
  unlockedAt = null;
  extraSettings.feed_lifetime_pi = 0.9;
});

describe('packages', () => {
  it('computes tokens on the server from the Pi price in dollars ($3 = 1,000,000 tokens) + bonus', async () => {
    const { packages } = await svc.getPackages();
    expect(packages).toEqual([
      { id: 'pi1', piAmount: 1, usd: 0.06, basePoints: 20000, bonusPoints: 0, points: 20000 },
      { id: 'pi5', piAmount: 5, usd: 0.3, basePoints: 100000, bonusPoints: 25, points: 100025 },
      { id: 'pi10', piAmount: 10, usd: 0.6, basePoints: 200000, bonusPoints: 0, points: 200000 },
    ]);
  });
});

describe('approve', () => {
  it('verifies with Pi, freezes points, approves at Pi with the Key header', async () => {
    piPayments.set('pay1', dto());
    expect(await svc.approve('u1', 'pay1')).toEqual({ status: 'approved', points: 100025 });
    expect(txs.get('pay1')).toMatchObject({
      user_id: 'u1',
      amount: 5,
      points_to_credit: 100025,
      status: 'approved',
    });
    expect(piCalls.map((c) => c[1])).toEqual(['get', 'approve']);
    expect(piCalls[0][2]).toBe('Key test-key');
  });

  it('freezes the tokens and the Pi price at approve time: a later price changes nothing', async () => {
    piPayments.set('pay1', dto());
    await svc.approve('u1', 'pay1');
    piUsd = 0.6;
    expect((await svc.approve('u1', 'pay1')).points).toBe(100025);
    expect(txs.get('pay1')).toMatchObject({ points_to_credit: 100025, pi_usd_rate: 0.06 });
    piUsd = 0.06;
  });

  it.each([
    ['wrong amount', { amount: 4 }, 'PAYMENT_AMOUNT_MISMATCH'],
    ['unknown package', { metadata: { packageId: 'free-stuff', appUserId: 'u1' } }, 'PACKAGE_NOT_FOUND'],
    ['another Pi user', { user_uid: 'pi-2' }, 'PAYMENT_USER_MISMATCH'],
    [
      'another app user in metadata',
      { metadata: { packageId: 'pi5', appUserId: 'u2' } },
      'PAYMENT_USER_MISMATCH',
    ],
    ['app-to-user direction', { direction: 'app_to_user' }, 'PAYMENT_INVALID'],
    ['a Mainnet payment on a Testnet deployment', { network: 'Pi Network' }, 'PAYMENT_WRONG_NETWORK'],
  ])('rejects %s and never approves at Pi', async (_n, over, code) => {
    piPayments.set('pay1', dto(over));
    await expect(svc.approve('u1', 'pay1')).rejects.toMatchObject({ code });
    expect(piCalls.map((c) => c[1])).toEqual(['get']);
    expect(txs.size).toBe(0);
  });

  it('blocks users under age review or suspended', async () => {
    U.status = 'age_review';
    piPayments.set('pay1', dto());
    await expect(svc.approve('u1', 'pay1')).rejects.toMatchObject({ code: 'PAYMENTS_BLOCKED' });
    expect(piCalls).toHaveLength(0);
  });

  it('is safe to call twice', async () => {
    piPayments.set('pay1', dto());
    await svc.approve('u1', 'pay1');
    await svc.approve('u1', 'pay1');
    expect(txs.size).toBe(1);
    expect(piCalls.filter((c) => c[1] === 'approve')).toHaveLength(1);
  });
});

describe('complete', () => {
  it('completes at Pi and credits exactly once, even when called twice', async () => {
    const p = dto();
    piPayments.set('pay1', p);
    await svc.approve('u1', 'pay1');
    signed(p);
    const r1 = await svc.complete('u1', 'pay1', 'tx123456789');
    const r2 = await svc.complete('u1', 'pay1', 'tx123456789');
    expect(r1).toMatchObject({ status: 'completed', credited: true, points: 100025 });
    expect(r2).toMatchObject({ status: 'completed', credited: false });
    expect(credits).toEqual([100025]);
    expect(piCalls.filter((c) => c[1] === 'complete')).toHaveLength(1);
  });

  it('refuses a txid that Pi does not know for this payment, and an unverified transaction', async () => {
    const p = dto();
    piPayments.set('pay1', p);
    await svc.approve('u1', 'pay1');
    signed(p, 'realtx123456');
    await expect(svc.complete('u1', 'pay1', 'faketx123456')).rejects.toMatchObject({ code: 'TXID_MISMATCH' });
    p.transaction.verified = false;
    p.status.transaction_verified = false;
    expect(await svc.complete('u1', 'pay1', 'realtx123456')).toEqual({ status: 'pending_verification' });
    expect(credits).toEqual([]);
  });

  it("does not credit when Pi's /complete fails", async () => {
    const p = dto();
    piPayments.set('pay1', p);
    await svc.approve('u1', 'pay1');
    signed(p);
    setPiFetch(async (url, _init) =>
      url.endsWith('/complete')
        ? new Response('{}', { status: 400 })
        : new Response(JSON.stringify(p), { status: 200 }),
    );
    await expect(svc.complete('u1', 'pay1', 'tx123456789')).rejects.toMatchObject({ code: 'PI_API_ERROR' });
    expect(credits).toEqual([]);
  });

  it("another user cannot complete someone else's payment", async () => {
    piPayments.set('pay1', dto());
    await svc.approve('u1', 'pay1');
    await expect(svc.complete('u2', 'pay1', 'tx123456789')).rejects.toMatchObject({
      code: 'PAYMENT_NOT_FOUND',
    });
  });
});

describe('incomplete payments & reconciliation', () => {
  it('completes a signed incomplete payment (credit once across complete + incomplete)', async () => {
    const p = dto();
    piPayments.set('pay1', p);
    await svc.approve('u1', 'pay1');
    signed(p);
    expect(await svc.resolveIncomplete('u1', 'pay1')).toMatchObject({ status: 'completed', credited: true });
    expect(await svc.complete('u1', 'pay1', 'tx123456789')).toMatchObject({ credited: false });
    expect(credits).toEqual([100025]);
  });

  it('cancels an incomplete payment we never approved so the user is unblocked', async () => {
    piPayments.set('pay9', dto({ identifier: 'pay9' }));
    expect(await svc.resolveIncomplete('u1', 'pay9')).toEqual({ status: 'cancelled' });
    expect(piCalls.map((c) => c[1])).toContain('cancel');
  });

  it("refuses another user's incomplete payment", async () => {
    piPayments.set('pay1', dto({ user_uid: 'pi-2' }));
    await expect(svc.resolveIncomplete('u1', 'pay1')).rejects.toMatchObject({
      code: 'PAYMENT_USER_MISMATCH',
    });
  });

  it('reconciliation completes stuck approved payments; complete + incomplete + reconcile credit once', async () => {
    const p = dto();
    piPayments.set('pay1', p);
    await svc.approve('u1', 'pay1');
    signed(p);
    const r = await svc.reconcileStuckPayments();
    expect(r).toEqual({ checked: 1, results: { completed: 1 } });
    await svc.resolveIncomplete('u1', 'pay1');
    await svc.complete('u1', 'pay1', 'tx123456789');
    expect(credits).toEqual([100025]);
  });
});

describe('lifetime feed unlock (0030)', () => {
  const unlock = (over = {}) =>
    dto({ amount: 0.9, metadata: { packageId: 'feed_lifetime', appUserId: 'u1' }, ...over });

  it('approves the admin price with no points, and keeps that price after a price change', async () => {
    const p = unlock();
    piPayments.set('pay1', p);
    expect(await svc.approve('u1', 'pay1')).toEqual({ status: 'approved', points: 0 });
    expect(txs.get('pay1')).toMatchObject({ package_id: 'feed_lifetime', amount: 0.9, points_to_credit: 0 });
    extraSettings.feed_lifetime_pi = 2; // the admin changes the price while the user signs
    signed(p);
    expect(await svc.complete('u1', 'pay1', 'tx123456789')).toMatchObject({ status: 'completed' });
  });

  it('refuses another amount, and a second unlock for an unlocked account', async () => {
    piPayments.set('pay1', unlock({ amount: 0.5 }));
    await expect(svc.approve('u1', 'pay1')).rejects.toMatchObject({ code: 'PAYMENT_AMOUNT_MISMATCH' });
    unlockedAt = '2026-12-01T00:00:00Z';
    piPayments.set('pay2', unlock({ identifier: 'pay2' }));
    await expect(svc.approve('u1', 'pay2')).rejects.toMatchObject({ code: 'ALREADY_UNLOCKED' });
    expect(piCalls.filter((c) => c[1] === 'approve')).toHaveLength(0);
  });
});

describe('both networks on one API (0038)', () => {
  beforeEach(() => {
    useTestConfig({ PI_API_KEY_MAINNET: 'main-key', PI_API_KEY_TESTNET: 'test-key', PI_NETWORK: 'mainnet' });
    U.network = 'mainnet';
  });
  afterEach(() => {
    useTestConfig({ PI_API_KEY: 'test-key', PI_SANDBOX: 'true' });
    delete U.network;
    delete extraSettings.pi_mainnet_payments_enabled;
  });

  it('approves and completes a Mainnet payment with the Mainnet key, crediting once', async () => {
    const p = dto({ network: 'Pi Network' });
    piPayments.set('pay1', p);
    expect(await svc.approve('u1', 'pay1')).toEqual({ status: 'approved', points: 100025 });
    signed(p);
    expect(await svc.complete('u1', 'pay1', 'tx123456789')).toMatchObject({ credited: true, points: 100025 });
    await svc.complete('u1', 'pay1', 'tx123456789');
    expect(credits).toEqual([100025]);
    expect(new Set(piCalls.map((c) => c[2]))).toEqual(new Set(['Key main-key']));
  });

  it('a Testnet account uses the Testnet key', async () => {
    U.network = 'testnet';
    piPayments.set('pay1', dto());
    await svc.approve('u1', 'pay1');
    expect(new Set(piCalls.map((c) => c[2]))).toEqual(new Set(['Key test-key']));
  });

  it('refuses test Pi on a Mainnet account', async () => {
    piPayments.set('pay1', dto());
    await expect(svc.approve('u1', 'pay1')).rejects.toMatchObject({ code: 'PAYMENT_WRONG_NETWORK' });
    expect(txs.size).toBe(0);
  });

  it('the admin switch stops new payments but still completes one already approved', async () => {
    const p = dto({ network: 'Pi Network' });
    piPayments.set('pay1', p);
    await svc.approve('u1', 'pay1');
    extraSettings.pi_mainnet_payments_enabled = false;
    piPayments.set('pay2', dto({ identifier: 'pay2', network: 'Pi Network' }));
    await expect(svc.approve('u1', 'pay2')).rejects.toMatchObject({ code: 'PAYMENTS_OFF' });
    expect((await svc.packagesFor('u1')).enabled).toBe(false);
    signed(p);
    expect(await svc.complete('u1', 'pay1', 'tx123456789')).toMatchObject({ credited: true });
  });
});
