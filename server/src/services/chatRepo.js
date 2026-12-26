import { db } from '../db.js';
import { unwrap } from '../utils/errors.js';
import { getAgeGroups, getFields, getLanguages, getLifeSituations } from './lookupService.js';

const HISTORY_TURNS = 12; // Section 2 Objective 2: last N turns + rolling summary

/** The user's current chat session (one continuous conversation), created on first use. */
export async function getOrCreateSession(userId, roleMode) {
  const existing = unwrap(
    await db()
      .from('chat_sessions')
      .select('id, role_mode, summary')
      .eq('user_id', userId)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  );
  if (existing) return existing;
  return unwrap(
    await db()
      .from('chat_sessions')
      .insert({ user_id: userId, role_mode: roleMode })
      .select('id, role_mode, summary')
      .single(),
  );
}

export async function getRecentMessages(sessionId, n = HISTORY_TURNS) {
  const rows = unwrap(
    await db()
      .from('chat_messages')
      .select('role, content, safety_level')
      .eq('session_id', sessionId)
      .order('created_at', { ascending: false })
      .limit(n),
  );
  // Crisis turns are not replayed into the model context.
  return rows.reverse().filter((m) => m.safety_level !== 'crisis');
}

export async function insertMessages(rows) {
  return unwrap(await db().from('chat_messages').insert(rows).select('id, role'));
}

export async function updateSession(sessionId, patch) {
  unwrap(await db().from('chat_sessions').update(patch).eq('id', sessionId));
}

/** Messages of the current session for the chat screen. */
export async function listMessages(userId, limit = 60) {
  const session = unwrap(
    await db()
      .from('chat_sessions')
      .select('id, role_mode')
      .eq('user_id', userId)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  );
  if (!session) return { roleMode: 'auto', messages: [] };
  const rows = unwrap(
    await db()
      .from('chat_messages')
      .select('id, role, ai_role, content, safety_level, created_at')
      .eq('session_id', session.id)
      .order('created_at', { ascending: false })
      .limit(limit),
  );
  return {
    roleMode: session.role_mode,
    messages: rows.reverse().map((m) => ({
      id: m.id,
      role: m.role,
      aiRole: m.ai_role,
      content: m.content,
      safetyLevel: m.safety_level,
      createdAt: m.created_at,
    })),
  };
}

/** "Clear chat": deletes all the user's companion chat (growth keys stay until the user deletes them). */
export async function clearHistory(userId) {
  unwrap(await db().from('chat_sessions').delete().eq('user_id', userId));
}

export async function getRolePrompts() {
  return unwrap(
    await db().from('ai_roles').select('key, prompt_addon').eq('active', true).order('sort_order'),
  );
}

/** Profile context for the prompt: labels only, never pi_username (Section 8.1). */
export async function getProfileContext(user) {
  const [bands, situations, fields, languages] = await Promise.all([
    getAgeGroups(),
    getLifeSituations(),
    getFields(),
    getLanguages(),
  ]);
  const en = (labels) => labels?.en ?? '';
  const picked = user.life_situations?.length ? user.life_situations : [user.life_situation];
  const fieldIds = [user.study_field_id, user.work_field_id].filter(Boolean);
  return {
    profile: {
      ageBand: en(bands.find((b) => b.id === user.age_group_id)?.labels) || 'unknown',
      lifeSituation:
        situations
          .filter((s) => picked.includes(s.key))
          .map((s) => en(s.labels))
          .join(' + ') || 'unknown',
      field: fieldIds
        .map((id) => en(fields.find((f) => f.id === id)?.labels))
        .filter(Boolean)
        .join(', '),
      gender: user.gender ?? 'prefer_not_to_say',
      country: user.country ?? 'unknown',
    },
    languageName: languages.find((l) => l.code === user.preferred_language)?.english_name ?? 'English',
  };
}

/**
 * Gentle "add this category?" card (Section 2A.4) for an interest/goal topic that none of the
 * user's categories covers. Returns at most one suggestion.
 */
export async function findCategorySuggestion(userId, topicKeys) {
  if (!topicKeys.length) return null;
  const [mine, candidates] = await Promise.all([
    db()
      .from('user_categories')
      .select('category_id')
      .eq('user_id', userId)
      .is('removed_at', null)
      .then(unwrap),
    db()
      .from('category_topics')
      .select('topic_key, life_categories!inner(id, key, labels, icon, is_free_always, active, deleted_at)')
      .in('topic_key', topicKeys)
      .eq('active', true)
      .then(unwrap),
  ]);
  const mineIds = new Set(mine.map((m) => m.category_id));
  const covered = candidates.some((c) => mineIds.has(c.life_categories.id));
  if (covered) return null;
  const pick = candidates.find(
    (c) => c.life_categories.active && !c.life_categories.deleted_at && !c.life_categories.is_free_always,
  );
  if (!pick) return null;
  const { id, key, labels, icon } = pick.life_categories;
  return { categoryId: id, key, labels, icon, topicKey: pick.topic_key };
}
