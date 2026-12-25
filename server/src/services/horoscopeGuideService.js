// My Stars, stage 2: the AI guide to the user's saved chart.
// Written once per chart and language, paid with points (point_costs.stars_guide, no weekly free allowance),
// cached in horoscope_guides; reading it again is free. A new chart deletes its guides (DB trigger).
// Only rule-computed chart features go to the model (astro/features.js): no dates, no birth details, no name.
import { db } from '../db.js';
import { logger } from '../logger.js';
import { AppError, unwrap } from '../utils/errors.js';
import { getSetting } from './settingsService.js';
import { requireAccess } from './horoscopeService.js';
import { getProfileContext } from './chatRepo.js';
import { generateJson, AiUnavailableError } from './geminiService.js';
import { spend, settleSpend, refund } from './walletService.js';
import { chartFeatures } from './astro/features.js';
import { currentDasha } from './astro/dasha.js';
import { defaultGuideModel, guideModelOptions } from './astro/guideModels.js';
import * as prompt from './prompts/horoscopeGuide.v1.js';
import { horoscopeGuideResponseSchema, horoscopeGuideZod } from './schemas/horoscopeGuide.js';

export { guideModelOptions };

async function guideModel() {
  const chosen = await getSetting('horoscope_guide_model', null);
  return typeof chosen === 'string' && guideModelOptions().includes(chosen) ? chosen : defaultGuideModel();
}

async function guideCost() {
  const costs = await getSetting('point_costs', {});
  return Number(costs?.stars_guide ?? 20);
}

async function loadChart(userId) {
  return unwrap(
    await db().from('horoscope_charts').select('chart, updated_at').eq('user_id', userId).maybeSingle(),
  );
}

async function loadGuide(userId, language) {
  return unwrap(
    await db()
      .from('horoscope_guides')
      .select('guide, created_at')
      .eq('user_id', userId)
      .eq('language', language)
      .maybeSingle(),
  );
}

/** Active life categories (key + English label) for career suggestions. */
async function categoryList() {
  const rows = unwrap(
    await db()
      .from('life_categories')
      .select('key, labels, is_free_always')
      .eq('active', true)
      .is('deleted_at', null)
      .order('sort_order'),
  );
  return rows.filter((r) => !r.is_free_always).map((r) => ({ key: r.key, label: r.labels?.en ?? r.key }));
}

/** GET /horoscope/guide: the cached guide in the user's language (or null) and its price. */
export async function getMyGuide(userId) {
  const { user } = await requireAccess(userId);
  const [row, cost] = await Promise.all([loadGuide(userId, user.preferred_language), guideCost()]);
  return { guide: row ? { ...row.guide, createdAt: row.created_at } : null, cost };
}

/**
 * Build the model input for a chart (also used by the model comparison script).
 * @returns {{ systemPrompt: string, userContent: string, features: object, categories: object[] }}
 */
export async function buildGuideInput(user, chart, nowMs = Date.now()) {
  const [ctx, categories] = await Promise.all([getProfileContext(user), categoryList()]);
  const features = chartFeatures(chart, currentDasha(chart.dasha, nowMs), nowMs);
  return {
    features,
    categories,
    systemPrompt: prompt.buildSystemPrompt({
      languageName: ctx.languageName,
      languageCode: user.preferred_language,
    }),
    userContent: prompt.buildUserContent({ profile: ctx.profile, features, categories }),
  };
}

/** Keep only what the rules found and what exists (the model may not add yogas or categories). */
export function cleanGuide(data, features, categories) {
  const yogaKeys = new Set(features.yogas.map((y) => y.key));
  const catByKey = new Map(categories.map((c) => [c.key, c]));
  const seen = new Set();
  return {
    ...data,
    career: {
      ...data.career,
      suggested_categories: data.career.suggested_categories
        .filter((k) => catByKey.has(k) && !seen.has(k) && seen.add(k))
        .slice(0, 3),
    },
    yogas: data.yogas
      .filter((y) => yogaKeys.has(y.key))
      .map((y) => ({ ...y, kind: features.yogas.find((f) => f.key === y.key)?.kind ?? 'positive' })),
  };
}

/** POST /horoscope/guide: write the guide (charged once per chart and language), or return the cached one. */
export async function createMyGuide(userId) {
  const { user } = await requireAccess(userId);
  if (user.status !== 'active')
    throw new AppError(403, 'ACCOUNT_RESTRICTED', 'This is not available for your account right now.');
  const language = user.preferred_language;
  const row = await loadChart(userId);
  if (!row) throw new AppError(404, 'NO_CHART', 'Save your chart first.');
  const cached = await loadGuide(userId, language);
  if (cached) return { guide: { ...cached.guide, createdAt: cached.created_at }, charged: false };

  // One charge per chart version and language, even if the button is pressed twice.
  const key = `stars_guide:${userId}:${language}:${row.updated_at}`;
  const wallet = await spend(userId, 'stars_guide', userId, key);
  let r;
  let input;
  let usage = null;
  const model = await guideModel();
  try {
    input = await buildGuideInput(user, row.chart);
    r = await generateJson({
      purpose: 'stars_guide',
      model,
      systemPrompt: input.systemPrompt,
      userContent: input.userContent,
      responseSchema: horoscopeGuideResponseSchema,
      zodSchema: horoscopeGuideZod,
      userId,
      promptVersion: prompt.PROMPT_VERSION,
      timeoutMs: 120_000,
      onUsage: (u) => {
        usage = u;
      },
    });
  } catch (err) {
    await refund(key);
    if (err instanceof AiUnavailableError)
      throw new AppError(503, 'AI_RESTING', 'LifeLamp is resting. Try again later.');
    throw err;
  }
  if (!r.ok) {
    await refund(key);
    logger.warn({ reason: r.reason, status: r.status }, 'stars guide failed');
    throw new AppError(502, 'AI_FAILED', "Couldn't write your guide right now. Please try again.");
  }
  const guide = cleanGuide(r.data, input.features, input.categories);
  // A parallel request may have saved first: keep that one (the charge is shared by the idempotency key).
  const { error } = await db().from('horoscope_guides').insert({
    user_id: userId,
    language,
    guide,
    model: r.model,
    prompt_version: prompt.PROMPT_VERSION,
  });
  if (error && error.code !== '23505') {
    await refund(key);
    unwrap({ error });
  }
  const saved = await loadGuide(userId, language);
  return {
    guide: saved ? { ...saved.guide, createdAt: saved.created_at } : guide,
    charged: wallet.source === 'points',
    wallet: await settleSpend(key, wallet, usage),
  };
}
