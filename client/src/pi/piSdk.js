// Thin wrapper around the Pi SDK (loaded in index.html). Section 9.
import { endpoints } from '../api/endpoints.js';

const SANDBOX = import.meta.env.VITE_PI_SANDBOX === 'true';
const AUTH_TIMEOUT_MS = 20_000;

let initialized = false;
const pendingIncomplete = [];

export class PiUnavailableError extends Error {
  constructor() {
    super('Pi Browser is required');
    this.code = 'PI_UNAVAILABLE';
  }
}

export const isPiSdkLoaded = () => typeof window !== 'undefined' && typeof window.Pi !== 'undefined';

/** True inside the Pi Browser app (production) — the sandbox also works in a normal browser via the Developer Portal. */
export const isPiBrowser = () => typeof navigator !== 'undefined' && /PiBrowser/i.test(navigator.userAgent);

export const canUsePi = () => isPiSdkLoaded() && (SANDBOX || isPiBrowser());

export function initPi() {
  if (initialized || !isPiSdkLoaded()) return;
  window.Pi.init({ version: '2.0', sandbox: SANDBOX });
  initialized = true;
}

// Mandatory handler (Section 9.3): an unresolved payment blocks new ones. It is called during
// authenticate(), before we have an app JWT, so queue it and flush right after sign-in.
function onIncompletePaymentFound(payment) {
  pendingIncomplete.push(payment);
}

export async function flushIncompletePayments() {
  while (pendingIncomplete.length) {
    const payment = pendingIncomplete.shift();
    try {
      await endpoints.incompletePayment(payment);
    } catch {
      // The server-side reconciliation job also resolves stuck payments.
    }
  }
}

/** @returns {Promise<{ accessToken: string, user: { uid: string, username: string } }>} */
export async function piAuthenticate() {
  if (!canUsePi()) throw new PiUnavailableError();
  initPi();
  const auth = window.Pi.authenticate(['username', 'payments'], onIncompletePaymentFound);
  // Outside the Pi Browser the SDK can hang forever; time out and show the "open in Pi Browser" panel.
  const timeout = new Promise((_, reject) =>
    setTimeout(() => reject(new PiUnavailableError()), AUTH_TIMEOUT_MS),
  );
  return Promise.race([auth, timeout]);
}

export class PiPaymentError extends Error {
  constructor(code, message) {
    super(message ?? code);
    this.code = code;
  }
}

/**
 * Wallet top-up via Pi U2A (Section 9.3). The server approves and completes; this only relays ids.
 * Resolves with the server's completion result ({ status, credited, points, balance }).
 * @param {{ piAmount: number, memo: string, packageId: string, appUserId: string }} p
 */
export function piTopUp({ piAmount, memo, packageId, appUserId }) {
  if (!canUsePi()) return Promise.reject(new PiUnavailableError());
  initPi();
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (fn, v) => {
      if (!done) {
        done = true;
        fn(v);
      }
    };
    window.Pi.createPayment(
      { amount: piAmount, memo, metadata: { packageId, appUserId } },
      {
        onReadyForServerApproval: (paymentId) => {
          endpoints.approvePayment(paymentId).catch((err) => finish(reject, err));
        },
        onReadyForServerCompletion: (paymentId, txid) => {
          endpoints
            .completePayment(paymentId, txid)
            .then((r) => finish(resolve, r))
            .catch((err) => finish(reject, err));
        },
        onCancel: (paymentId) => {
          endpoints.cancelPayment(paymentId).catch(() => {});
          finish(reject, new PiPaymentError('CANCELLED'));
        },
        onError: (error, payment) => {
          // A payment that reached the blockchain is settled by the server (incomplete handler).
          if (payment?.identifier) endpoints.incompletePayment(payment).catch(() => {});
          finish(reject, new PiPaymentError('PI_ERROR', error?.message));
        },
      },
    );
  });
}
