// Thin wrapper around the Pi SDK (loaded in index.html). Section 9.
import { endpoints } from '../api/endpoints.js';

const SANDBOX = import.meta.env.VITE_PI_SANDBOX === 'true';
// Outside the Pi Browser the SDK can hang forever, so give up after 20 s there. Inside the Pi Browser the
// first sign-in shows a "share your username" consent screen: give the user time to read it.
const AUTH_TIMEOUT_MS = 20_000;
const AUTH_TIMEOUT_PI_BROWSER_MS = 120_000;
// The SDK sometimes rejects the first calls of a page while its channel to the Pi Browser (or the sandbox
// page) opens. 3 tries over ~2.5 s were not enough in the sandbox (the 2nd tap worked), so keep trying for
// ~10 s: 5 tries, waiting a little longer each time.
const RETRY_DELAYS_MS = [1_000, 2_000, 3_000, 4_000];

let initialized = false;
let ready = Promise.resolve();
// Pi.createPayment works only after Pi.authenticate (with the 'payments' scope) in the SAME page load. The app
// keeps its own JWT across reloads, so after a reload the SDK is not signed in: payments then failed without
// reaching the server. piTopUp signs the SDK in again first (no app sign-in, no new JWT).
let sdkAuthed = false;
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

/**
 * True when the page runs inside another page's frame, as in the Pi Developer Portal sandbox. A page that is
 * neither in the Pi Browser nor in a frame is a normal browser tab, where Pi sign-in cannot work.
 */
export const inFrame = () => {
  try {
    return window.self !== window.top;
  } catch {
    return true; // a cross-origin parent blocks the check: that is a frame
  }
};

export function initPi() {
  if (initialized || !isPiSdkLoaded()) return ready;
  initialized = true;
  // Newer SDK builds return a promise from init(); wait for it before the first authenticate()
  // (calling too early made the first sign-in fail and the second one work).
  try {
    ready = Promise.resolve(window.Pi.init({ version: '2.0', sandbox: SANDBOX })).catch(() => {});
  } catch {
    ready = Promise.resolve();
  }
  return ready;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
function authenticateOnce() {
  let timer;
  const auth = Promise.resolve(window.Pi.authenticate(['username', 'payments'], onIncompletePaymentFound));
  // Outside the Pi Browser the SDK can hang forever; time out and show the "open in Pi Browser" panel.
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new PiUnavailableError()),
      isPiBrowser() ? AUTH_TIMEOUT_PI_BROWSER_MS : AUTH_TIMEOUT_MS,
    );
  });
  return Promise.race([auth, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Pi.authenticate with automatic retries: the SDK sometimes rejects the first calls of a page (channel to the
 * Pi Browser not ready yet). A timeout is not retried (the user would wait twice).
 */
export async function piAuthenticate() {
  if (!canUsePi()) throw new PiUnavailableError();
  await initPi();
  let r;
  for (let i = 0; ; i += 1) {
    try {
      r = await authenticateOnce();
      break;
    } catch (err) {
      if (err instanceof PiUnavailableError) throw err;
      console.warn(`[pi] authenticate try ${i + 1} failed:`, err?.message ?? err);
      if (i >= RETRY_DELAYS_MS.length) throw err instanceof Error ? err : new Error(String(err));
      await sleep(RETRY_DELAYS_MS[i]);
    }
  }
  sdkAuthed = true;
  return r;
}

/** Signs the Pi SDK in for this page load when needed (payments scope), then settles any incomplete payment. */
async function ensurePaymentAuth() {
  if (sdkAuthed) return;
  await piAuthenticate();
  // An unresolved earlier payment blocks a new one: the server completes or cancels it first.
  await flushIncompletePayments();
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
export async function piTopUp({ piAmount, memo, packageId, appUserId }) {
  if (!canUsePi()) throw new PiUnavailableError();
  await initPi();
  await ensurePaymentAuth();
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
          console.warn('[pi] payment error', error?.message ?? error);
          finish(reject, new PiPaymentError('PI_ERROR', error?.message));
        },
      },
    );
  });
}
