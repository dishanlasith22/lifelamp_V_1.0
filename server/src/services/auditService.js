import { db } from '../db.js';
import { logger } from '../logger.js';

/** Append-only admin audit trail (Section 13). Never throws into the request. */
export async function logAudit(actorId, action, targetType = null, targetId = null, metadata = null) {
  const { error } = await db()
    .from('audit_log')
    .insert({
      actor_id: actorId,
      action,
      target_type: targetType,
      target_id: targetId == null ? null : String(targetId),
      metadata,
    });
  if (error) logger.error({ err: error, action }, 'audit log write failed');
}
