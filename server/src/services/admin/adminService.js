import { z } from 'zod';
import { db } from '../../db.js';
import { getConfig } from '../../config.js';
import { AppError, fromDbError, unwrap } from '../../utils/errors.js';
import { logAudit } from '../auditService.js';
import { getSettings } from '../settingsService.js';
import { invalidateAccountStatus } from '../accountStatusService.js';
import { recheckPayment } from '../paymentService.js';
import { signedUrls } from '../storageService.js';
import { RANK } from './resources.js';

const rpc = async (fn, args) => {
  const { data, error } = await db().rpc(fn, args);
  if (error) throw fromDbError(error);
  return data;
};

// ---------------------------------------------------------------------------
// Overview & AI usage (Section 13.1–13.2)
// ---------------------------------------------------------------------------
export async function overview() {
  const [data, settings] = await Promise.all([rpc('admin_overview', {}), getSettings()]);
  return {
    ...data,
    ai_kill_switch: settings.ai_kill_switch === true,
    pi_usd_estimate: settings.pi_usd_estimate ?? null,
  };
}

const windowSchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});
function window(q) {
  const p = windowSchema.parse({ from: q.from || undefined, to: q.to || undefined });
  const to = p.to ?? new Date(Date.now() + 60_000);
  const from = p.from ?? new Date(to.getTime() - 30 * 86400_000);
  if (from >= to) throw new AppError(400, 'INVALID_RANGE', '"from" must be before "to"');
  if (to - from > 366 * 86400_000) throw new AppError(400, 'INVALID_RANGE', 'At most one year');
  return { from: from.toISOString(), to: to.toISOString() };
}

export async function userAiUsage(userId, q) {
  const w = window(q);
  const [usage, settings] = await Promise.all([
    rpc('admin_user_ai_usage', { p_user_id: userId, p_from: w.from, p_to: w.to }),
    getSettings(),
  ]);
  return { ...usage, ...w, pi_usd_estimate: settings.pi_usd_estimate ?? null };
}

export async function aiTop(q) {
  const w = window(q);
  const limit = z.coerce
    .number()
    .int()
    .min(1)
    .max(200)
    .default(50)
    .parse(q.limit ?? undefined);
  return { ...(await rpc('admin_ai_top', { p_from: w.from, p_to: w.to, p_limit: limit })), ...w };
}

/** Models in use per purpose (from config: changed via env vars, never hard-coded) + pricing rows. */
export async function aiModels() {
  const c = getConfig();
  const pricing = unwrap(await db().from('ai_model_pricing').select('*').order('model'));
  const settings = await getSettings();
  return {
    models: {
      chat: c.GEMINI_MODEL_CHAT ?? null,
      article: c.articleModel || null,
      moderation: c.GEMINI_MODEL_MODERATION ?? null,
      embedding: c.GEMINI_EMBEDDING_MODEL ?? null,
    },
    daily_global_cap: c.GEMINI_DAILY_GLOBAL_CALL_CAP ?? null,
    ai_kill_switch: settings.ai_kill_switch === true,
    pricing,
  };
}

// ---------------------------------------------------------------------------
// Users (Section 13.3)
// ---------------------------------------------------------------------------
const listUsersSchema = z.object({
  q: z.string().trim().max(60).optional(),
  status: z.enum(['active', 'suspended', 'banned', 'age_review']).optional(),
  role: z.enum(['user', 'reviewer', 'moderator', 'admin', 'super_admin']).optional(),
  country: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

export async function listUsers(q) {
  const p = listUsersSchema.parse(Object.fromEntries(Object.entries(q).filter(([, v]) => v !== '')));
  const r = await rpc('admin_list_users', {
    p_q: p.q ?? null,
    p_status: p.status ?? null,
    p_role: p.role ?? null,
    p_country: p.country ?? null,
    p_limit: p.pageSize,
    p_offset: (p.page - 1) * p.pageSize,
  });
  return { ...r, page: p.page, pageSize: p.pageSize };
}

export async function userDetail(userId) {
  const [d, picked] = await Promise.all([
    rpc('admin_user_detail', { p_user_id: userId }),
    db().from('users').select('life_situations').eq('id', userId).maybeSingle(),
  ]);
  if (!d) throw new AppError(404, 'USER_NOT_FOUND', 'User not found');
  if (d.user && picked.data?.life_situations?.length) d.user.life_situations = picked.data.life_situations;
  return d;
}

async function targetFor(actor, userId) {
  if (actor.id === userId)
    throw new AppError(400, 'CANNOT_ACT_ON_SELF', 'You cannot change your own account here.');
  const t = unwrap(
    await db().from('users').select('id, role, status').eq('id', userId).is('deleted_at', null).maybeSingle(),
  );
  if (!t) throw new AppError(404, 'USER_NOT_FOUND', 'User not found');
  // Staff can only act on accounts below their own role.
  if (RANK[t.role] >= RANK[actor.role]) throw new AppError(403, 'FORBIDDEN', 'Not allowed for this account');
  return t;
}

const statusSchema = z.object({
  status: z.enum(['active', 'suspended', 'banned']),
  days: z.number().int().min(1).max(365).optional(),
  reason: z.string().trim().max(300).optional(),
});

/** Suspend / ban / restore; restoring also resolves an age review (Section 12.4). */
export async function setUserStatus(actor, userId, body) {
  const b = statusSchema.parse(body);
  const t = await targetFor(actor, userId);
  if (b.status === 'suspended' && !b.days)
    throw new AppError(400, 'VALIDATION_ERROR', 'Choose how many days.');
  const patch = {
    status: b.status,
    suspended_until:
      b.status === 'suspended' ? new Date(Date.now() + b.days * 86400_000).toISOString() : null,
  };
  unwrap(await db().from('users').update(patch).eq('id', userId));
  invalidateAccountStatus(userId);
  await logAudit(
    actor.id,
    `user.${b.status === 'active' ? 'restore' : b.status === 'banned' ? 'ban' : 'suspend'}`,
    'user',
    userId,
    {
      from: t.status,
      days: b.days ?? null,
      reason: b.reason ?? null,
    },
  );
  return { status: b.status, suspended_until: patch.suspended_until };
}

const aiSchema = z
  .object({
    ai_daily_cap: z.number().int().min(0).max(100000).nullable().optional(),
    ai_blocked: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

export async function setUserAi(actor, userId, body) {
  const b = aiSchema.parse(body);
  await targetFor(actor, userId);
  unwrap(await db().from('users').update(b).eq('id', userId));
  await logAudit(actor.id, 'user.ai_limits', 'user', userId, b);
  return b;
}

export async function clearMatchingSuspension(actor, userId) {
  await targetFor(actor, userId);
  unwrap(await db().from('users').update({ matching_suspended_until: null }).eq('id', userId));
  await logAudit(actor.id, 'user.matching_unsuspend', 'user', userId, null);
  return { ok: true };
}

export async function setUserRole(actor, userId, body) {
  // Article reviewers are granted on the Reviewers page, where categories are required.
  const { role } = z.object({ role: z.enum(['user', 'moderator', 'admin', 'super_admin']) }).parse(body);
  if (actor.id === userId) throw new AppError(400, 'CANNOT_ACT_ON_SELF', 'You cannot change your own role.');
  const t = unwrap(
    await db().from('users').select('id, role').eq('id', userId).is('deleted_at', null).maybeSingle(),
  );
  if (!t) throw new AppError(404, 'USER_NOT_FOUND', 'User not found');
  unwrap(await db().from('users').update({ role }).eq('id', userId));
  // A new role replaces any category-scoped review access.
  unwrap(await db().from('reviewer_categories').delete().eq('user_id', userId));
  await logAudit(actor.id, 'user.role', 'user', userId, { from: t.role, to: role });
  return { role };
}

export async function adjustPoints(actor, userId, body) {
  const b = z
    .object({
      delta: z.number().int().min(-1_000_000_000).max(1_000_000_000),
      note: z.string().trim().min(3).max(300),
    })
    .parse(body);
  const { data, error } = await db().rpc('admin_adjust_points', {
    p_actor: actor.id,
    p_user_id: userId,
    p_delta: b.delta,
    p_note: b.note,
  });
  if (error?.message?.includes('INSUFFICIENT_POINTS')) {
    throw new AppError(400, 'BALANCE_BELOW_ZERO', 'The balance cannot go below zero.');
  }
  if (error) throw fromDbError(error);
  return { balance: Number(data) };
}

// ---------------------------------------------------------------------------
// Payments (Section 13.5): list + re-check. No refund or payout buttons (U2A only).
// ---------------------------------------------------------------------------
export async function listPayments(q) {
  const p = z
    .object({
      status: z.enum(['created', 'approved', 'completed', 'cancelled', 'failed']).optional(),
      userId: z.string().uuid().optional(),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(1000).default(50),
    })
    .parse(Object.fromEntries(Object.entries(q).filter(([, v]) => v !== '')));
  let qb = db()
    .from('pi_u2a_transactions')
    .select(
      'pi_payment_id, user_id, package_id, amount, points_to_credit, status, txid, credited, created_at, updated_at, users(pi_username, network)',
      { count: 'exact' },
    );
  if (p.status) qb = qb.eq('status', p.status);
  if (p.userId) qb = qb.eq('user_id', p.userId);
  const from = (p.page - 1) * p.pageSize;
  const { data, error, count } = await qb
    .order('created_at', { ascending: false })
    .range(from, from + p.pageSize - 1);
  if (error) throw fromDbError(error);
  return {
    rows: data.map(({ users, ...r }) => ({
      ...r,
      pi_username: users?.pi_username ?? null,
      network: users?.network ?? null,
    })),
    total: count ?? data.length,
    page: p.page,
    pageSize: p.pageSize,
  };
}

export async function recheck(actor, paymentId) {
  const id = z.string().trim().min(1).max(100).parse(paymentId);
  const r = await recheckPayment(id);
  await logAudit(actor.id, 'payment.recheck', 'payment', id, r);
  return r;
}

// ---------------------------------------------------------------------------
// Reports (Section 13.14). Article reports stay in the article review queue.
// Match room messages are visible only while a report on that room is open (Section 12.5).
// ---------------------------------------------------------------------------
const REPORT_SELECT =
  'id, target_type, target_id, reason, details, status, created_at, resolved_at, subject_user_id, ' +
  'reporter:users!reports_reporter_id_fkey(pi_username), subject:users!reports_subject_user_id_fkey(pi_username, status, reputation_score)';

export async function listReports(q) {
  const p = z
    .object({
      status: z.enum(['open', 'resolved']).default('open'),
      type: z.enum(['user', 'intent', 'match_message']).optional(),
      page: z.coerce.number().int().min(1).default(1),
    })
    .parse(Object.fromEntries(Object.entries(q).filter(([, v]) => v !== '')));
  let qb = db()
    .from('reports')
    .select(REPORT_SELECT, { count: 'exact' })
    .neq('target_type', 'article')
    .in('status', p.status === 'open' ? ['open', 'reviewing'] : ['actioned', 'dismissed']);
  if (p.type) qb = qb.eq('target_type', p.type);
  const from = (p.page - 1) * 50;
  const { data, error, count } = await qb
    .order('created_at', { ascending: p.status === 'open' })
    .range(from, from + 49);
  if (error) throw fromDbError(error);
  return { rows: data, total: count ?? data.length, page: p.page };
}

export async function reportDetail(reportId) {
  const r = unwrap(await db().from('reports').select(REPORT_SELECT).eq('id', reportId).maybeSingle());
  if (!r || r.target_type === 'article') throw new AppError(404, 'REPORT_NOT_FOUND', 'Report not found');
  const open = ['open', 'reviewing'].includes(r.status);
  const others = unwrap(
    await db()
      .from('reports')
      .select('id, reason, details, status, created_at, reporter:users!reports_reporter_id_fkey(pi_username)')
      .eq('target_type', r.target_type)
      .eq('target_id', r.target_id)
      .neq('id', r.id),
  );
  const context = {};
  if (r.target_type === 'intent') {
    const i = unwrap(
      await db()
        .from('physical_intents')
        .select(
          'id, kind, type, item_category, title, description, photo_path, country, region, moderation_status, status, created_at',
        )
        .eq('id', r.target_id)
        .maybeSingle(),
    );
    if (i) {
      const urls = await signedUrls([i.photo_path]);
      const { photo_path, ...rest } = i;
      context.intent = { ...rest, photo_url: photo_path ? (urls.get(photo_path) ?? null) : null };
    }
  } else if (r.target_type === 'match_message') {
    const m = unwrap(
      await db()
        .from('match_messages')
        .select('id, room_id, sender_id, content, flagged, created_at')
        .eq('id', r.target_id)
        .maybeSingle(),
    );
    if (m) {
      const room = unwrap(
        await db()
          .from('match_rooms')
          .select(
            'id, status, frozen_from, created_at, user_a, user_b, a:users!match_rooms_user_a_fkey(pi_username), b:users!match_rooms_user_b_fkey(pi_username)',
          )
          .eq('id', m.room_id)
          .maybeSingle(),
      );
      const names = { [room?.user_a]: room?.a?.pi_username, [room?.user_b]: room?.b?.pi_username };
      context.message = {
        id: m.id,
        content: m.content,
        flagged: m.flagged,
        created_at: m.created_at,
        sender: names[m.sender_id] ?? null,
      };
      context.room = room
        ? { id: room.id, status: room.status, frozen_from: room.frozen_from, created_at: room.created_at }
        : null;
      if (open && room) {
        const msgs = unwrap(
          await db()
            .from('match_messages')
            .select('id, sender_id, content, flagged, created_at')
            .eq('room_id', room.id)
            .order('id')
            .limit(500),
        );
        context.room.messages = msgs.map((x) => ({
          id: x.id,
          sender: names[x.sender_id] ?? null,
          content: x.content,
          flagged: x.flagged,
          created_at: x.created_at,
          reported: String(x.id) === r.target_id,
        }));
      }
    }
  }
  return { report: r, others, context };
}

export async function resolveReport(actor, reportId, body) {
  const b = z
    .object({
      decision: z.enum(['dismiss', 'action']),
      remove: z.boolean().default(false),
      suspendDays: z.number().int().min(0).max(365).default(0),
    })
    .parse(body);
  return rpc('resolve_report', {
    p_actor: actor.id,
    p_report_id: reportId,
    p_decision: b.decision,
    p_remove: b.decision === 'action' && b.remove,
    p_suspend_days: b.decision === 'action' ? b.suspendDays : 0,
  });
}

// ---------------------------------------------------------------------------
// Audit log viewer (Section 13.17): read-only.
// ---------------------------------------------------------------------------
export async function listAudit(q) {
  const p = z
    .object({
      action: z
        .string()
        .regex(/^[a-z_.]{1,60}$/)
        .optional(),
      targetType: z
        .string()
        .regex(/^[a-z_]{1,40}$/)
        .optional(),
      targetId: z.string().max(200).optional(),
      actorId: z.string().uuid().optional(),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(1000).default(50),
    })
    .parse(Object.fromEntries(Object.entries(q).filter(([, v]) => v !== '')));
  let qb = db()
    .from('audit_log')
    .select('id, actor_id, action, target_type, target_id, metadata, created_at', { count: 'exact' });
  if (p.action) qb = qb.like('action', `${p.action}%`);
  if (p.targetType) qb = qb.eq('target_type', p.targetType);
  if (p.targetId) qb = qb.eq('target_id', p.targetId);
  if (p.actorId) qb = qb.eq('actor_id', p.actorId);
  const from = (p.page - 1) * p.pageSize;
  const { data, error, count } = await qb
    .order('id', { ascending: false })
    .range(from, from + p.pageSize - 1);
  if (error) throw fromDbError(error);
  const ids = [...new Set(data.map((r) => r.actor_id).filter(Boolean))];
  const actors = ids.length ? unwrap(await db().from('users').select('id, pi_username').in('id', ids)) : [];
  const names = new Map(actors.map((a) => [a.id, a.pi_username]));
  return {
    rows: data.map((r) => ({ ...r, actor: r.actor_id ? (names.get(r.actor_id) ?? null) : 'system' })),
    total: count ?? data.length,
    page: p.page,
    pageSize: p.pageSize,
  };
}

// ---------------------------------------------------------------------------
// Content coverage & age band article copy (Section 13.7, 2A.1)
// ---------------------------------------------------------------------------
export async function coverage(language) {
  const lang = z
    .string()
    .regex(/^[a-z]{2,3}$/)
    .parse(language || 'en');
  return rpc('admin_coverage', { p_language: lang });
}

export async function copyBandArticles(actor, body) {
  const b = z.object({ fromId: z.string().uuid(), toId: z.string().uuid() }).parse(body);
  const copied = await rpc('copy_band_articles', { p_actor: actor.id, p_from: b.fromId, p_to: b.toId });
  return { copied };
}
