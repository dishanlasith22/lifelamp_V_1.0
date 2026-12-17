import { db } from '../db.js';
import { logger } from '../logger.js';

const PRICING_TTL = 5 * 60_000;
let pricing = { map: null, expires: 0 };

async function getPricing() {
  if (pricing.map && pricing.expires > Date.now()) return pricing.map;
  const { data } = await db()
    .from('ai_model_pricing')
    .select('model, input_usd_per_million, output_usd_per_million');
  pricing = {
    map: new Map((data ?? []).map((r) => [r.model, r])),
    expires: Date.now() + PRICING_TTL,
  };
  return pricing.map;
}

/** Estimated USD cost from admin-set ai_model_pricing (null when the model has no price yet). */
export async function estimateCost(model, inputTokens = 0, outputTokens = 0) {
  const p = (await getPricing()).get(model);
  if (!p) return null;
  return (
    (inputTokens * Number(p.input_usd_per_million) + outputTokens * Number(p.output_usd_per_million)) /
    1_000_000
  );
}

/**
 * One row per Gemini call (success or failure). Never stores user content.
 * Logging must never break the user's request, so errors are only logged.
 * @returns {Promise<number|null>} the estimated cost of the call (null when the model has no price)
 */
export async function logAiCall({ cost_factor: factor = 1, ...row }) {
  let est = null;
  try {
    est = await estimateCost(row.model, row.input_tokens ?? 0, row.output_tokens ?? 0);
    // cost_factor: Claude batch calls are billed at 50% of the listed price.
    if (est != null && factor !== 1) est = Number((est * factor).toFixed(8));
    const { error } = await db()
      .from('ai_call_log')
      .insert({ ...row, est_cost_usd: est });
    if (error) logger.error({ err: error }, 'ai_call_log insert failed');
  } catch (err) {
    logger.error({ err }, 'ai_call_log insert failed');
  }
  return est;
}

const startOfUtcDay = () => {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d.toISOString();
};

/** Real Gemini calls today (unknown_key bookkeeping rows excluded), optionally only some purposes. */
export async function countCallsToday(userId = null, purposes = null, { successOnly = false } = {}) {
  let q = db()
    .from('ai_call_log')
    .select('id', { count: 'exact', head: true })
    .gte('created_at', startOfUtcDay())
    .neq('purpose', 'unknown_key');
  if (userId) q = q.eq('user_id', userId);
  if (purposes) q = q.in('purpose', purposes);
  if (successOnly) q = q.eq('success', true);
  const { count, error } = await q;
  if (error) throw error;
  return count ?? 0;
}
