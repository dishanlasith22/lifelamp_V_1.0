import { db } from '../db.js';
import { logger } from '../logger.js';

// Hourly maintenance: expire intents after 30 days; purge finished match rooms after
// match_chat_retention_days unless a report is open (Section 6.9); purge old notifications;
// lift suspensions whose end date has passed; end user ads past their end date.
const JOBS = [
  'expire_intents',
  'purge_match_messages',
  'purge_old_notifications',
  'lift_expired_suspensions',
  'end_expired_ads', // user ads past their end date (0029)
];

async function run(fn) {
  const { data, error } = await db().rpc(fn);
  if (error) throw error;
  if (data) logger.info({ job: fn, rows: data }, 'maintenance job');
}

export function startMatchingJobs() {
  const tick = () =>
    Promise.all(
      JOBS.map((fn) =>
        run(fn).catch((err) => logger.error({ err: err.message ?? err, job: fn }, 'job failed')),
      ),
    );
  setTimeout(tick, 20_000).unref();
  setInterval(tick, 60 * 60_000).unref();
}
