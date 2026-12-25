import { getConfig } from '../config.js';
import { logger } from '../logger.js';
import { AppError } from '../utils/errors.js';

/**
 * Pi Platform API — server-side payment calls (Section 9.3). The API key never leaves the server and
 * is never logged. U2A only: there is deliberately NO app-to-user payment function here (guardrail 1).
 * Docs: https://github.com/pi-apps/pi-platform-docs (base api.minepi.com/v2, "Authorization: Key <key>").
 */
let fetchImpl = (...a) => fetch(...a);
export const setPiFetch = (f) => {
  fetchImpl = f;
};

/** @param {'mainnet'|'testnet'} network the account's network: it picks the Pi app's API key */
async function piCall(network, method, path, body) {
  const { PI_API_BASE, piKeys } = getConfig();
  const key = piKeys[network];
  if (!key) throw new AppError(503, 'PAYMENTS_NOT_CONFIGURED', 'Payments are not set up yet.');
  let res;
  try {
    res = await fetchImpl(`${PI_API_BASE}/v2${path}`, {
      method,
      headers: { Authorization: `Key ${key}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new AppError(502, 'PI_UNAVAILABLE', 'Could not reach Pi Network. Please try again.');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    // Error bodies are logged without headers (no key). They help with sandbox debugging.
    logger.warn(
      {
        method,
        path: path.replace(/[^/]{20,}/g, '…'),
        status: res.status,
        piError: data?.error ?? data?.error_message,
      },
      'Pi API error',
    );
    const err = new AppError(
      res.status === 404 ? 404 : 502,
      res.status === 404 ? 'PAYMENT_NOT_FOUND' : 'PI_API_ERROR',
      'Pi payment service error.',
    );
    err.piStatus = res.status;
    err.piBody = data;
    throw err;
  }
  return data;
}

const id = (paymentId) => encodeURIComponent(paymentId);

/** @returns {Promise<PaymentDTO>} */
export const getPayment = (network, paymentId) => piCall(network, 'GET', `/payments/${id(paymentId)}`);
export const approvePayment = (network, paymentId) =>
  piCall(network, 'POST', `/payments/${id(paymentId)}/approve`);
export const completePayment = (network, paymentId, txid) =>
  piCall(network, 'POST', `/payments/${id(paymentId)}/complete`, { txid });
export const cancelPayment = (network, paymentId) =>
  piCall(network, 'POST', `/payments/${id(paymentId)}/cancel`);

/**
 * @typedef {{ identifier: string, user_uid: string, amount: number, memo: string, metadata: any,
 *   direction: 'user_to_app'|'app_to_user', network: 'Pi Network'|'Pi Testnet',
 *   status: { developer_approved: boolean, transaction_verified: boolean, developer_completed: boolean,
 *             cancelled: boolean, user_cancelled: boolean },
 *   transaction: null | { txid: string, verified: boolean, _link: string } }} PaymentDTO
 */
