// My Stars, stage 1: compute the user's own birth chart and save ONLY the chart.
// The birth date, time and place are used in memory for this one request and never stored or logged.
import { z } from 'zod';
import { db } from '../db.js';
import { AppError, fromDbError, unwrap } from '../utils/errors.js';
import { getSetting } from './settingsService.js';
import { getUserById, updateUser } from './userService.js';
import { recordSafetyEvent } from './safetyService.js';
import { hasRole } from './admin/resources.js';
import { computeChart, ENGINE_VERSION } from './astro/chart.js';
import { currentDasha } from './astro/dasha.js';
import {
  chartTraits,
  DEFAULT_TRAIT_TOPICS,
  TRAIT_KEYS,
  TRAITS_VERSION,
  traitMeta,
  weakTopics,
} from './astro/traits.js';

/** Bump when the My Stars terms text changes: users then tick the new terms before their next save. */
// 2026-12-18.2: weak traits add lessons to the feed (stage 3).
// 2026-12-19.1: job matching (chat-noticed traits are used; gaps of chosen / best jobs add lessons).
export const TERMS_VERSION = '2026-12-19.1';

async function requireUser(userId) {
  const user = await getUserById(userId);
  if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Sign in required');
  return user;
}

/** On for everyone when the admin switch is on; staff (admin+) can always open it to check it. */
export async function horoscopeAccess(user) {
  const enabled = (await getSetting('horoscope_enabled', false)) === true;
  return { enabled, allowed: enabled || hasRole(user?.role, 'admin') };
}

export async function requireAccess(userId) {
  const user = await requireUser(userId);
  const access = await horoscopeAccess(user);
  if (!access.allowed) throw new AppError(404, 'FEATURE_OFF', 'This page is not available.');
  return { user, access };
}

const maxEdits = async () => Number(await getSetting('horoscope_max_edits', 3)) || 0;

/**
 * Work out the traits of a chart and save them; when the user accepted the current terms, also make the
 * 'stars' growth keys (lessons in the feed) match the weak traits.
 * @returns {Promise<object>} the chartTraits result
 */
export async function syncTraits(userId, chart, feed) {
  const result = chartTraits(chart);
  let topics = [];
  if (feed) {
    const saved = await getSetting('horoscope_trait_topics', DEFAULT_TRAIT_TOPICS);
    // A trait the admin map does not list (e.g. added in a later rules version) uses the default topics.
    const map = { ...DEFAULT_TRAIT_TOPICS, ...(saved && typeof saved === 'object' ? saved : {}) };
    const wanted = [...new Set(TRAIT_KEYS.flatMap((k) => (Array.isArray(map[k]) ? map[k] : [])))];
    const active = wanted.length
      ? unwrap(
          await db().from('taxonomy_topics').select('topic_key').in('topic_key', wanted).eq('active', true),
        )
      : [];
    topics = weakTopics(result.traits, map, new Set((active ?? []).map((r) => r.topic_key)));
  }
  const { error } = await db().rpc('save_horoscope_traits', {
    p_user: userId,
    p_version: TRAITS_VERSION,
    p_traits: result.traits.map((t) => ({
      key: t.key,
      rating: t.rating,
      score: t.score,
      reasons: t.reasons,
    })),
    p_topics: topics,
    p_feed: Boolean(feed),
  });
  if (error) throw fromDbError(error);
  return result;
}

/** The traits for the page, worked out again when the rules changed, plus the lessons they added. */
async function traitsFor(userId, row) {
  const saved =
    unwrap(
      await db()
        .from('horoscope_traits')
        .select('trait, rating, score, reasons, rules_version')
        .eq('user_id', userId),
    ) ?? [];
  let traits;
  if (saved.length !== TRAIT_KEYS.length || saved.some((r) => r.rules_version !== TRAITS_VERSION)) {
    traits = (await syncTraits(userId, row.chart, row.terms_version === TERMS_VERSION)).traits;
  } else {
    const byKey = new Map(saved.map((r) => [r.trait, r]));
    traits = TRAIT_KEYS.map((k) => ({
      key: k,
      ...traitMeta(k),
      rating: byKey.get(k).rating,
      score: Number(byKey.get(k).score),
      reasons: byKey.get(k).reasons,
    }));
  }
  const keys =
    unwrap(
      await db()
        .from('user_growth_keys')
        .select('topic_key')
        .eq('user_id', userId)
        .eq('source', 'stars')
        .eq('muted', false)
        .is('deleted_at', null),
    ) ?? [];
  const labels = keys.length
    ? (unwrap(
        await db()
          .from('taxonomy_topics')
          .select('topic_key, labels')
          .in(
            'topic_key',
            keys.map((k) => k.topic_key),
          ),
      ) ?? [])
    : [];
  return {
    basis: row.chart.lagna ? 'lagna' : 'moon',
    lagnaUncertain: Boolean(row.chart.uncertain?.lagna),
    nature: {
      sign: row.chart.lagna ? row.chart.lagna.rashi : row.chart.grahas.moon.rashi,
      from: row.chart.lagna ? 'lagna' : 'moon',
    },
    list: traits,
    lessons: labels.map((l) => ({ topicKey: l.topic_key, labels: l.labels })),
  };
}

/** GET /horoscope/me: the saved chart (with the dasha running today and its traits) or null. */
export async function getMyChart(userId) {
  const { access } = await requireAccess(userId);
  const [row, counter, max] = await Promise.all([
    db()
      .from('horoscope_charts')
      .select('chart, time_accuracy, terms_version, created_at, updated_at')
      .eq('user_id', userId)
      .maybeSingle()
      .then(unwrap),
    db().from('users').select('horoscope_saves').eq('id', userId).maybeSingle().then(unwrap),
    maxEdits(),
  ]);
  const saves = counter?.horoscope_saves ?? 0;
  return {
    enabled: access.enabled, // false = only staff see it (admin preview)
    termsVersion: TERMS_VERSION,
    termsAccepted: row?.terms_version === TERMS_VERSION,
    maxEdits: max,
    savesLeft: Math.max(1 + max - saves, 0),
    chart: row
      ? { ...row.chart, savedAt: row.updated_at, current: currentDasha(row.chart.dasha, Date.now()) }
      : null,
    traits: row ? await traitsFor(userId, row) : null,
  };
}

/** POST /horoscope/terms: accept new My Stars terms for the saved chart (no new save needed). */
export async function acceptTerms(userId, body) {
  await requireAccess(userId);
  if (body?.acceptTerms !== true)
    throw new AppError(400, 'TERMS_REQUIRED', 'Please accept the My Stars terms first.');
  if (body?.termsVersion !== TERMS_VERSION)
    throw new AppError(
      409,
      'TERMS_CHANGED',
      'The My Stars terms have changed. Please read and accept them again.',
    );
  const row = unwrap(
    await db()
      .from('horoscope_charts')
      .update({ terms_version: TERMS_VERSION, terms_accepted_at: new Date().toISOString() })
      .eq('user_id', userId)
      .select('chart')
      .maybeSingle(),
  );
  if (!row) throw new AppError(404, 'NO_CHART', 'Save your chart first.');
  await syncTraits(userId, row.chart, true);
  return getMyChart(userId);
}

const birthSchema = z
  .object({
    acceptTerms: z.literal(true),
    termsVersion: z.string(),
    date: z.object({
      year: z.number().int().min(1900).max(2100),
      month: z.number().int().min(1).max(12),
      day: z.number().int().min(1).max(31),
    }),
    timeAccuracy: z.enum(['exact', 'about', 'unknown']),
    time: z
      .object({ hour: z.number().int().min(0).max(23), minute: z.number().int().min(0).max(59) })
      .nullable(),
    placeId: z.number().int().positive(),
  })
  .strict();

export function ageOn(date, now = new Date()) {
  let age = now.getUTCFullYear() - date.year;
  const m = now.getUTCMonth() + 1;
  if (m < date.month || (m === date.month && now.getUTCDate() < date.day)) age -= 1;
  return age;
}

/** PUT /horoscope/me: compute and save (first time or a correction). */
export async function saveMyChart(userId, body) {
  const { user } = await requireAccess(userId);
  const parsed = birthSchema.safeParse(body);
  // Never echo the input back (it is birth data): only say which field is wrong.
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path?.[0] ?? 'input');
    if (field === 'acceptTerms')
      throw new AppError(400, 'TERMS_REQUIRED', 'Please accept the My Stars terms first.');
    throw new AppError(400, 'INVALID_BIRTH_DETAILS', 'Please check the birth details.', { field });
  }
  const input = parsed.data;
  if (input.termsVersion !== TERMS_VERSION)
    throw new AppError(
      409,
      'TERMS_CHANGED',
      'The My Stars terms have changed. Please read and accept them again.',
    );
  const { year, month, day } = input.date;
  const real = new Date(Date.UTC(year, month - 1, day));
  if (real.getUTCMonth() !== month - 1 || real.getUTCDate() !== day)
    throw new AppError(400, 'INVALID_BIRTH_DETAILS', 'This date does not exist.', { field: 'date' });
  if (real.getTime() > Date.now())
    throw new AppError(400, 'INVALID_BIRTH_DETAILS', 'The date is in the future.', { field: 'date' });
  if (input.timeAccuracy !== 'unknown' && !input.time)
    throw new AppError(400, 'INVALID_BIRTH_DETAILS', 'Please give the birth time.', { field: 'time' });

  // Section 12.4: a birth date under 18 is a sign of a minor → account review, nothing saved.
  if (ageOn(input.date) < 18) {
    await recordSafetyEvent(userId, 'concern', 'possible_minor', 'horoscope');
    if (user.status === 'active') await updateUser(userId, { status: 'age_review' });
    throw new AppError(403, 'ADULTS_ONLY', 'LifeLamp is for adults aged 18 and over.');
  }

  const place = unwrap(
    await db().from('places').select('lat, lon, timezone').eq('id', input.placeId).maybeSingle(),
  );
  if (!place)
    throw new AppError(400, 'INVALID_BIRTH_DETAILS', 'Please pick the birth place from the list.', {
      field: 'placeId',
    });

  const chart = computeChart({
    date: input.date,
    time: input.timeAccuracy === 'unknown' ? null : input.time,
    timeAccuracy: input.timeAccuracy,
    place: { lat: Number(place.lat), lon: Number(place.lon), timezone: place.timezone },
  });

  const { error } = await db().rpc('save_horoscope_chart', {
    p_user: userId,
    p_chart: chart,
    p_time_accuracy: chart.timeAccuracy,
    p_lagna_rashi: chart.lagna?.rashi ?? null,
    p_moon_rashi: chart.grahas.moon.rashi,
    p_moon_nakshatra: chart.grahas.moon.nakshatra,
    p_engine_version: ENGINE_VERSION,
    p_terms_version: TERMS_VERSION,
  });
  if (error) throw fromDbError(error);
  // Saving always means the current terms were accepted, so weak traits feed lessons.
  await syncTraits(userId, chart, true);
  return getMyChart(userId);
}

/** DELETE /horoscope/me. The save counter stays (so the correction limit still holds). */
export async function deleteMyChart(userId) {
  await requireAccess(userId);
  unwrap(await db().from('horoscope_charts').delete().eq('user_id', userId));
  return { deleted: true };
}

/** GET /horoscope/places?q=&country= : names only; the coordinates stay on the server. */
export async function searchPlaces(userId, { q, country }) {
  await requireAccess(userId);
  const text = String(q ?? '')
    .normalize('NFC')
    .replace(/[%_\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  if (text.length < 2) return { places: [] };
  const cc = /^[A-Z]{2}$/.test(String(country ?? '')) ? country : null;
  const rows = unwrap(await db().rpc('search_places', { p_q: text, p_country: cc, p_limit: 10 }));
  return { places: rows ?? [] };
}
