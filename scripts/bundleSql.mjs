// Bundles all migrations + seeds into one file you can paste into the Supabase SQL editor.
// Run: npm run db:bundle  →  supabase/dist/setup.sql
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export function loadSqlFiles() {
  const root = fileURLToPath(new URL('../supabase/', import.meta.url));
  const migrations = readdirSync(path.join(root, 'migrations')).filter((f) => f.endsWith('.sql')).sort();
  const seeds = readFileSync(path.join(root, 'seed_order.txt'), 'utf8').split(/\r?\n/).filter(Boolean);
  return [
    ...migrations.map((f) => ({ name: `migrations/${f}`, sql: readFileSync(path.join(root, 'migrations', f), 'utf8') })),
    ...seeds.map((f) => ({ name: `seed/${f}`, sql: readFileSync(path.join(root, 'seed', f), 'utf8') })),
  ];
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const files = loadSqlFiles();
  const out = files.map((f) => `-- ===== ${f.name} =====\n${f.sql}`).join('\n\n');
  const dir = fileURLToPath(new URL('../supabase/dist/', import.meta.url));
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'setup.sql'), out);
  console.log(`Wrote ${files.length} files to supabase/dist/setup.sql`);
}
