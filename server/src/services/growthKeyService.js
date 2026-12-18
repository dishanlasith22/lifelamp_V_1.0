import { db } from '../db.js';
import { getConfig } from '../config.js';
import { unwrap } from '../utils/errors.js';
import { selectAll } from '../utils/selectAll.js';
import { logAiCall } from './aiUsageService.js';

export const MIN_CONFIDENCE = 0.7;

const TTL = 5 * 60_000;
let cache = { value: null, expires: 0 };
export const clearTaxonomyCache = () => {
  cache = { value: null, expires: 0 };
};

/** Active taxonomy: topics by key, alias → key, keys grouped by feed type (for the prompt). */
export async function getTaxonomy() {
  if (cache.value && cache.expires > Date.now()) return cache.value;
  // DECISION: '*' so this keeps working before migration 0014 adds chat_taggable.
  const rows = await selectAll(() =>
    db().from('taxonomy_topics').select('*').eq('active', true).order('topic_key'),
  );
  // Only chat-taggable topics are offered to Gemini (the imported title catalog has ~1,500 topics that
  // would make every chat prompt far bigger).
  const taggable = rows.filter((r) => r.chat_taggable !== false);
  const byKey = new Map(taggable.map((r) => [r.topic_key, r]));
  const aliasToKey = new Map();
  for (const r of taggable)
    for (const a of r.aliases ?? []) aliasToKey.set(String(a).toLowerCase(), r.topic_key);
  const byType = {};
  for (const r of taggable) (byType[r.feed_type] ??= []).push(r.topic_key);
  cache = { value: { byKey, aliasToKey, byType }, expires: Date.now() + TTL };
  return cache.value;
}

/**
 * Pure filter (Section 2, Objective 2): keep keys that exist in the active taxonomy (or map via
 * aliases), have confidence >= 0.7 and are not muted. Unknown keys are returned separately for logging.
 */
export function selectKeysToSave(detected, taxonomy, mutedKeys = new Set()) {
  const save = [];
  const unknown = [];
  for (const d of detected ?? []) {
    const raw = String(d.topic_key ?? '')
      .trim()
      .toLowerCase();
    const key = taxonomy.byKey.has(raw) ? raw : taxonomy.aliasToKey.get(raw);
    if (!key) {
      unknown.push(raw);
      continue;
    }
    if (!(d.confidence >= MIN_CONFIDENCE)) continue;
    if (mutedKeys.has(key)) continue;
    if (save.some((s) => s.topic_key === key)) continue;
    save.push({ topic_key: key, signal: d.signal });
  }
  return { save, unknown };
}

export async function getMutedKeys(userId) {
  const rows = unwrap(
    await db().from('user_growth_keys').select('topic_key').eq('user_id', userId).eq('muted', true),
  );
  return new Set(rows.map((r) => r.topic_key));
}

/** Save detected keys (never for crisis content — the caller guarantees that). Returns saved keys. */
export async function saveDetectedKeys(userId, detected) {
  const [taxonomy, muted] = await Promise.all([getTaxonomy(), getMutedKeys(userId)]);
  const { save, unknown } = selectKeysToSave(detected, taxonomy, muted);
  const saved = [];
  for (const k of save) {
    const { data, error } = await db().rpc('record_growth_key', {
      p_user_id: userId,
      p_topic_key: k.topic_key,
      p_signal: k.signal,
    });
    if (!error && data) saved.push(k);
  }
  // Unknown keys are logged for admins to consider adding to the taxonomy (Section 7). Never created.
  for (const key of unknown.slice(0, 2)) {
    await logAiCall({
      user_id: null,
      purpose: 'unknown_key',
      model: getConfig().GEMINI_MODEL_CHAT || 'n/a',
      success: true,
      error_code: key.slice(0, 60),
    });
  }
  return saved;
}

export async function listKeys(userId) {
  const [rows, taxonomy] = await Promise.all([
    db()
      .from('user_growth_keys')
      .select('topic_key, signal, strength, muted, source, first_detected_at, last_detected_at')
      .eq('user_id', userId)
      .is('deleted_at', null)
      .order('last_detected_at', { ascending: false })
      .then(unwrap),
    getTaxonomy(),
  ]);
  // Keys from My Stars may be catalog topics (not chat-taggable, so not in the cached taxonomy).
  const missing = rows.map((r) => r.topic_key).filter((k) => !taxonomy.byKey.has(k));
  const extra = new Map(
    missing.length
      ? unwrap(await db().from('taxonomy_topics').select('topic_key, labels').in('topic_key', missing)).map(
          (r) => [r.topic_key, r.labels],
        )
      : [],
  );
  return rows.map((r) => ({
    topicKey: r.topic_key,
    labels: taxonomy.byKey.get(r.topic_key)?.labels ?? extra.get(r.topic_key) ?? { en: r.topic_key },
    source: r.source ?? 'chat',
    signal: r.signal,
    strength: r.strength,
    muted: r.muted,
    firstDetectedAt: r.first_detected_at,
    lastDetectedAt: r.last_detected_at,
  }));
}

export async function setMuted(userId, topicKey, muted) {
  unwrap(
    await db().from('user_growth_keys').update({ muted }).eq('user_id', userId).eq('topic_key', topicKey),
  );
}

// DECISION: "delete" is a hard delete (privacy) — nothing about the key is kept.
export async function deleteKey(userId, topicKey) {
  unwrap(await db().from('user_growth_keys').delete().eq('user_id', userId).eq('topic_key', topicKey));
}
