import { z } from 'zod';
import { db } from '../db.js';
import { AppError, unwrap } from '../utils/errors.js';

const COLS = 'id, text, due_at, repeat, status, source, notified_at, created_at';
const repeat = z.enum(['daily', 'weekly', 'monthly', 'yearly']).nullish();

export const createSchema = z
  .object({
    text: z.string().trim().min(1).max(200),
    dueAt: z.string().datetime({ offset: true }),
    repeat,
    source: z.enum(['manual', 'chat']).default('manual'),
  })
  .strict();

export const patchSchema = z
  .object({
    text: z.string().trim().min(1).max(200).optional(),
    dueAt: z.string().datetime({ offset: true }).optional(),
    repeat: repeat,
    status: z.enum(['active', 'done', 'cancelled']).optional(),
    snoozeMinutes: z.coerce
      .number()
      .int()
      .min(5)
      .max(7 * 24 * 60)
      .optional(),
  })
  .strict();

const toDto = (r) => ({
  id: r.id,
  text: r.text,
  dueAt: r.due_at,
  repeat: r.repeat,
  status: r.status,
  source: r.source,
  notified: Boolean(r.notified_at),
});

/** Active + snoozed reminders (soonest first), plus recently completed ones. Owner only. */
export async function listReminders(userId) {
  const rows = unwrap(
    await db()
      .from('reminders')
      .select(COLS)
      .eq('user_id', userId)
      .in('status', ['active', 'snoozed', 'done'])
      .order('due_at')
      .limit(200),
  );
  return rows.map(toDto);
}

export async function createReminder(userId, input) {
  const p = createSchema.parse(input);
  const row = unwrap(
    await db()
      .from('reminders')
      .insert({
        user_id: userId,
        text: p.text,
        due_at: new Date(p.dueAt).toISOString(),
        repeat: p.repeat ?? null,
        source: p.source,
      })
      .select(COLS)
      .single(),
  );
  return toDto(row);
}

export async function updateReminder(userId, id, input) {
  const p = patchSchema.parse(input);
  const patch = {};
  if (p.text !== undefined) patch.text = p.text;
  if (p.repeat !== undefined) patch.repeat = p.repeat ?? null;
  if (p.dueAt !== undefined)
    Object.assign(patch, { due_at: new Date(p.dueAt).toISOString(), notified_at: null });
  if (p.status !== undefined) patch.status = p.status;
  if (p.snoozeMinutes) {
    Object.assign(patch, {
      due_at: new Date(Date.now() + p.snoozeMinutes * 60_000).toISOString(),
      status: 'snoozed',
      notified_at: null,
    });
  }
  const row = unwrap(
    await db().from('reminders').update(patch).eq('id', id).eq('user_id', userId).select(COLS).maybeSingle(),
  );
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Reminder not found');
  return toDto(row);
}

export async function deleteReminder(userId, id) {
  unwrap(await db().from('reminders').delete().eq('id', id).eq('user_id', userId));
}
