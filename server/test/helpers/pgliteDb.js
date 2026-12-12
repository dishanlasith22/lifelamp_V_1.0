// In-memory Postgres (PGlite) with all migrations + seeds applied, for SQL-level tests.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { citext } from '@electric-sql/pglite/contrib/citext';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
import { vector } from '@electric-sql/pglite-pgvector';
import { loadSqlFiles } from '../../../scripts/bundleSql.mjs';

export async function createTestDb() {
  const db = await PGlite.create({ extensions: { pgcrypto, pg_trgm, citext, btree_gist, vector } });
  for (const f of loadSqlFiles()) {
    try {
      await db.exec(f.sql);
    } catch (err) {
      throw new Error(`Failed applying ${f.name}: ${err.message}`);
    }
  }
  return db;
}
