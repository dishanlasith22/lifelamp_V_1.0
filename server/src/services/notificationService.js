import { db } from '../db.js';
import { unwrap } from '../utils/errors.js';

export async function listNotifications(userId) {
  const rows = unwrap(
    await db()
      .from('notifications')
      .select('id, type, payload, read_at, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(30),
  );
  return {
    notifications: rows.map((r) => ({
      id: r.id,
      type: r.type,
      payload: r.payload,
      read: Boolean(r.read_at),
      createdAt: r.created_at,
    })),
    unread: rows.filter((r) => !r.read_at).length,
  };
}

/** Mark given ids (or all) as read. */
export async function markRead(userId, ids) {
  let q = db()
    .from('notifications')
    .update({ read_at: new Date().toISOString() })
    .eq('user_id', userId)
    .is('read_at', null);
  if (ids?.length) q = q.in('id', ids);
  unwrap(await q);
}
