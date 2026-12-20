import { getConfig } from '../config.js';
import { AppError } from '../utils/errors.js';

// A token straight out of Pi.authenticate is sometimes refused by /v2/me for a moment (and the Pi API has short
// hiccups). Asking again a little later made the first sign-in work instead of needing 2–3 taps.
const ATTEMPTS = 3;
const RETRY_DELAYS_MS = [700, 1_500];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function askPi(accessToken, fetchImpl) {
  const { PI_API_BASE } = getConfig();
  let res;
  try {
    res = await fetchImpl(`${PI_API_BASE}/v2/me`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return {
      retry: true,
      error: new AppError(502, 'PI_UNAVAILABLE', 'Could not reach Pi Network. Please try again.'),
    };
  }
  if (res.status === 401 || res.status === 403) {
    return { retry: true, error: new AppError(401, 'PI_TOKEN_INVALID', 'Pi sign-in could not be verified.') };
  }
  if (!res.ok) {
    return {
      retry: true,
      error: new AppError(502, 'PI_UNAVAILABLE', 'Could not reach Pi Network. Please try again.'),
    };
  }
  const me = await res.json().catch(() => null);
  if (!me || typeof me.uid !== 'string' || typeof me.username !== 'string' || !me.uid || !me.username) {
    return {
      retry: false,
      error: new AppError(401, 'PI_TOKEN_INVALID', 'Pi sign-in could not be verified.'),
    };
  }
  return { identity: { uid: me.uid, username: me.username } };
}

/**
 * Verify a Pi access token with GET /v2/me (Section 9.2).
 * Identity ALWAYS comes from Pi's response, never from the client.
 * @returns {Promise<{ uid: string, username: string }>}
 */
export async function verifyPiAccessToken(accessToken, fetchImpl = fetch, { delays = RETRY_DELAYS_MS } = {}) {
  let last;
  for (let i = 0; i < ATTEMPTS; i += 1) {
    last = await askPi(accessToken, fetchImpl);
    if (last.identity) return last.identity;
    if (!last.retry || i === ATTEMPTS - 1) break;
    await sleep(delays[i] ?? 0);
  }
  throw last.error;
}
