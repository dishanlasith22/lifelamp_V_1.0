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
      // Endpoint arrives in M4; the server-side reconciliation job also resolves stuck payments.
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
