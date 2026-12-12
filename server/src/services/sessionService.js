import { signAppToken } from './tokenService.js';
import { getActiveAgeGroupIds } from './lookupService.js';
import { onboardingState, toPublicUser } from './userService.js';
import { getWalletSummary } from './walletService.js';

/** Shared response for /auth/* and /me: token (optional), public user, onboarding state, wallet. */
export async function buildSession(user, { withToken = false } = {}) {
  const [activeIds, wallet] = await Promise.all([getActiveAgeGroupIds(), getWalletSummary(user.id)]);
  return {
    ...(withToken ? { token: signAppToken(user) } : {}),
    user: toPublicUser(user),
    ...onboardingState(user, activeIds),
    wallet,
  };
}
