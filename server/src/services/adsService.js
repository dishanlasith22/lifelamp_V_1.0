// User ads in the article feed (migration 0029, admin decision Dec 2026). Any active user can post an image or a
// short video ad in one life category; an admin approves it before anyone sees it. It is shown once per user, to
// users who have that category in the advertiser's own country, after every `ad_every_n_articles` delivered
// articles. Points are charged per view (`points_per_1000`, frozen when the ad is sent for review) up to the
// advertiser's budget, until the end date. Points are closed-loop app credits (guardrail 10).
// DECISION: no links or contact details (refused, like goods posts) and no AI moderation call: every ad is
// checked by an admin anyway; keyword rules still refuse prohibited items at once (Section 11).
import { z } from 'zod';
import { db } from '../db.js';
import { AppError, fromDbError, unwrap } from '../utils/errors.js';
import { localDateString, zonedLocalToUtc } from '../utils/time.js';
import { getSetting } from './settingsService.js';
import { getUserById } from './userService.js';
import { getWalletSummary } from './walletService.js';
import { getRules, keywordCheck, maskContacts, processPhoto } from './moderationService.js';
import { preFilter, getHelplines, recordSafetyEvent, crisisReply } from './safetyService.js';
import { adMediaUrls, removeAdMedia, uploadAdMedia } from './storageService.js';
import { MAX_VIDEO_SECONDS, processAdVideo } from './adVideoService.js';
import { logAudit } from './auditService.js';

export const MAX_AD_DAYS = 90;
const ADS_PER_DAY = 3; // anti-spam: new ads per user per 24 h
const COLS =
  'id, owner_id, kind, title, body, media_path, media_type, duration_s, category_id, country, points_per_1000, ' +
  'budget_points, ends_at, status, review_note, reported, views, points_spent, reviewed_at, created_at';

const rpc = async (fn, args) => {
  const { data, error } = await db().rpc(fn, args);
  if (error) throw fromDbError(error);
  return data;
};

const positiveInt = async (key, dflt) => {
  const n = Number(await getSetting(key, dflt));
  return Number.isInteger(n) && n >= 0 ? n : dflt;
};
export const adRate = async () => Math.max(1, await positiveInt('ad_points_per_1000', 100));
export const adEvery = () => positiveInt('ad_every_n_articles', 10);

async function insufficient(userId, needed) {
  const { getPackages } = await import('./paymentService.js');
  const [wallet, { packages }] = await Promise.all([getWalletSummary(userId), getPackages()]);
  return new AppError(402, 'INSUFFICIENT_POINTS', 'Not enough tokens', {
    needed,
    balance: wallet.balance,
    packages,
  });
}

/** Points needed in the wallet to start: the first 1,000 views, or the whole budget when it is smaller. */
export const startPoints = (rate, budget) => Math.min(rate, budget);

async function activeUser(userId) {
  const user = await getUserById(userId);
  if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Sign in required');
  if (user.status !== 'active' || !user.country)
    throw new AppError(403, 'ACCOUNT_RESTRICTED', 'Ads are not available for this account.');
  return user;
}

/** End of the chosen local day (the ad runs through its end date). */
function endOfLocalDay(dateStr, timeZone) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  const local = `${next.toISOString().slice(0, 10)}T00:00`;
  return zonedLocalToUtc(local, timeZone);
}
const addDays = (dateStr, n) => {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

/** GET /ads/options: price, wallet, categories, limits. */
export async function getAdOptions(userId) {
  const user = await activeUser(userId);
  const [rate, wallet, cats] = await Promise.all([
    adRate(),
    getWalletSummary(userId),
    db()
      .from('life_categories')
      .select('id, key, labels, icon')
      .eq('active', true)
      .eq('is_free_always', false)
      .is('deleted_at', null)
      .order('sort_order')
      .then(unwrap),
  ]);
  const today = localDateString(user.timezone);
  return {
    pointsPer1000: rate,
    balance: wallet.balance,
    country: user.country,
    categories: cats ?? [],
    maxVideoSeconds: MAX_VIDEO_SECONDS,
    minEndDate: today,
    maxEndDate: addDays(today, MAX_AD_DAYS),
  };
}

export const createSchema = z
  .object({
    kind: z.enum(['image', 'video']),
    title: z.string().trim().min(3).max(80),
    body: z.string().trim().max(300).optional(),
    categoryId: z.uuid(),
    endsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    budgetPoints: z.number().int().min(1).max(1_000_000_000),
    image: z.string().max(8_000_000).optional(),
  })
  .strict()
  .refine((v) => (v.kind === 'image') === Boolean(v.image), {
    message: 'An image ad needs a picture; a video ad sends its video next',
    path: ['image'],
  });

/** Checks shared by create and edit: the end date is today .. today + 90 days in the user's time zone. */
function checkEndDate(user, endsOn) {
  const today = localDateString(user.timezone);
  if (
    Number.isNaN(Date.parse(`${endsOn}T00:00:00Z`)) ||
    endsOn < today ||
    endsOn > addDays(today, MAX_AD_DAYS)
  )
    throw new AppError(400, 'AD_END_DATE', `Pick an end date from today to ${MAX_AD_DAYS} days ahead.`, {
      field: 'endsOn',
    });
  return endOfLocalDay(endsOn, user.timezone);
}

/** POST /ads: create an ad. Image ads go to review at once; video ads wait for PUT /ads/:id/video. */
export async function createAd(userId, input) {
  const user = await activeUser(userId);
  const v = createSchema.parse(input);
  const endsAt = checkEndDate(user, v.endsOn);

  const text = `${v.title}\n${v.body ?? ''}`;
  const pre = preFilter(text);
  if (pre.level === 'crisis') {
    await recordSafetyEvent(userId, 'crisis', pre.category, 'ad');
    return {
      status: 'not_posted',
      crisis: { reply: crisisReply(user.preferred_language), helplines: await getHelplines(user.country) },
    };
  }
  if (maskContacts(v.title).masked || maskContacts(v.body ?? '').masked)
    throw new AppError(400, 'AD_CONTACT_NOT_ALLOWED', 'Ads cannot include phone numbers, emails or links.');
  const kw = keywordCheck(text, await getRules());
  if (kw.action === 'reject')
    throw new AppError(400, 'AD_PROHIBITED', 'This ad is in a prohibited category.', {
      categories: kw.categories,
    });

  const cat = unwrap(
    await db()
      .from('life_categories')
      .select('id')
      .eq('id', v.categoryId)
      .eq('active', true)
      .eq('is_free_always', false)
      .is('deleted_at', null)
      .maybeSingle(),
  );
  if (!cat) throw new AppError(400, 'AD_CATEGORY', 'Pick a category.', { field: 'categoryId' });

  const { count, error: cErr } = await db()
    .from('ads')
    .select('id', { count: 'exact', head: true })
    .eq('owner_id', userId)
    .gte('created_at', new Date(Date.now() - 86_400_000).toISOString());
  if (cErr) throw fromDbError(cErr);
  if ((count ?? 0) >= ADS_PER_DAY)
    throw new AppError(429, 'AD_DAILY_LIMIT', 'You have made the most ads for today. Try again tomorrow.');

  const rate = await adRate();
  const need = startPoints(rate, v.budgetPoints);
  if ((await getWalletSummary(userId)).balance < need) throw await insufficient(userId, need);

  let mediaPath = null;
  if (v.kind === 'image') {
    const jpeg = await processPhoto(v.image); // re-encoded: EXIF / GPS dropped
    mediaPath = await uploadAdMedia(userId, jpeg, 'image/jpeg', 'jpg');
  }
  try {
    const row = unwrap(
      await db()
        .from('ads')
        .insert({
          owner_id: userId,
          kind: v.kind,
          title: v.title,
          body: v.body || null,
          media_path: mediaPath,
          media_type: mediaPath ? 'image/jpeg' : null,
          category_id: v.categoryId,
          country: user.country,
          points_per_1000: rate,
          budget_points: v.budgetPoints,
          ends_at: endsAt.toISOString(),
          status: v.kind === 'image' ? 'pending' : 'uploading',
        })
        .select(COLS)
        .single(),
    );
    return { status: row.status, ad: (await decorate([row], { owner: true }))[0] };
  } catch (err) {
    await removeAdMedia([mediaPath]);
    throw err;
  }
}

/** PUT /ads/:id/video (raw body): the video of a new video ad, then the ad goes to review. */
export async function uploadAdVideo(userId, adId, buffer, contentType) {
  await activeUser(userId);
  const ad = unwrap(
    await db().from('ads').select('id, status').eq('id', adId).eq('owner_id', userId).maybeSingle(),
  );
  if (!ad) throw new AppError(404, 'NOT_FOUND', 'Ad not found.');
  if (ad.status !== 'uploading') throw new AppError(409, 'AD_HAS_VIDEO', 'This ad already has its video.');
  const video = await processAdVideo(buffer, contentType);
  const path = await uploadAdMedia(userId, video.buffer, video.mediaType, video.ext);
  const rows = unwrap(
    await db()
      .from('ads')
      .update({
        media_path: path,
        media_type: video.mediaType,
        duration_s: video.durationS,
        status: 'pending',
      })
      .eq('id', adId)
      .eq('status', 'uploading')
      .select(COLS),
  );
  if (!rows?.length) {
    await removeAdMedia([path]);
    throw new AppError(409, 'AD_HAS_VIDEO', 'This ad already has its video.');
  }
  return { status: 'pending', ad: (await decorate(rows, { owner: true }))[0] };
}

/** Signed media URLs + category labels (+ the owner's Pi username for readers and admins). */
async function decorate(rows, { owner = false, usernames = false } = {}) {
  if (!rows.length) return [];
  const [urls, cats, users] = await Promise.all([
    adMediaUrls(rows.map((r) => r.media_path)),
    db()
      .from('life_categories')
      .select('id, key, labels, icon, image_url')
      .in('id', [...new Set(rows.map((r) => r.category_id))])
      .then(unwrap),
    usernames
      ? db()
          .from('users')
          .select('id, pi_username')
          .in('id', [...new Set(rows.map((r) => r.owner_id))])
          .then(unwrap)
      : [],
  ]);
  const catBy = new Map((cats ?? []).map((c) => [c.id, c]));
  const nameBy = new Map((users ?? []).map((u) => [u.id, u.pi_username]));
  return rows.map((r) => {
    const c = catBy.get(r.category_id);
    const base = {
      id: r.id,
      kind: r.kind,
      title: r.title,
      body: r.body,
      mediaUrl: urls.get(r.media_path) ?? null,
      mediaType: r.media_type,
      durationS: r.duration_s == null ? null : Number(r.duration_s),
      category: c ? { id: c.id, key: c.key, labels: c.labels, icon: c.icon, imageUrl: c.image_url } : null,
    };
    if (usernames) base.owner = nameBy.get(r.owner_id) ?? null;
    if (!owner) return base;
    return {
      ...base,
      country: r.country,
      pointsPer1000: r.points_per_1000,
      budgetPoints: r.budget_points,
      endsAt: r.ends_at,
      status: r.status,
      reviewNote: r.review_note,
      reported: r.reported,
      views: r.views,
      pointsSpent: r.points_spent,
      reviewedAt: r.reviewed_at,
      createdAt: r.created_at,
    };
  });
}

/** GET /ads/mine */
export async function listMyAds(userId) {
  const rows = unwrap(
    await db()
      .from('ads')
      .select(COLS)
      .eq('owner_id', userId)
      .order('created_at', { ascending: false })
      .limit(100),
  );
  return { ads: await decorate(rows ?? [], { owner: true }) };
}

const editSchema = z
  .object({
    endsOn: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    budgetPoints: z.number().int().min(1).max(1_000_000_000).optional(),
    paused: z.boolean().optional(),
  })
  .strict();

/**
 * PATCH /ads/:id: change the end date or budget, pause / resume. The text and media cannot change after
 * review (a new ad would be needed). An ad that ended (budget or date) runs again when there is room.
 */
export async function updateMyAd(userId, adId, input) {
  const user = await activeUser(userId);
  const b = editSchema.parse(input);
  const ad = unwrap(await db().from('ads').select(COLS).eq('id', adId).eq('owner_id', userId).maybeSingle());
  if (!ad) throw new AppError(404, 'NOT_FOUND', 'Ad not found.');
  if (['rejected', 'removed', 'stopped'].includes(ad.status))
    throw new AppError(409, 'AD_CLOSED', 'This ad can no longer be changed.');
  const patch = {};
  if (b.endsOn) patch.ends_at = checkEndDate(user, b.endsOn).toISOString();
  if (b.budgetPoints != null) {
    if (b.budgetPoints < ad.points_spent)
      throw new AppError(400, 'AD_BUDGET_LOW', 'The budget cannot be less than the tokens already spent.', {
        field: 'budgetPoints',
      });
    patch.budget_points = b.budgetPoints;
  }
  const endsAt = new Date(patch.ends_at ?? ad.ends_at).getTime();
  const budget = patch.budget_points ?? ad.budget_points;
  const room = endsAt > Date.now() && ad.points_spent < budget;
  if (ad.status === 'ended' && room && (b.endsOn || b.budgetPoints != null)) patch.status = 'approved';
  if (b.paused === true && ad.status === 'approved') patch.status = 'paused';
  if (b.paused === false && ad.status === 'paused') patch.status = room ? 'approved' : 'ended';
  if ((patch.status ?? ad.status) === 'approved' && ad.status !== 'approved') {
    const need = startPoints(ad.points_per_1000, budget - ad.points_spent);
    if ((await getWalletSummary(userId)).balance < need) throw await insufficient(userId, need);
  }
  if (!Object.keys(patch).length) return { ad: (await decorate([ad], { owner: true }))[0] };
  const row = unwrap(await db().from('ads').update(patch).eq('id', adId).select(COLS).single());
  return { ad: (await decorate([row], { owner: true }))[0] };
}

/** DELETE /ads/:id: not yet live → deleted with its media; live or ended → stopped (the numbers stay). */
export async function stopMyAd(userId, adId) {
  const ad = unwrap(
    await db()
      .from('ads')
      .select('id, status, media_path')
      .eq('id', adId)
      .eq('owner_id', userId)
      .maybeSingle(),
  );
  if (!ad) throw new AppError(404, 'NOT_FOUND', 'Ad not found.');
  if (['uploading', 'pending', 'rejected'].includes(ad.status) && !(await hadViews(adId))) {
    unwrap(await db().from('ads').delete().eq('id', adId));
    await removeAdMedia([ad.media_path]);
    return { deleted: true };
  }
  if (ad.status !== 'stopped') unwrap(await db().from('ads').update({ status: 'stopped' }).eq('id', adId));
  return { stopped: true };
}
async function hadViews(adId) {
  const r = unwrap(await db().from('ads').select('views').eq('id', adId).maybeSingle());
  return (r?.views ?? 0) > 0;
}

/**
 * Ads for today's feed: after the user's `slot`-th delivered article (every N articles, counted over all days),
 * one ad, the same one all day; each ad is placed once per user. Returns [{ afterIndex, ad }].
 */
export async function feedAds(user, cards, deliveredBefore) {
  const every = await adEvery();
  if (!every || !cards.length || user.status !== 'active') return [];
  const slots = [];
  cards.forEach((_, i) => {
    const ordinal = deliveredBefore + i + 1;
    if (ordinal % every === 0) slots.push({ afterIndex: i, slot: ordinal });
  });
  if (!slots.length) return [];
  const placed = [];
  for (const s of slots) {
    const adId = await rpc('assign_ad_slot', { p_user: user.id, p_slot: s.slot });
    if (adId) placed.push({ ...s, adId });
  }
  if (!placed.length) return [];
  const rows = unwrap(
    await db()
      .from('ads')
      .select(COLS)
      .in(
        'id',
        placed.map((p) => p.adId),
      ),
  );
  const ads = new Map((await decorate(rows ?? [], { usernames: true })).map((a) => [a.id, a]));
  const seen = new Set(
    (
      unwrap(
        await db()
          .from('ad_views')
          .select('ad_id, viewed_at')
          .eq('user_id', user.id)
          .in(
            'ad_id',
            placed.map((p) => p.adId),
          ),
      ) ?? []
    )
      .filter((v) => v.viewed_at)
      .map((v) => v.ad_id),
  );
  return placed
    .filter((p) => ads.has(p.adId))
    .map((p) => ({ afterIndex: p.afterIndex, ad: { ...ads.get(p.adId), seen: seen.has(p.adId) } }));
}

/** POST /ads/:id/view: the placed ad was on screen. Counted once; the owner pays per view. */
export async function recordAdView(userId, adId) {
  const r = await rpc('record_ad_view', { p_ad: adId, p_user: userId });
  return { counted: Boolean(r?.counted) };
}

/** POST /ads/:id/report */
export async function reportAd(userId, adId, reason) {
  const r = await rpc('report_ad', { p_ad: adId, p_user: userId, p_reason: reason });
  return { reports: r?.reports ?? 1, backToReview: Boolean(r?.back_to_review) };
}

/** Account deletion: the ads' media (the rows go with a trigger). */
export async function adMediaOf(userId) {
  const rows = unwrap(await db().from('ads').select('media_path').eq('owner_id', userId));
  return (rows ?? []).map((r) => r.media_path).filter(Boolean);
}

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------
export async function adminListAds({ status = 'pending', limit = 50, offset = 0 } = {}) {
  let q = db().from('ads').select(COLS, { count: 'exact' });
  if (status === 'live') q = q.in('status', ['approved', 'paused']);
  else if (status !== 'all') q = q.eq('status', status);
  else q = q.neq('status', 'uploading');
  const { data, error, count } = await q
    .order(status === 'pending' ? 'created_at' : 'updated_at', { ascending: status === 'pending' })
    .range(offset, offset + limit - 1);
  if (error) throw fromDbError(error);
  const ads = await decorate(data ?? [], { owner: true, usernames: true });
  const ids = ads.map((a) => a.id);
  const reports = ids.length
    ? (unwrap(await db().from('ad_reports').select('ad_id, reason').in('ad_id', ids)) ?? [])
    : [];
  const byAd = new Map();
  for (const r of reports) byAd.set(r.ad_id, [...(byAd.get(r.ad_id) ?? []), r.reason]);
  return { total: count ?? 0, ads: ads.map((a) => ({ ...a, reports: byAd.get(a.id) ?? [] })) };
}

export async function adminAdsSummary() {
  const [summary, top] = await Promise.all([
    rpc('admin_ads_summary', {}),
    db()
      .from('ads')
      .select(COLS)
      .neq('status', 'uploading')
      .order('points_spent', { ascending: false })
      .limit(10)
      .then(unwrap),
  ]);
  return {
    pointsPer1000: await adRate(),
    every: await adEvery(),
    summary,
    top: await decorate(top ?? [], { owner: true, usernames: true }),
  };
}

const NOTE = z.string().trim().max(300).optional();
export const reviewSchema = z
  .object({ decision: z.enum(['approve', 'reject', 'remove']), note: NOTE })
  .strict();

/** Approve / reject a pending ad, or remove a live one. The owner is told; audited. */
export async function adminReviewAd(actorId, adId, input) {
  const { decision, note } = reviewSchema.parse(input);
  const ad = unwrap(
    await db().from('ads').select('id, owner_id, title, status').eq('id', adId).maybeSingle(),
  );
  if (!ad) throw new AppError(404, 'NOT_FOUND', 'Ad not found.');
  const allowed = {
    approve: ['pending'],
    reject: ['pending'],
    remove: ['approved', 'paused', 'ended', 'pending'],
  }[decision];
  if (!allowed.includes(ad.status))
    throw new AppError(409, 'AD_STATUS', `This ad cannot be ${decision}d now (it is ${ad.status}).`);
  const status = { approve: 'approved', reject: 'rejected', remove: 'removed' }[decision];
  const rows = unwrap(
    await db()
      .from('ads')
      .update({
        status,
        reported: false,
        review_note: decision === 'approve' ? null : (note ?? null),
        reviewed_by: actorId,
        reviewed_at: new Date().toISOString(),
      })
      .eq('id', adId)
      .eq('status', ad.status)
      .select('id'),
  );
  if (!rows?.length) throw new AppError(409, 'AD_STATUS', 'The ad changed meanwhile. Reload and try again.');
  unwrap(
    await db()
      .from('notifications')
      .insert({
        user_id: ad.owner_id,
        type: `ad_${status}`,
        payload: { adId, title: ad.title, ...(note && decision !== 'approve' ? { note } : {}) },
      }),
  );
  await logAudit(actorId, `ad.${decision}`, 'ad', adId, note ? { note } : null);
  return { status };
}
