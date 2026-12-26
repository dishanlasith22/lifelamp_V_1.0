import { z } from 'zod';
import { PHOTO_STYLES } from '../prompts/imagePrompt.v4.js';
import { db } from '../../db.js';
import { AppError, unwrap } from '../../utils/errors.js';
import { logAudit } from '../auditService.js';
import { clearSettingsCache } from '../settingsService.js';
import { hasRole } from './resources.js';
import { guideModelOptions } from '../astro/guideModels.js';
import { DEFAULT_TRAIT_TOPICS, TRAIT_KEYS } from '../astro/traits.js';

const int = (min, max) => z.number().int().min(min).max(max);
const intMap = (keys, max) => z.object(Object.fromEntries(keys.map((k) => [k, int(0, max)]))).strict();

/**
 * Every editable app setting with its type, group and minimum role (Section 13.4 / 13.16).
 * Pricing, allowances and the AI kill switch are super_admin only.
 */
export const SETTINGS = {
  // Pi payments per network (0038): lifelamp.pro = Mainnet, test.lifelamp.pro = Testnet.
  pi_mainnet_payments_enabled: { group: 'pi', role: 'super_admin', type: 'bool', schema: z.boolean() },
  pi_testnet_payments_enabled: { group: 'pi', role: 'super_admin', type: 'bool', schema: z.boolean() },
  // Feed & content
  daily_feed_limit: { group: 'feed', role: 'admin', type: 'int', schema: int(1, 50) },
  // Scrolling feed (0030): unlocked accounts' daily cap (against scraping), skill development articles.
  feed_unlocked_daily_max: { group: 'feed', role: 'admin', type: 'int', schema: int(20, 2000) },
  feed_skill_every: { group: 'feed', role: 'admin', type: 'int', schema: int(0, 50) },
  feed_skill_categories: {
    group: 'feed',
    role: 'admin',
    type: 'json',
    schema: z.array(z.string().regex(/^[a-z0-9_]{2,80}$/, 'Use category keys (snake_case)')).max(30),
  },
  // Lifetime unlock (0030): the price is pricing (super_admin); the popup text is content (admin).
  feed_lifetime_pi: {
    group: 'unlock',
    role: 'super_admin',
    type: 'number',
    schema: z.number().positive().max(100000),
  },
  feed_unlock_message: {
    group: 'unlock',
    role: 'admin',
    type: 'json',
    schema: z
      .record(
        z.string().regex(/^[a-z]{2,3}$/, 'Use language codes (en, si, ta, ...)'),
        z.string().trim().min(5).max(600),
      )
      .refine((v) => typeof v.en === 'string', 'An English (en) text is required'),
  },
  // Articles written ahead of readers by a background job (0030).
  feed_ahead_enabled: { group: 'studio', role: 'admin', type: 'bool', schema: z.boolean() },
  feed_ahead_articles: { group: 'studio', role: 'admin', type: 'int', schema: int(0, 200) },
  feed_ahead_max_per_run: { group: 'studio', role: 'admin', type: 'int', schema: int(0, 2000) },
  weakness_drip_days: { group: 'feed', role: 'admin', type: 'int', schema: int(1, 14) },
  max_lessons_per_topic: { group: 'feed', role: 'admin', type: 'int', schema: int(1, 100) },
  free_daily_article_generations: { group: 'feed', role: 'admin', type: 'int', schema: int(0, 100) },
  auto_approve_non_sensitive: { group: 'feed', role: 'admin', type: 'bool', schema: z.boolean() },
  article_photos_per_article: { group: 'feed', role: 'admin', type: 'int', schema: int(1, 4) },
  photo_autofill: { group: 'feed', role: 'admin', type: 'bool', schema: z.boolean() },
  // Photo studio (0033): defaults for AI photos made with RunPod (the studio form starts with these).
  photo_common_prompt: {
    group: 'photos',
    role: 'admin',
    type: 'longtext',
    schema: z.string().trim().max(1500),
  },
  photo_negative_prompt: {
    group: 'photos',
    role: 'admin',
    type: 'longtext',
    schema: z.string().trim().max(1000),
  },
  photo_image_size: {
    group: 'photos',
    role: 'admin',
    type: 'json',
    schema: z
      .object({
        width: int(256, 1536).refine((n) => n % 64 === 0, 'Use a multiple of 64'),
        height: int(256, 1536).refine((n) => n % 64 === 0, 'Use a multiple of 64'),
      })
      .strict(),
  },
  photo_steps: { group: 'photos', role: 'admin', type: 'int', schema: int(1, 50) },
  // Photo studio style (imagePrompt.v3): 'blend' = article subject + sub category scene blended; 'simple' = one subject.
  photo_style: {
    group: 'photos',
    role: 'admin',
    type: 'select',
    schema: z.string().nullable(),
    options: () => PHOTO_STYLES,
  },
  photo_auto_new: { group: 'photos', role: 'admin', type: 'bool', schema: z.boolean() },
  photo_auto_max_per_run: { group: 'photos', role: 'admin', type: 'int', schema: int(0, 500) },
  // User ads in the feed (0029): the price is pricing (super_admin); how often ads appear is a feed choice.
  ad_points_per_1000: { group: 'ads', role: 'super_admin', type: 'int', schema: int(1, 1_000_000_000) },
  ad_every_n_articles: { group: 'ads', role: 'admin', type: 'int', schema: int(0, 100) },
  // Retention & safety
  companion_chat_retention_days: { group: 'retention', role: 'admin', type: 'int', schema: int(1, 3650) },
  match_chat_retention_days: { group: 'retention', role: 'admin', type: 'int', schema: int(7, 3650) },
  report_suspend_threshold: { group: 'safety', role: 'admin', type: 'int', schema: int(1, 100) },
  article_report_percent: {
    group: 'safety',
    role: 'admin',
    type: 'number',
    schema: z.number().min(0).max(100),
  },
  // Matching
  intents_per_day: { group: 'matching', role: 'admin', type: 'int', schema: int(1, 50) },
  reputation_min_to_post: { group: 'matching', role: 'admin', type: 'int', schema: int(-1000, 0) },
  allow_sealed_food: { group: 'matching', role: 'admin', type: 'bool', schema: z.boolean() },
  // Life plan
  lifetime_instructions: {
    group: 'plan',
    role: 'admin',
    type: 'longtext',
    schema: z.string().trim().min(1).max(2000),
  },
  // Content studio & articles
  article_word_range: {
    group: 'studio',
    role: 'admin',
    type: 'json',
    schema: z
      .object({ min: int(80, 800), max: int(80, 800) })
      .strict()
      .refine((v) => v.max >= v.min + 20, 'The longest must be at least 20 words above the shortest'),
  },
  generation_pace_seconds: { group: 'studio', role: 'admin', type: 'int', schema: int(0, 60) },
  // My Stars (birth chart page)
  horoscope_enabled: { group: 'stars', role: 'admin', type: 'bool', schema: z.boolean() },
  horoscope_max_edits: { group: 'stars', role: 'admin', type: 'int', schema: int(0, 20) },
  // Job matching gap lessons: for the chosen job, and for the best 3 jobs automatically.
  job_gap_lessons_target: { group: 'stars', role: 'admin', type: 'int', schema: int(0, 6) },
  job_gap_lessons_auto: { group: 'stars', role: 'admin', type: 'int', schema: int(0, 6) },
  // Trait QR: days a QR works, and QRs one user may make per 24 hours.
  trait_qr_days: { group: 'stars', role: 'admin', type: 'int', schema: int(1, 365) },
  trait_qr_per_day: { group: 'stars', role: 'admin', type: 'int', schema: int(1, 100) },
  // Model for the My Stars guide; null = the server default. Only models from guideModelOptions().
  horoscope_guide_model: {
    group: 'stars',
    role: 'admin',
    type: 'select',
    schema: z.string().nullable(),
    options: () => guideModelOptions(),
  },
  // Lessons each weak My Stars trait adds to the feed: { trait: [topic keys] } (max 4 per trait).
  horoscope_trait_topics: {
    group: 'stars',
    role: 'admin',
    type: 'json',
    defaults: DEFAULT_TRAIT_TOPICS,
    schema: z
      .object(
        Object.fromEntries(
          TRAIT_KEYS.map((k) => [
            k,
            z
              .array(z.string().regex(/^[a-z0-9_]{2,80}$/, 'Use topic keys (snake_case)'))
              .max(4)
              .optional(),
          ]),
        ),
      )
      .strict(),
  },
  // AI
  default_ai_daily_cap_per_user: { group: 'ai', role: 'admin', type: 'int', schema: int(0, 100000) },
  ai_kill_switch: { group: 'ai', role: 'super_admin', type: 'bool', schema: z.boolean() },
  // Tokens & pricing (super_admin)
  tokens_usd_per_million: {
    group: 'pricing',
    role: 'super_admin',
    type: 'number',
    schema: z.number().min(0.01).max(100000),
  },
  free_chat_start: { group: 'pricing', role: 'super_admin', type: 'int', schema: int(0, 100000) },
  chat_reply_max_tokens: { group: 'pricing', role: 'super_admin', type: 'int', schema: int(100, 2000) },
  charge_prompt_tokens: { group: 'pricing', role: 'super_admin', type: 'bool', schema: z.boolean() },
  min_topup_pi: {
    group: 'pricing',
    role: 'super_admin',
    type: 'number',
    schema: z.number().positive().max(100000),
  },
  topup_packages: {
    group: 'pricing',
    role: 'super_admin',
    schema: z
      .array(
        z
          .object({
            id: z.string().regex(/^[a-z0-9_-]{1,20}$/),
            pi_amount: z.number().positive().max(100000),
            bonus_points: int(0, 100_000_000),
          })
          .strict(),
      )
      .min(1)
      .max(10)
      .refine((a) => new Set(a.map((p) => p.id)).size === a.length, 'Package ids must be unique'),
  },
  weekly_free: {
    group: 'pricing',
    role: 'super_admin',
    schema: intMap(['match_chats', 'goods_searches', 'voice_transcriptions'], 100000),
  },
  point_costs: {
    group: 'pricing',
    role: 'super_admin',
    schema: intMap(
      [
        'chat_message',
        'voice_transcription',
        'extra_category_per_week',
        'match_chat_open',
        'goods_search',
        'where_to_find',
        'stars_guide',
      ],
      1_000_000_000,
    ),
  },
  low_balance_threshold_points: {
    group: 'pricing',
    role: 'super_admin',
    type: 'int',
    schema: int(0, 1_000_000_000),
  },
  pi_usd_estimate: {
    group: 'pricing',
    role: 'super_admin',
    type: 'number',
    schema: z.number().positive().max(1000000).nullable(),
  },
};

const TYPE = (key) => SETTINGS[key].type ?? 'json';

export async function listSettings(role) {
  const rows = unwrap(await db().from('app_settings').select('key, value, updated_at, updated_by'));
  const byKey = new Map(rows.map((r) => [r.key, r]));
  return {
    settings: Object.entries(SETTINGS)
      .filter(() => hasRole(role, 'admin'))
      .map(([key, d]) => ({
        key,
        group: d.group,
        type: TYPE(key),
        editable: hasRole(role, d.role),
        role: d.role,
        ...(d.options ? { options: d.options() } : {}),
        ...(d.defaults ? { defaults: d.defaults } : {}),
        value: byKey.get(key)?.value ?? null,
        updated_at: byKey.get(key)?.updated_at ?? null,
      })),
  };
}

export async function updateSetting(actor, key, value) {
  const d = Object.hasOwn(SETTINGS, key) ? SETTINGS[key] : null;
  if (!d) throw new AppError(404, 'NOT_FOUND', 'Unknown setting');
  if (!hasRole(actor.role, d.role)) throw new AppError(403, 'FORBIDDEN', 'Not allowed');
  const parsed = d.schema.safeParse(value);
  if (!parsed.success) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid value', parsed.error.issues);
  if (d.options && parsed.data !== null && !d.options().includes(parsed.data))
    throw new AppError(400, 'VALIDATION_ERROR', 'Not one of the allowed values');
  const before = unwrap(await db().from('app_settings').select('value').eq('key', key).maybeSingle());
  unwrap(
    await db()
      .from('app_settings')
      .upsert({ key, value: parsed.data, updated_by: actor.id, updated_at: new Date().toISOString() }),
  );
  clearSettingsCache();
  await logAudit(actor.id, 'settings.update', 'setting', key, {
    before: before?.value ?? null,
    after: parsed.data,
  });
  return { key, value: parsed.data };
}
