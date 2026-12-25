import { db } from '../db.js';
import { unwrap } from '../utils/errors.js';

const TTL_MS = 60_000;
let cache = { value: null, expires: 0 };
export const clearSettingsCache = () => {
  cache = { value: null, expires: 0 };
};

/** All app_settings as a plain object (cached 1 min). */
export async function getSettings() {
  if (cache.value && cache.expires > Date.now()) return cache.value;
  const rows = unwrap(await db().from('app_settings').select('key, value'));
  const value = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  cache = { value, expires: Date.now() + TTL_MS };
  return value;
}

export async function getSetting(key, fallback) {
  const s = await getSettings();
  return s[key] ?? fallback;
}

/**
 * Admin switch per Pi network (0038, Settings → Pi payments). Off = no new payments on that network's site;
 * payments already made are still completed.
 * @param {'mainnet'|'testnet'} network
 */
export const paymentsEnabled = async (network) =>
  Boolean(await getSetting(`pi_${network}_payments_enabled`, true));
