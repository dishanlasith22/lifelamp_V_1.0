import { db } from '../db.js';
import { unwrap } from '../utils/errors.js';

// Lookup lists change rarely (admin edits): cache them in memory for a few minutes.
const TTL_MS = 5 * 60_000;
const cache = new Map();
async function cached(key, loader) {
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;
  const value = await loader();
  cache.set(key, { value, expires: Date.now() + TTL_MS });
  return value;
}
export function clearLookupCache() {
  cache.clear();
}

export const getLanguages = () =>
  cached('languages', async () =>
    unwrap(
      await db()
        .from('languages')
        .select('code, native_name, english_name, rtl, speech_locale, font_family')
        .eq('active', true)
        .order('sort_order'),
    ),
  );

export const getCountries = () =>
  cached('countries', async () =>
    unwrap(
      await db().from('countries').select('code, names, default_language').eq('active', true).order('code'),
    ),
  );

export const getRegions = (country) =>
  cached(`regions:${country}`, async () =>
    unwrap(
      await db()
        .from('regions')
        .select('code, names')
        .eq('country', country)
        .eq('active', true)
        .order('code'),
    ),
  );

export const getAgeGroups = () =>
  cached('age_groups', async () =>
    unwrap(
      await db()
        .from('age_groups')
        .select('id, key, min_age, max_age, labels')
        .eq('active', true)
        .gte('min_age', 18)
        .order('sort_order'),
    ),
  );

export const getLifeSituations = () =>
  cached('life_situations', async () =>
    unwrap(
      await db()
        .from('life_situations')
        .select('key, labels, asks_study_field, asks_work_field')
        .eq('active', true)
        .order('sort_order'),
    ),
  );

export const getFields = () =>
  cached('fields', async () =>
    unwrap(
      await db()
        .from('fields')
        .select('id, key, parent_id, scope, labels')
        .eq('active', true)
        .order('sort_order'),
    ),
  );

export const getRoles = () =>
  cached('roles', async () =>
    unwrap(await db().from('ai_roles').select('key, labels, icon').eq('active', true).order('sort_order')),
  );

export async function getActiveAgeGroupIds() {
  return new Set((await getAgeGroups()).map((g) => g.id));
}

export async function getOnboardingOptions() {
  const [ageGroups, lifeSituations, fields] = await Promise.all([
    getAgeGroups(),
    getLifeSituations(),
    getFields(),
  ]);
  return { ageGroups, lifeSituations, fields };
}
