import { z } from 'zod';
import { AppError } from '../utils/errors.js';
import {
  getAgeGroups,
  getCountries,
  getFields,
  getLanguages,
  getLifeSituations,
  getRegions,
} from './lookupService.js';
import { updateUser } from './userService.js';
import { ensureAlwaysFreeCategories } from './categoryService.js';

const isTimezone = (tz) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

// Only the minimal profile from Section 1 guardrail 2. No names, contacts, DOB or locations.
export const profileSchema = z
  .object({
    adultConfirmed: z.literal(true, { error: 'You must confirm you are 18 or older' }),
    termsAccepted: z.literal(true, { error: 'You must accept the terms' }),
    ageGroupId: z.string().uuid(),
    lifeSituation: z.string().min(1).max(40),
    studyFieldId: z.string().uuid().nullish(),
    workFieldId: z.string().uuid().nullish(),
    gender: z.enum(['male', 'female', 'other', 'prefer_not_to_say']),
    country: z.string().regex(/^[A-Z]{2}$/),
    region: z.string().max(10).nullish(),
    language: z.string().min(2).max(5),
    timezone: z.string().max(64).refine(isTimezone, 'Unknown timezone').default('UTC'),
  })
  .strict();

/** Validate a profile against the active DB options and save it. */
export async function saveProfile(userId, input, existingUser) {
  const p = profileSchema.parse(input);
  const [ageGroups, situations, fields, countries, languages] = await Promise.all([
    getAgeGroups(),
    getLifeSituations(),
    getFields(),
    getCountries(),
    getLanguages(),
  ]);

  const bad = (field, message) => {
    throw new AppError(400, 'INVALID_PROFILE', message, { field });
  };

  if (!ageGroups.some((g) => g.id === p.ageGroupId))
    bad('ageGroupId', 'Please choose an available age group.');
  const situation = situations.find((s) => s.key === p.lifeSituation);
  if (!situation) bad('lifeSituation', 'Please choose a life situation.');
  if (!countries.some((c) => c.code === p.country)) bad('country', 'Please choose a country.');
  if (!languages.some((l) => l.code === p.language)) bad('language', 'Please choose a language.');

  const checkField = (id, scope, name) => {
    if (!id) return null;
    const f = fields.find((x) => x.id === id);
    if (!f || (f.scope !== scope && f.scope !== 'both')) bad(name, 'Please choose a field from the list.');
    return id;
  };
  // A field is only kept when the chosen situation asks for it.
  const studyFieldId = situation.asks_study_field
    ? checkField(p.studyFieldId, 'study', 'studyFieldId')
    : null;
  const workFieldId = situation.asks_work_field ? checkField(p.workFieldId, 'work', 'workFieldId') : null;

  let region = null;
  if (p.region) {
    const regions = await getRegions(p.country);
    if (!regions.some((r) => r.code === p.region)) bad('region', 'Please choose a region from the list.');
    region = p.region;
  }

  const now = new Date().toISOString();
  const user = await updateUser(userId, {
    adult_confirmed_at: existingUser?.adult_confirmed_at ?? now,
    terms_accepted_at: existingUser?.terms_accepted_at ?? now,
    age_group_id: p.ageGroupId,
    life_situation: p.lifeSituation,
    study_field_id: studyFieldId,
    work_field_id: workFieldId,
    gender: p.gender,
    country: p.country,
    region,
    preferred_language: p.language,
    timezone: p.timezone,
  });
  await ensureAlwaysFreeCategories(userId);
  return user;
}
