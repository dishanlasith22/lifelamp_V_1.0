import { getConfig } from '../config.js';
import { AppError } from '../utils/errors.js';

/**
 * Verify a Pi access token with GET /v2/me (Section 9.2).
 * Identity ALWAYS comes from Pi's response, never from the client.
 * @returns {Promise<{ uid: string, username: string }>}
 */
export async function verifyPiAccessToken(accessToken, fetchImpl = fetch) {
  const { PI_API_BASE } = getConfig();
  let res;
  try {
    res = await fetchImpl(`${PI_API_BASE}/v2/me`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new AppError(502, 'PI_UNAVAILABLE', 'Could not reach Pi Network. Please try again.');
  }
  if (res.status === 401 || res.status === 403) {
    throw new AppError(401, 'PI_TOKEN_INVALID', 'Pi sign-in could not be verified.');
  }
  if (!res.ok) throw new AppError(502, 'PI_UNAVAILABLE', 'Could not reach Pi Network. Please try again.');

  const me = await res.json().catch(() => null);
  if (!me || typeof me.uid !== 'string' || typeof me.username !== 'string' || !me.uid || !me.username) {
    throw new AppError(401, 'PI_TOKEN_INVALID', 'Pi sign-in could not be verified.');
  }
  return { uid: me.uid, username: me.username };
}
