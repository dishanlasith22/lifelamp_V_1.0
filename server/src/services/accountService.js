import { db } from '../db.js';
import { fromDbError } from '../utils/errors.js';
import { removeAdMedia, removePhotos } from './storageService.js';
import { adMediaOf } from './adsService.js';
import { invalidateAccountStatus } from './accountStatusService.js';

const rpc = async (fn, args) => {
  const { data, error } = await db().rpc(fn, args);
  if (error) throw fromDbError(error);
  return data;
};

/**
 * DELETE /me (Section 12.5): personal data is removed at once, the account is anonymised, payments and
 * points records stay for accounting without identity, and post photos are deleted from storage.
 */
export async function deleteAccount(userId) {
  const adMedia = await adMediaOf(userId); // read first: the ads go with the account (trigger, 0029)
  const r = await rpc('delete_user_account', { p_user_id: userId });
  invalidateAccountStatus(userId);
  await removePhotos(r?.photos ?? []);
  await removeAdMedia(adMedia);
  return { deleted: true };
}

/** GET /me/export: the user's own data as JSON. */
export async function exportData(userId) {
  const data = await rpc('export_user_data', { p_user_id: userId });
  if (!data) return data;
  // Feed choices added in migration 0017: un-ticked sub categories and W / M repeats.
  const [excl, repeats, stars, guides, traits, career, life, target, qrs, ads, situations] =
    await Promise.all([
      db().from('user_topic_exclusions').select('category_id, topic_key, created_at').eq('user_id', userId),
      db()
        .from('user_article_repeats')
        .select('article_id, every, next_on, created_at')
        .eq('user_id', userId),
      // My Stars (0023): the computed chart only; birth date, time and place are never stored.
      db()
        .from('horoscope_charts')
        .select('chart, time_accuracy, terms_version, terms_accepted_at, created_at, updated_at')
        .eq('user_id', userId)
        .maybeSingle(),
      db().from('horoscope_guides').select('language, guide, created_at').eq('user_id', userId),
      db().from('horoscope_traits').select('trait, rating, score, reasons, created_at').eq('user_id', userId),
      db()
        .from('horoscope_career')
        .select('result, top_fields, work_mode, computed_at')
        .eq('user_id', userId)
        .maybeSingle(),
      // Job matching (0027): traits the chat noticed and the chosen job.
      db()
        .from('user_life_traits')
        .select('trait, value, strength, muted, first_detected_at, last_detected_at')
        .eq('user_id', userId),
      db().from('user_job_targets').select('job_key, created_at').eq('user_id', userId).maybeSingle(),
      // Trait QRs (0028) the user made: history only (the birth date and ratings live only inside the QRs).
      db()
        .from('trait_qr_shares')
        .select(
          'id, trait_count, expires_at, revoked_at, read_count, last_read_at, created_at, recipient:users!trait_qr_shares_recipient_id_fkey(pi_username)',
        )
        .eq('owner_id', userId),
      // Ads the user made (0029): text, settings and numbers (the media files are not included).
      db()
        .from('ads')
        .select(
          'id, kind, title, body, category_id, country, points_per_1000, budget_points, ends_at, status, views, points_spent, created_at',
        )
        .eq('owner_id', userId),
      // Every life situation picked (0042).
      db().from('users').select('life_situations').eq('id', userId).maybeSingle(),
    ]);
  return {
    ...data,
    unticked_sub_categories: excl.data ?? [],
    article_repeats: repeats.data ?? [],
    my_stars_chart: stars.data ?? null,
    my_stars_guides: guides.data ?? [],
    my_stars_traits: traits.data ?? [],
    my_stars_career: career.data ?? null,
    life_traits: life.data ?? [],
    job_target: target.data ?? null,
    trait_qrs_made: qrs.data ?? [],
    ads_made: ads.data ?? [],
    life_situations: situations.data?.life_situations ?? [],
  };
}
