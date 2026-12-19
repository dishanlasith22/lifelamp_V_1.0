import { describe, it, expect, beforeAll } from 'vitest';
import { createTestDb } from '../helpers/pgliteDb.js';

// 0028: My Stars trait QR history + read checks.
let db;
const q = async (sql, p) => (await db.query(sql, p)).rows;
const one = async (sql, p) => (await q(sql, p))[0];

async function makeUser() {
  return await one(
    `insert into users (pi_uid, pi_username, country, preferred_language)
       values (gen_random_uuid()::text, 'q_' || substr(md5(random()::text),1,10), 'LK', 'en') returning id, pi_username`,
  );
}
const saveChart = (u) =>
  q(
    `select save_horoscope_chart($1, '{"v":1}'::jsonb, 'exact', 5::smallint, 6::smallint, 14::smallint, 1, 'v1')`,
    [u],
  );
const chartAt = async (u) =>
  (await one(`select updated_at from horoscope_charts where user_id = $1`, [u])).updated_at;
async function share(owner, reader, { expires = `now() + interval '30 days'` } = {}) {
  return (
    await one(
      `insert into trait_qr_shares (owner_id, recipient_id, chart_saved_at, trait_count, rules_version, expires_at)
       values ($1, $2, $3, 36, 2, ${expires}) returning id`,
      [owner, reader, await chartAt(owner)],
    )
  ).id;
}
const read = async (s, r) => (await one(`select read_trait_qr($1, $2) as r`, [s, r])).r;

beforeAll(async () => {
  db = await createTestDb();
});

describe('read_trait_qr', () => {
  it('only the named reader can read; a read is counted and returns the owner username', async () => {
    const owner = await makeUser();
    const reader = await makeUser();
    const other = await makeUser();
    await saveChart(owner.id);
    const s = await share(owner.id, reader.id);
    expect((await read(s, other.id)).status).toBe('not_for_you');
    const r = await read(s, reader.id);
    expect(r.status).toBe('ok');
    expect(r.owner_username).toBe(owner.pi_username);
    await read(s, reader.id);
    const row = await one(`select read_count, last_read_at from trait_qr_shares where id = $1`, [s]);
    expect(row.read_count).toBe(2);
    expect(row.last_read_at).toBeTruthy();
    expect((await read('00000000-0000-4000-8000-000000000000', reader.id)).status).toBe('not_found');
  });

  it('revoked, expired, changed chart and suspended owner stop the QR', async () => {
    const owner = await makeUser();
    const reader = await makeUser();
    await saveChart(owner.id);
    const revoked = await share(owner.id, reader.id);
    await q(`update trait_qr_shares set revoked_at = now() where id = $1`, [revoked]);
    expect((await read(revoked, reader.id)).status).toBe('revoked');
    const expired = await share(owner.id, reader.id, { expires: `now() - interval '1 minute'` });
    expect((await read(expired, reader.id)).status).toBe('expired');

    const s = await share(owner.id, reader.id);
    await q(`update horoscope_charts set updated_at = now() + interval '1 second' where user_id = $1`, [
      owner.id,
    ]);
    expect((await read(s, reader.id)).status).toBe('outdated');

    const fresh = await share(owner.id, reader.id);
    await q(`update users set status = 'suspended' where id = $1`, [owner.id]);
    expect((await read(fresh, reader.id)).status).toBe('owner_gone');
  });

  it('the owner and reader cannot be the same user', async () => {
    const u = await makeUser();
    await saveChart(u.id);
    await expect(share(u.id, u.id)).rejects.toThrow();
  });
});

describe('triggers', () => {
  it('deleting the chart cancels its QRs', async () => {
    const owner = await makeUser();
    const reader = await makeUser();
    await saveChart(owner.id);
    const s = await share(owner.id, reader.id);
    await q(`delete from horoscope_charts where user_id = $1`, [owner.id]);
    expect((await one(`select revoked_at from trait_qr_shares where id = $1`, [s])).revoked_at).toBeTruthy();
  });

  it('deleting either account removes the QR history', async () => {
    const owner = await makeUser();
    const reader = await makeUser();
    await saveChart(owner.id);
    await share(owner.id, reader.id);
    await q(`update users set deleted_at = now() where id = $1`, [reader.id]);
    expect((await one(`select count(*)::int n from trait_qr_shares where owner_id = $1`, [owner.id])).n).toBe(
      0,
    );
  });

  it('settings are seeded', async () => {
    const rows = await q(`select key, value from app_settings where key like 'trait_qr_%' order by key`);
    expect(rows).toEqual([
      { key: 'trait_qr_days', value: 30 },
      { key: 'trait_qr_per_day', value: 10 },
    ]);
  });
});
