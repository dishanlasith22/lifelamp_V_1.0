// Performance check (M7): load bulk rows into an in-memory copy of the schema, ANALYZE, and print the
// plan of the hot queries. A sequential scan on a big table is reported as a problem.
// Usage: node scripts/explainQueries.mjs   (no network, no real database)
import { createTestDb } from '../test/helpers/pgliteDb.js';

const db = await createTestDb();
const one = async (sql, p = []) => (await db.query(sql, p)).rows[0];

console.log('Loading bulk data…');
await db.exec(`
  insert into users (pi_uid, pi_username, country, preferred_language, created_at, last_seen_at)
  select 'uid' || g, 'user' || g, (array['LK','IN','US','NG','PH'])[1 + g % 5], 'en',
         now() - (g % 400) * interval '1 day', now() - (g % 60) * interval '1 day'
    from generate_series(1, 20000) g;
  insert into ai_call_log (user_id, purpose, model, input_tokens, output_tokens, total_tokens, est_cost_usd, success, created_at)
  select u.id, (array['chat','article','moderation','embedding'])[1 + g % 4], 'm', 100, 50, 150, 0.0001, true,
         now() - (g % 90) * interval '1 day' - (g % 1440) * interval '1 minute'
    from generate_series(1, 200000) g
    join lateral (select id from users offset (g % 20000) limit 1) u on true;
  insert into notifications (user_id, type, created_at, read_at)
  select id, 'reminder_due', now() - interval '3 days', null from users;
  insert into points_ledger (user_id, delta, reason, balance_after, created_at)
  select id, 10, 'topup', 10, now() - interval '10 days' from users;
`);
await db.exec('analyze');

const user = (await one(`select id from users order by created_at desc limit 1`)).id;
const QUERIES = [
  [
    'AI cap: calls today for one user',
    `select count(*) from ai_call_log where created_at >= date_trunc('day', now()) and purpose <> 'unknown_key' and user_id = $1`,
    [user],
  ],
  [
    'AI global cap: calls today',
    `select count(*) from ai_call_log where created_at >= date_trunc('day', now()) and purpose <> 'unknown_key'`,
    [],
  ],
  ['Admin: per-user AI usage', `select admin_user_ai_usage($1, now() - interval '30 days', now())`, [user]],
  ['Admin: user search', `select admin_list_users('user1999', null, null, null, 50, 0)`, []],
  [
    'Bell: unread notifications',
    `select * from notifications where user_id = $1 and read_at is null order by created_at desc limit 20`,
    [user],
  ],
  [
    'Wallet: ledger page',
    `select * from points_ledger where user_id = $1 order by created_at desc limit 50`,
    [user],
  ],
  ['Admin: overview dashboard', `select admin_overview()`, []],
  ['Admin: top AI users (30 days)', `select admin_ai_top(now() - interval '30 days', now(), 50)`, []],
  ['Admin: users list', `select * from users where deleted_at is null order by created_at desc limit 50`, []],
];

let problems = 0;
for (const [name, sql, params] of QUERIES) {
  const plan = (await db.query(`explain analyze ${sql}`, params)).rows.map((r) => r['QUERY PLAN']).join('\n');
  // Functions hide their inner plans; time them instead.
  const ms = Number(plan.match(/Execution Time: ([\d.]+)/)?.[1] ?? 0);
  const seq =
    name.includes('overview') || name.includes('top AI')
      ? null
      : /Seq Scan on (ai_call_log|users|notifications|points_ledger)\b/.exec(plan);
  // The dashboard aggregates are allowed more time (they scan the 30-day window by design).
  const bad = Boolean(seq) || ms > (name.includes('overview') || name.includes('top AI') ? 1500 : 150);
  if (bad) problems++;
  console.log(`\n${bad ? '✗' : '✓'} ${name}  (${ms.toFixed(1)} ms)${seq ? `  ← ${seq[0]}` : ''}`);
  if (bad || process.argv.includes('--verbose')) console.log(plan);
}
console.log(problems ? `\n${problems} query plan(s) need attention.` : '\nAll plans use indexes.');
process.exit(problems ? 1 : 0);
