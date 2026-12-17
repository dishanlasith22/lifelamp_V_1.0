import { signAppToken } from './tokenService.js';
import { getActiveAgeGroupIds } from './lookupService.js';
import { onboardingState, toPublicUser } from './userService.js';
import { getWalletSummary } from './walletService.js';
import { horoscopeAccess } from './horoscopeService.js';

/** Shared response for /auth/* and /me: token (optional), public user, onboarding state, wallet. */
export async function buildSession(user, { withToken = false } = {}) {
  const [activeIds, wallet, stars] = await Promise.all([
    getActiveAgeGroupIds(),
    getWalletSummary(user.id),
    horoscopeAccess(user),
  ]);
  return {
    ...(withToken ? { token: signAppToken(user) } : {}),
    user: toPublicUser(user),
    ...onboardingState(user, activeIds),
    wallet,
    // Optional pages switched on by admins. My Stars: staff can always open it (preview while it is off).
    features: { stars: stars.allowed, starsPreview: stars.allowed && !stars.enabled },
  };
}
