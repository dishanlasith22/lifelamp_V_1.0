// Account status checks on every authenticated request, so a ban or account deletion takes effect
// immediately (not when the 60-minute JWT expires). Cached briefly to keep it cheap.
const TTL_MS = 30_000;
const cache = new Map();

async function dbLookup(userId) {
  const { db } = await import('../db.js');
  const { data, error } = await db()
    .from('users')
    .select('status, deleted_at')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw error;
  return data ? { status: data.status, deleted: Boolean(data.deleted_at) } : null;
}

async function dbTouch(userId) {
  const { db } = await import('../db.js');
  const hourAgo = new Date(Date.now() - 3600_000).toISOString();
  await db()
    .from('users')
    .update({ last_seen_at: new Date().toISOString() })
    .eq('id', userId)
    .or(`last_seen_at.is.null,last_seen_at.lt.${hourAgo}`);
}

let deps = { lookup: dbLookup, touch: dbTouch };

/** Tests replace the DB lookups (see test/setup.js). */
export function setAccountStatusDeps(next) {
  deps = { ...deps, ...next };
  cache.clear();
}

export async function getAccountStatus(userId) {
  const hit = cache.get(userId);
  if (hit && hit.expires > Date.now()) return hit.value;
  const value = await deps.lookup(userId);
  cache.set(userId, { value, expires: Date.now() + TTL_MS });
  if (cache.size > 10_000) cache.delete(cache.keys().next().value);
  return value;
}

export function invalidateAccountStatus(userId) {
  cache.delete(userId);
}

/** "Active users" for the admin dashboard: at most one write per user per hour. Never throws. */
export function touchLastSeen(userId) {
  Promise.resolve()
    .then(() => deps.touch(userId))
    .catch(() => {});
}
