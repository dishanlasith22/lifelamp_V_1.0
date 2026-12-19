import { signAppToken } from './tokenService.js';
import { getActiveAgeGroupIds } from './lookupService.js';
import { onboardingState, toPublicUser } from './userService.js';
import { getWalletSummary } from './walletService.js';
import { horoscopeAccess } from './horoscopeService.js';
import { isFeedUnlocked } from './feedService.js';

/** Shared response for /auth/* and /me: token (optional), public user, onboarding state, wallet. */
export async function buildSession(user, { withToken = false } = {}) {
  const [activeIds, wallet, stars, feedUnlocked] = await Promise.all([
    getActiveAgeGroupIds(),
    getWalletSummary(user.id),
    horoscopeAccess(user),
    isFeedUnlocked(user.id),
  ]);
  return {
    ...(withToken ? { token: signAppToken(user) } : {}),
    user: toPublicUser(user),
    ...onboardingState(user, activeIds),
    wallet,
    // Optional pages switched on by admins. My Stars: staff can always open it (preview while it is off).
    features: { stars: stars.allowed, starsPreview: stars.allowed && !stars.enabled },
    // Lifetime unlock (0030): unlimited articles and every category free.
    feedUnlocked,
  };
}
