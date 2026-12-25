import { db } from '../db.js';
import { logger } from '../logger.js';
import { AppError } from '../utils/errors.js';
import { getSetting } from './settingsService.js';

// The US dollar price of 1 Pi, from OKX's public ticker (no key, nothing about the user is sent). Top-ups are
// turned into dollars with it when a payment is approved. Kept 10 minutes in memory; the last good price is
// also saved (app_settings.pi_usd_last) and used for up to a day when OKX can't be reached. No price, no top-up.
const URL = 'https://www.okx.com/api/v5/market/ticker?instId=PI-USDT';
const FRESH_MS = 10 * 60_000;
const RETRY_MS = 30_000;
const FALLBACK_MS = 24 * 3600_000;
const TIMEOUT_MS = 5_000;
/** A price this many times away from the last good one is treated as a wrong answer. */
const MAX_JUMP = 3;

let fetchImpl = (...a) => fetch(...a);
let cache = null; // { rate, at }
let failedAt = 0;
let pending = null;

/** Tests only. */
export function setRateFetch(fn) {
  fetchImpl = fn;
  cache = null;
  failedAt = 0;
  pending = null;
}

const usable = (r) => Number.isFinite(r?.rate) && r.rate > 0 && Date.now() - r.at < FALLBACK_MS;

async function lastGood() {
  if (usable(cache)) return cache;
  const s = await getSetting('pi_usd_last', null);
  const saved = s ? { rate: Number(s.rate), at: new Date(s.at).getTime() } : null;
  return usable(saved) ? saved : null;
}

async function refresh() {
  const last = await lastGood();
  try {
    const res = await fetchImpl(URL, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`OKX ${res.status}`);
    const rate = Number((await res.json())?.data?.[0]?.last);
    if (!Number.isFinite(rate) || rate <= 0) throw new Error('OKX sent no price');
    if (last && (rate > last.rate * MAX_JUMP || rate < last.rate / MAX_JUMP))
      throw new Error(`OKX price ${rate} is too far from the last one ${last.rate}`);
    cache = { rate, at: Date.now() };
    failedAt = 0;
    const { error } = await db()
      .from('app_settings')
      .upsert({ key: 'pi_usd_last', value: { rate, at: new Date(cache.at).toISOString() } });
    if (error) logger.warn({ err: error }, 'saving the Pi price failed');
    return cache;
  } catch (err) {
    failedAt = Date.now();
    logger.warn({ detail: String(err?.message ?? err).slice(0, 200) }, 'Pi price unavailable');
    if (last) return last;
    throw new AppError(503, 'RATE_UNAVAILABLE', 'The Pi price is not available right now. Try again soon.');
  }
}

/** @returns {Promise<{ rate: number, at: number }>} US dollars for 1 Pi. Throws 503 RATE_UNAVAILABLE. */
export async function getPiUsd() {
  if (cache && Date.now() - cache.at < FRESH_MS) return cache;
  if (Date.now() - failedAt < RETRY_MS) {
    const last = await lastGood();
    if (last) return last;
  }
  pending ??= refresh().finally(() => {
    pending = null;
  });
  return pending;
}
