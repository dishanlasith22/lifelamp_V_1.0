// Real-life traits and work likes the companion chat noticed (prompt companionChat.v1.2), used by My Stars job
// matching. Saved only from safe turns (safety "none") with auto-tagging on, confidence >= 0.7, known keys only.
// The user sees, mutes and deletes them in "What LifeLamp knows about me".
import { db } from '../db.js';
import { unwrap } from '../utils/errors.js';
import { LIFE_TRAIT_KEYS } from './astro/jobMatch.js';
import { WORK_STYLES } from './astro/jobMatchConfig.js';

const MIN_CONFIDENCE = 0.7;
const KNOWN = new Set(LIFE_TRAIT_KEYS);

/** Which chat items may be saved (pure, for tests). */
export function selectLifeTraits(items) {
  const seen = new Set();
  return (items ?? [])
    .filter(
      (t) =>
        KNOWN.has(t.trait) &&
        Number.isInteger(t.value) &&
        t.value !== 0 &&
        Math.abs(t.value) <= 2 &&
        t.confidence >= MIN_CONFIDENCE,
    )
    .filter((t) => (seen.has(t.trait) ? false : seen.add(t.trait)))
    .slice(0, 2);
}

/** Save; returns the saved items ({trait, value, kind}). Muted traits are skipped by the DB function. */
export async function saveLifeTraits(userId, items) {
  const saved = [];
  for (const t of selectLifeTraits(items)) {
    const { data, error } = await db().rpc('record_life_trait', {
      p_user: userId,
      p_trait: t.trait,
      p_value: t.value,
    });
    if (!error && data) saved.push({ trait: t.trait, value: t.value, kind: kindOf(t.trait) });
  }
  return saved;
}

const kindOf = (trait) => (WORK_STYLES.includes(trait) ? 'style' : 'trait');

export async function listLifeTraits(userId) {
  const rows =
    unwrap(
      await db()
        .from('user_life_traits')
        .select('trait, value, strength, muted, first_detected_at, last_detected_at')
        .eq('user_id', userId)
        .order('last_detected_at', { ascending: false }),
    ) ?? [];
  return rows.map((r) => ({
    trait: r.trait,
    kind: kindOf(r.trait),
    value: r.value,
    strength: r.strength,
    muted: r.muted,
    firstDetectedAt: r.first_detected_at,
    lastDetectedAt: r.last_detected_at,
  }));
}

export async function setLifeTraitMuted(userId, trait, muted) {
  unwrap(await db().from('user_life_traits').update({ muted }).eq('user_id', userId).eq('trait', trait));
}

// Hard delete (privacy), like growth keys.
export async function deleteLifeTrait(userId, trait) {
  unwrap(await db().from('user_life_traits').delete().eq('user_id', userId).eq('trait', trait));
}
