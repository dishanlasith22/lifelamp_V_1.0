import { db } from '../db.js';
import { getConfig } from '../config.js';
import { logger } from '../logger.js';
import { AppError, unwrap } from '../utils/errors.js';

const USER_COLUMNS =
  'id, network, pi_uid, pi_username, age_group_id, life_situation, life_situations, study_field_id, work_field_id, gender, country, region, ' +
  'preferred_language, timezone, role, auto_tagging_enabled, terms_accepted_at, adult_confirmed_at, ' +
  'reputation_score, status, suspended_until, created_at';

export async function getUserById(id) {
  return unwrap(
    await db().from('users').select(USER_COLUMNS).eq('id', id).is('deleted_at', null).maybeSingle(),
  );
}

const isDevUid = (uid) => uid.startsWith('dev-');

/**
 * Pi gives each Developer Portal app its own uid for the same Pi account, so moving from the sandbox app to
 * the production app (or Testnet → Mainnet) gives a known Pi username a new uid. Without this, the insert hit
 * the unique pi_username and sign-in failed with "A row with this key already exists".
 * DECISION: a live account with the same Pi username is re-linked to the new uid. The username comes from
 * Pi's own /v2/me answer (never from the client) and Pi usernames are unique and fixed, so it is the same
 * person. A dev-login account (uid `dev-…`, development only) holding the name is never handed to a real Pi
 * user: its username is moved aside instead, and a dev login never takes over a real account.
 * @returns {Promise<{id: string, role: string} | null>} the account to update, or null to insert a new one
 */
async function sameUsernameAccount(uid, username, network) {
  const other = unwrap(
    await db()
      .from('users')
      .select('id, role, pi_uid, deleted_at')
      .eq('network', network)
      .eq('pi_username', username)
      .is('deleted_at', null)
      .maybeSingle(),
  );
  if (!other) return null;
  if (isDevUid(uid)) return null; // dev login: the insert fails as before, the real account is untouched
  if (isDevUid(other.pi_uid)) {
    const aside = `dev_${other.id.replace(/-/g, '').slice(0, 12)}`;
    unwrap(await db().from('users').update({ pi_username: aside }).eq('id', other.id));
    return null;
  }
  logger.info({ userId: other.id }, 'Pi account signed in from another Pi app: uid re-linked');
  return { id: other.id, role: other.role };
}

/**
 * Upsert a user by pi_uid using the identity verified by Pi (Section 9.2).
 * Bootstraps super admins from ADMIN_PI_UIDS.
 * `network` (0038) comes from the site the user is on. It only picks which of their own two accounts opens;
 * payments are checked with that network's API key, so a wrong value can never turn test Pi into real points.
 */
export async function upsertPiUser({ uid, username, network = getConfig().piNetwork }) {
  const { ADMIN_PI_UIDS } = getConfig();
  let existing = unwrap(
    await db()
      .from('users')
      .select('id, role, deleted_at')
      .eq('network', network)
      .eq('pi_uid', uid)
      .maybeSingle(),
  );
  if (existing?.deleted_at) throw new AppError(403, 'ACCOUNT_DELETED', 'This account was deleted.');
  if (!existing) existing = await sameUsernameAccount(uid, username, network);

  const patch = { pi_uid: uid, pi_username: username };
  if (ADMIN_PI_UIDS.includes(uid)) patch.role = 'super_admin';

  let row;
  if (existing) {
    row = unwrap(await db().from('users').update(patch).eq('id', existing.id).select(USER_COLUMNS).single());
  } else {
    row = unwrap(
      await db()
        .from('users')
        .insert({ ...patch, network })
        .select(USER_COLUMNS)
        .single(),
    );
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
    network: user.network,
    role: user.role,
    status: user.status,
    ageGroupId: user.age_group_id,
    lifeSituation: user.life_situation,
    lifeSituations: user.life_situations ?? (user.life_situation ? [user.life_situation] : []),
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
