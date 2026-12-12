import { describe, it, expect } from 'vitest';
import { createTestDb } from '../helpers/pgliteDb.js';
import { loadSqlFiles } from '../../../scripts/bundleSql.mjs';

describe('setup.sql', () => {
  it('can be run a second time on an existing database (idempotent)', async () => {
    const db = await createTestDb();
    for (const f of loadSqlFiles()) await db.exec(f.sql);
    const { rows } = await db.query('select count(*)::int as n from age_groups');
    expect(rows[0].n).toBe(8);
  }, 120_000);
});
