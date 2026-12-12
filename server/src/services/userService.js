import { db } from '../db.js';
import { getConfig } from '../config.js';
import { AppError, unwrap } from '../utils/errors.js';

const USER_COLUMNS =
  'id, pi_uid, pi_username, age_group_id, life_situation, study_field_id, work_field_id, gender, country, region, ' +
  'preferred_language, timezone, role, auto_tagging_enabled, terms_accepted_at, adult_confirmed_at, ' +
  'reputation_score, status, suspended_until, created_at';

export async function getUserById(id) {
  return unwrap(
    await db().from('users').select(USER_COLUMNS).eq('id', id).is('deleted_at', null).maybeSingle(),
  );
}

/**
 * Upsert a user by pi_uid using the identity verified by Pi (Section 9.2).
 * Bootstraps super admins from ADMIN_PI_UIDS.
 */
export async function upsertPiUser({ uid, username }) {
  const { ADMIN_PI_UIDS } = getConfig();
  const existing = unwrap(
    await db().from('users').select('id, role, deleted_at').eq('pi_uid', uid).maybeSingle(),
  );
  if (existing?.deleted_at) throw new AppError(403, 'ACCOUNT_DELETED', 'This account was deleted.');

  const patch = { pi_uid: uid, pi_username: username };
  if (ADMIN_PI_UIDS.includes(uid)) patch.role = 'super_admin';

  let row;
  if (existing) {
    row = unwrap(await db().from('users').update(patch).eq('id', existing.id).select(USER_COLUMNS).single());
  } else {
    row = unwrap(await db().from('users').insert(patch).select(USER_COLUMNS).single());
  }
  return { user: row, isNew: !existing };
}

/**
 * Which onboarding steps are still needed. A user on a deactivated age band must re-pick it.
 * @param {object} user
 * @param {Set<string>} activeAgeGroupIds
 */
export function onboardingState(user, activeAgeGroupIds) {
  const bandInactive = Boolean(user.age_group_id) && !activeAgeGroupIds.has(user.age_group_id);
  const profileComplete =
    Boolean(user.adult_confirmed_at) &&
    Boolean(user.terms_accepted_at) &&
    Boolean(user.age_group_id) &&
    !bandInactive &&
    Boolean(user.life_situation) &&
    Boolean(user.gender) &&
    Boolean(user.country);
  return { onboardingRequired: !profileComplete, ageBandRepick: bandInactive };
}

/** Public shape of the user for the client (no pi_uid). */
export function toPublicUser(user) {
  return {
    id: user.id,
    piUsername: user.pi_username,
    role: user.role,
    status: user.status,
    ageGroupId: user.age_group_id,
    lifeSituation: user.life_situation,
    studyFieldId: user.study_field_id,
    workFieldId: user.work_field_id,
    gender: user.gender,
    country: user.country,
    region: user.region,
    preferredLanguage: user.preferred_language,
    timezone: user.timezone,
    autoTaggingEnabled: user.auto_tagging_enabled,
    adultConfirmed: Boolean(user.adult_confirmed_at),
    termsAccepted: Boolean(user.terms_accepted_at),
    reputationScore: user.reputation_score,
  };
}

export async function updateUser(id, patch) {
  return unwrap(await db().from('users').update(patch).eq('id', id).select(USER_COLUMNS).single());
}

/**
 * 18+ gate declined: remove the just-created account so nothing is stored (Section 12.4).
 * Only allowed while the adult confirmation was never given.
 */
export async function deleteUnconfirmedUser(id) {
  const user = await getUserById(id);
  if (!user) return;
  if (user.adult_confirmed_at) throw new AppError(409, 'ALREADY_CONFIRMED', 'Use account deletion instead.');
  unwrap(await db().from('users').delete().eq('id', id).is('adult_confirmed_at', null));
}
