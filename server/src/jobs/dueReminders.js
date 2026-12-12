import { db } from '../db.js';
import { logger } from '../logger.js';

/** Every minute: turn due reminders into bell notifications (SQL fire_due_reminders()). */
export async function runDueReminders() {
  const { data, error } = await db().rpc('fire_due_reminders');
  if (error) logger.error({ err: error }, 'dueReminders failed');
  else if (data) logger.info({ fired: data }, 'reminders fired');
}

export function startDueRemindersJob(intervalMs = 60_000) {
  const timer = setInterval(runDueReminders, intervalMs);
  timer.unref();
  return timer;
}
