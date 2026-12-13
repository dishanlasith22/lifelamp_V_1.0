import { db } from '../db.js';
import { logger } from '../logger.js';

// Hourly: expire intents after 30 days; purge finished match rooms after match_chat_retention_days
// unless a report on the room is open (Section 6.9).
async function run(fn) {
  const { data, error } = await db().rpc(fn);
  if (error) throw error;
  if (data) logger.info({ job: fn, rows: data }, 'matching job');
}

export function startMatchingJobs() {
  const tick = () =>
    Promise.all([run('expire_intents'), run('purge_match_messages')]).catch((err) =>
      logger.error({ err, job: 'matching' }, 'job failed'),
    );
  setTimeout(tick, 20_000).unref();
  setInterval(tick, 60 * 60_000).unref();
}
