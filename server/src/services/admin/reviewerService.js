// Article reviewers (content studio): an admin gives a Pi user review access to chosen categories.
// Reviewers only see and decide on articles of those categories (enforced in adminArticleService).
import { z } from 'zod';
import { db } from '../../db.js';
import { AppError, unwrap } from '../../utils/errors.js';
import { logAudit } from '../auditService.js';

export async function listReviewers() {
  const users = unwrap(
    await db()
      .from('users')
      .select('id, pi_username, status, last_seen_at')
      .eq('role', 'reviewer')
      .is('deleted_at', null)
      .order('pi_username'),
  );
  const links = users.length
    ? unwrap(
        await db()
          .from('reviewer_categories')
          .select('user_id, category_id, life_categories(key, labels)')
          .in(
            'user_id',
            users.map((u) => u.id),
          ),
      )
    : [];
  return {
    reviewers: users.map((u) => ({
      ...u,
      categories: links
        .filter((l) => l.user_id === u.id)
        .map((l) => ({
          id: l.category_id,
          key: l.life_categories?.key,
          label: l.life_categories?.labels?.en,
        })),
    })),
  };
}

const grantSchema = z.object({
  username: z
    .string()
    .trim()
    .transform((s) => s.replace(/^@/, ''))
    .pipe(z.string().min(1).max(60)),
  // Categories are required: a reviewer without categories would see nothing.
  categoryIds: z.array(z.string().uuid()).min(1, 'Pick at least one category').max(100),
});

/** Grant or update review access. The Pi user must have signed in to LifeLamp at least once. */
export async function grantReviewer(actor, body) {
  const b = grantSchema.parse(body);
  const u = unwrap(
    await db()
      .from('users')
      .select('id, role, status')
      .eq('network', actor.network ?? 'mainnet')
      .eq('pi_username', b.username)
      .is('deleted_at', null)
      .maybeSingle(),
  );
  if (!u)
    throw new AppError(
      404,
      'USER_NOT_FOUND',
      'No LifeLamp account with this Pi username. They must sign in once first.',
    );
  if (u.id === actor.id) throw new AppError(400, 'CANNOT_ACT_ON_SELF', 'You cannot change your own access.');
  if (!['user', 'reviewer'].includes(u.role)) {
    throw new AppError(409, 'ALREADY_STAFF', 'This account already has staff access (moderator or admin).');
  }
  if (u.status === 'banned') throw new AppError(400, 'USER_BANNED', 'This account is banned.');
  const cats = unwrap(await db().from('life_categories').select('id').in('id', b.categoryIds));
  if (cats.length !== new Set(b.categoryIds).size)
    throw new AppError(400, 'BAD_CATEGORY', 'Unknown category');

  unwrap(await db().from('reviewer_categories').delete().eq('user_id', u.id));
  unwrap(
    await db()
      .from('reviewer_categories')
      .insert(cats.map((c) => ({ user_id: u.id, category_id: c.id, granted_by: actor.id }))),
  );
  if (u.role !== 'reviewer') unwrap(await db().from('users').update({ role: 'reviewer' }).eq('id', u.id));
  await logAudit(actor.id, 'reviewer.grant', 'user', u.id, { categories: b.categoryIds });
  return listReviewers();
}

export async function revokeReviewer(actor, userId) {
  const id = z.string().uuid().parse(userId);
  const u = unwrap(await db().from('users').select('id, role').eq('id', id).maybeSingle());
  if (!u || u.role !== 'reviewer') throw new AppError(404, 'NOT_FOUND', 'Reviewer not found');
  unwrap(await db().from('reviewer_categories').delete().eq('user_id', id));
  unwrap(await db().from('users').update({ role: 'user' }).eq('id', id));
  await logAudit(actor.id, 'reviewer.revoke', 'user', id, null);
  return listReviewers();
}
