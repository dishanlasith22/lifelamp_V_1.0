import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useTestConfig } from './helpers/testConfig.js';
import { fakeDb, opArg, hasOp } from './helpers/fakeDb.js';

useTestConfig({ ADMIN_PI_UIDS: '' });

let fake;
vi.mock('../src/db.js', () => ({ db: () => fake.client }));

const { upsertPiUser } = await import('../src/services/userService.js');

/**
 * users table: `byUid` = row found by pi_uid, `byName` = live row found by pi_username.
 * Records every update / insert patch.
 */
function setup({ byUid = null, byName = null } = {}) {
  const writes = [];
  fake = fakeDb({
    tables: {
      users: (ops) => {
        const upd = ops.find((o) => o[0] === 'update');
        const ins = ops.find((o) => o[0] === 'insert');
        if (upd) {
          writes.push({ update: upd[1], id: opArg(ops, 'eq', 'id') });
          return { data: { id: opArg(ops, 'eq', 'id'), ...upd[1] }, error: null };
        }
        if (ins) {
          if (
            byName &&
            ins[1].pi_username === byName.pi_username &&
            !writes.some((w) => w.update?.pi_username)
          )
            return { data: null, error: { code: '23505', message: 'duplicate key' } };
          writes.push({ insert: ins[1] });
          return { data: { id: 'new-id', ...ins[1] }, error: null };
        }
        if (opArg(ops, 'eq', 'pi_uid') !== undefined) return { data: byUid, error: null };
        if (opArg(ops, 'eq', 'pi_username') !== undefined) return { data: byName, error: null };
        return { data: null, error: null };
      },
    },
  });
  return writes;
}

describe('upsertPiUser', () => {
  beforeEach(() => vi.clearAllMocks());

  it('updates the account found by uid', async () => {
    const writes = setup({ byUid: { id: 'u1', role: 'user', deleted_at: null } });
    const { isNew } = await upsertPiUser({ uid: 'pi-1', username: 'alice' });
    expect(isNew).toBe(false);
    expect(writes).toEqual([{ update: { pi_uid: 'pi-1', pi_username: 'alice' }, id: 'u1' }]);
  });

  it('inserts a new account when neither uid nor username is known', async () => {
    const writes = setup();
    const { isNew } = await upsertPiUser({ uid: 'pi-1', username: 'alice' });
    expect(isNew).toBe(true);
    expect(writes).toEqual([{ insert: { pi_uid: 'pi-1', pi_username: 'alice', network: 'testnet' } }]);
  });

  it('re-links the same Pi username coming from another Pi app (new uid) instead of failing', async () => {
    const writes = setup({
      byName: { id: 'u1', role: 'super_admin', pi_uid: 'sandbox-uid', pi_username: 'alice' },
    });
    const { user, isNew } = await upsertPiUser({ uid: 'prod-uid', username: 'alice' });
    expect(isNew).toBe(false);
    expect(user.id).toBe('u1');
    expect(writes).toEqual([{ update: { pi_uid: 'prod-uid', pi_username: 'alice' }, id: 'u1' }]);
  });

  it('moves a dev-login account aside instead of handing it to a real Pi user', async () => {
    const writes = setup({
      byName: { id: 'abcd-ef01-2345-6789', role: 'user', pi_uid: 'dev-alice', pi_username: 'alice' },
    });
    const { isNew } = await upsertPiUser({ uid: 'prod-uid', username: 'alice' });
    expect(isNew).toBe(true);
    expect(writes[0]).toEqual({ update: { pi_username: 'dev_abcdef012345' }, id: 'abcd-ef01-2345-6789' });
    expect(writes[1]).toEqual({ insert: { pi_uid: 'prod-uid', pi_username: 'alice', network: 'testnet' } });
  });

  it('never lets a dev login take over a real account', async () => {
    const writes = setup({ byName: { id: 'u1', role: 'user', pi_uid: 'prod-uid', pi_username: 'alice' } });
    await expect(upsertPiUser({ uid: 'dev-alice', username: 'alice' })).rejects.toMatchObject({
      status: 409,
    });
    expect(writes.some((w) => w.update)).toBe(false);
  });

  it('refuses a deleted account found by uid', async () => {
    setup({ byUid: { id: 'u1', role: 'user', deleted_at: '2026-01-01' } });
    await expect(upsertPiUser({ uid: 'pi-1', username: 'alice' })).rejects.toMatchObject({ status: 403 });
  });

  it('looks up the username among live accounts only', async () => {
    setup();
    await upsertPiUser({ uid: 'pi-1', username: 'alice' });
    const lookup = fake.calls.find((c) => opArg(c.ops, 'eq', 'pi_username') !== undefined);
    expect(hasOp(lookup.ops, 'is')).toBe(true);
  });
});
