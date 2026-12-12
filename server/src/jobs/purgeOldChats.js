import { db } from '../db.js';
import { logger } from '../logger.js';
import { getSetting } from '../services/settingsService.js';

/** Hourly: delete companion chat messages older than companion_chat_retention_days (default 30). */
export async function runPurgeOldChats() {
  const days = Number(await getSetting('companion_chat_retention_days', 30)) || 30;
  const cutoff = new Date(Date.now() - days * 86400_000).toISOString();
  const { error, count } = await db()
    .from('chat_messages')
    .delete({ count: 'exact' })
    .lt('created_at', cutoff);
  if (error) logger.error({ err: error }, 'purgeOldChats failed');
  else if (count) logger.info({ deleted: count }, 'old chat messages purged');
}

export function startPurgeOldChatsJob(intervalMs = 60 * 60_000) {
  runPurgeOldChats().catch(() => {});
  const timer = setInterval(() => runPurgeOldChats().catch(() => {}), intervalMs);
  timer.unref();
  return timer;
}
