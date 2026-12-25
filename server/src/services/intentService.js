import { randomUUID } from 'node:crypto';
import { db } from '../db.js';
import { getConfig } from '../config.js';
import { logger } from '../logger.js';
import { AppError, fromDbError, unwrap } from '../utils/errors.js';
import { maskPii } from '../utils/pii.js';
import { getUserById } from './userService.js';
import { getRegions } from './lookupService.js';
import { spend, settleSpend, refund } from './walletService.js';
import { generateJson, embedText, AiUnavailableError } from './geminiService.js';
import { getProfileContext } from './chatRepo.js';
import { preFilter, getHelplines, recordSafetyEvent, crisisReply } from './safetyService.js';
import { aiModerate, getRules, keywordCheck, maskContacts, processPhoto } from './moderationService.js';
import { removePhotos, signedUrls, uploadIntentPhoto } from './storageService.js';
import { whereToFindResponseSchema, whereToFindZod } from './schemas/matching.js';
import * as wtf from './prompts/whereToFind.v1.js';

const rpc = async (fn, args) => {
  const { data, error } = await db().rpc(fn, args);
  if (error) throw fromDbError(error);
  return data;
};

async function requireUser(userId) {
  const user = await getUserById(userId);
  if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Sign in required');
  return user;
}

const SEVERITY = { approve: 0, review: 1, reject: 2 };
const worst = (a, b) => (SEVERITY[a] >= SEVERITY[b] ? a : b);

/**
 * Create a need/offer through the moderation pipeline (Section 11.4):
 * validation (route) → status + daily limit → keyword rules → contact masking → photo (EXIF stripped)
 * → Gemini moderation (text + image) → approved: embedding, visible | review: admin queue | reject.
 */
export async function createIntent(userId, input) {
  const user = await requireUser(userId);
  await rpc('assert_can_post_intent', { p_user_id: userId }); // cheap guard before any AI cost

  const title = maskContacts(input.title.trim());
  const description = maskContacts((input.description ?? '').trim());
  const text = `${title.text}\n${description.text}`;

  // Safety first: crisis words → helplines, nothing posted (Section 12).
  const pre = preFilter(text);
  if (pre.level === 'crisis') {
    await recordSafetyEvent(userId, 'crisis', pre.category, 'intent');
    return {
      status: 'not_posted',
      crisis: { reply: crisisReply(user.preferred_language), helplines: await getHelplines(user.country) },
    };
  }

  const kw = keywordCheck(text, await getRules());
  let decision = kw.action === 'reject' ? 'reject' : kw.action === 'review' ? 'review' : 'approve';
  let categories = kw.categories;
  let photo = null;
  let ai = null;

  if (decision !== 'reject') {
    if (input.photo) photo = await processPhoto(input.photo);
    ai = await aiModerate({
      userId,
      kind: input.kind,
      type: input.type,
      itemCategory: input.itemCategory,
      title: title.text,
      description: description.text,
      photo,
    });
    decision = worst(decision, ai.decision);
    categories = [...new Set([...categories, ...ai.categories])];
  }

  const moderationStatus = { approve: 'approved', review: 'needs_review', reject: 'rejected' }[decision];
  const prohibited = decision === 'reject' && categories.length > 0;
  const reasons = [
    ...(prohibited ? ['prohibited'] : []),
    ...categories,
    ...(ai?.face ? ['face'] : []),
    ...(ai?.personalInfo ? ['personal_info'] : []),
    ...(ai?.reason?.startsWith('ai_') ? [ai.reason] : []),
  ];

  // Rejected photos are never stored (less data).
  const photoPath = photo && decision !== 'reject' ? await uploadIntentPhoto(userId, photo) : null;
  let row;
  try {
    row = await rpc('insert_intent', {
      p_user_id: userId,
      p_kind: input.kind,
      p_type: input.type,
      p_item_category: input.itemCategory,
      p_title: title.text.slice(0, 80),
      p_description: description.text.slice(0, 600) || null,
      p_photo_path: photoPath,
      p_moderation_status: moderationStatus,
      p_reasons: reasons,
      p_prohibited: prohibited,
    });
  } catch (err) {
    if (photoPath) await removePhotos([photoPath]);
    throw err;
  }
  if (moderationStatus === 'approved') await embedIntent(row, userId);
  return {
    status: moderationStatus,
    intent: (await decorate([row]))[0],
    categories,
    contactMasked: title.masked || description.masked,
  };
}

/** Embedding from title + category + description (Section 8.5). Failure is fine: text search still works. */
export async function embedIntent(row, userId = null) {
  try {
    const v = await embedText({
      text: `${row.title}\n${row.item_category}\n${row.description ?? ''}`,
      userId,
    });
    if (v)
      unwrap(
        await db()
          .from('physical_intents')
          .update({ embedding: JSON.stringify(v) })
          .eq('id', row.id),
      );
  } catch (err) {
    if (!(err instanceof AiUnavailableError)) logger.warn({ err: err.message }, 'intent embedding failed');
  }
}

const COLUMNS =
  'id, user_id, kind, type, item_category, title, description, photo_path, country, region, moderation_status, moderation_reasons, status, expires_at, created_at';

async function regionNames(country, codes) {
  if (!codes.some(Boolean)) return new Map();
  const regions = await getRegions(country).catch(() => []);
  return new Map(regions.map((r) => [r.code, r.names]));
}

/** Shape rows for the client; photos as signed URLs. */
async function decorate(rows, { withPhotos = true } = {}) {
  const urls = withPhotos ? await signedUrls(rows.map((r) => r.photo_path)) : new Map();
  const names = await regionNames(
    rows[0]?.country,
    rows.map((r) => r.region),
  );
  return rows.map((r) => ({
    id: r.id ?? r.intent_id,
    kind: r.kind,
    type: r.type,
    itemCategory: r.item_category,
    title: r.title,
    description: r.description,
    photoUrl: r.photo_path ? (urls.get(r.photo_path) ?? null) : null,
    region: r.region,
    regionNames: r.region ? (names.get(r.region) ?? null) : null,
    moderationStatus: r.moderation_status,
    moderationReasons: r.moderation_reasons,
    status: r.status,
    expiresAt: r.expires_at,
    createdAt: r.created_at,
    ...(r.pi_username !== undefined
      ? {
          piUsername: r.pi_username,
          reputation: r.reputation_score,
          sameRegion: r.same_region,
          requestStatus: r.request_status,
        }
      : {}),
  }));
}

export async function listMine(userId) {
  const rows = unwrap(
    await db()
      .from('physical_intents')
      .select(COLUMNS)
      .eq('user_id', userId)
      .is('deleted_at', null)
      .neq('status', 'withdrawn')
      .order('created_at', { ascending: false })
      .limit(50),
  );
  return { intents: await decorate(rows) };
}

export async function withdraw(userId, intentId) {
  const row = unwrap(
    await db()
      .from('physical_intents')
      .update({ status: 'withdrawn', deleted_at: new Date().toISOString() })
      .eq('id', intentId)
      .eq('user_id', userId)
      .is('deleted_at', null)
      .select('id, photo_path')
      .maybeSingle(),
  );
  if (!row) throw new AppError(404, 'INTENT_NOT_FOUND', 'Post not found');
  await removePhotos([row.photo_path]);
  return { status: 'withdrawn' };
}

/**
 * Matches for one of the user's intents. Costs a goods search (free weekly allowance first).
 * DECISION: repeat searches for the same post within the same hour are free (same idempotency key),
 * and a search with no results is refunded (the user got nothing).
 */
export async function findMatches(userId, intentId) {
  await rpc('assert_can_match', { p_user_id: userId, p_posting: false });
  const hour = new Date().toISOString().slice(0, 13);
  const key = `search:${intentId}:${hour}`;
  // Validate ownership/state before charging.
  const own = unwrap(
    await db()
      .from('physical_intents')
      .select('id')
      .eq('id', intentId)
      .eq('user_id', userId)
      .is('deleted_at', null)
      .maybeSingle(),
  );
  if (!own) throw new AppError(404, 'INTENT_NOT_FOUND', 'Post not found');
  const wallet = await spend(userId, 'goods_search', intentId, key);
  let rows;
  try {
    rows = await rpc('find_matches', { p_user_id: userId, p_intent_id: intentId, p_limit: 20 });
  } catch (err) {
    await refund(key);
    throw err;
  }
  if (!rows.length) await refund(key);
  return { matches: await decorate(rows), charged: rows.length ? wallet.source : null };
}

/** "Where can I find this?" — generic place types for the user's country. Costs like a chat message. */
export async function whereToFind(userId, { title, itemCategory }) {
  const user = await requireUser(userId);
  const clean = maskPii(title);
  const pre = preFilter(clean);
  if (pre.level === 'crisis') {
    await recordSafetyEvent(userId, 'crisis', pre.category, 'intent');
    return {
      crisis: { reply: crisisReply(user.preferred_language), helplines: await getHelplines(user.country) },
    };
  }
  const key = `wtf:${randomUUID()}`;
  const wallet = await spend(userId, 'where_to_find', null, key);
  let usage = null;
  let r;
  try {
    const ctx = await getProfileContext(user);
    r = await generateJson({
      purpose: 'where_to_find',
      model: getConfig().GEMINI_MODEL_CHAT,
      systemPrompt: wtf.buildSystemPrompt({
        languageName: ctx.languageName,
        country: user.country ?? 'unknown',
      }),
      userContent: wtf.buildUserContent({ title: clean, itemCategory }),
      responseSchema: whereToFindResponseSchema,
      zodSchema: whereToFindZod,
      userId,
      promptVersion: wtf.PROMPT_VERSION,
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
    throw new AppError(502, 'AI_FAILED', "Couldn't get suggestions right now. Please try again.");
  }
  // Belt and braces: strip any contact detail or link the model might still produce.
  const scrub = (s) => maskContacts(s).text;
  return {
    intro: scrub(r.data.intro),
    placeTypes: r.data.place_types.map((p) => ({ place: scrub(p.place), tip: scrub(p.tip) })),
    safetyNote: scrub(r.data.safety_note),
    wallet: await settleSpend(key, wallet, usage),
  };
}

// ---------------------------------------------------------------------------
// Admin review queue (moderator+). Approving computes the embedding; every decision is audited.
// ---------------------------------------------------------------------------
export async function adminListIntents(status = 'needs_review') {
  const rows = unwrap(
    await db()
      .from('physical_intents')
      .select(`${COLUMNS}, users(pi_username, reputation_score)`)
      .eq('moderation_status', status)
      .is('deleted_at', null)
      .order('created_at')
      .limit(50),
  );
  const out = await decorate(rows);
  return {
    intents: out.map((o, i) => ({
      ...o,
      piUsername: rows[i].users?.pi_username,
      reputation: rows[i].users?.reputation_score,
      country: rows[i].country,
    })),
  };
}

export async function adminReviewIntent(actorId, intentId, decision) {
  const status = decision === 'approve' ? 'approved' : 'rejected';
  const before = unwrap(
    await db().from('physical_intents').select('photo_path').eq('id', intentId).maybeSingle(),
  );
  const row = unwrap(
    await db()
      .from('physical_intents')
      // A rejected post's photo is deleted (less data).
      .update({ moderation_status: status, ...(status === 'rejected' ? { photo_path: null } : {}) })
      .eq('id', intentId)
      .is('deleted_at', null)
      .select('id, user_id, title, item_category, description, photo_path')
      .maybeSingle(),
  );
  if (!row) throw new AppError(404, 'INTENT_NOT_FOUND', 'Post not found');
  if (status === 'approved') await embedIntent(row);
  else await removePhotos([before?.photo_path]);
  unwrap(
    await db()
      .from('notifications')
      .insert({
        user_id: row.user_id,
        type: status === 'approved' ? 'intent_approved' : 'intent_rejected',
        payload: { title: row.title },
      }),
  );
  const { logAudit } = await import('./auditService.js');
  await logAudit(actorId, `intent.${decision}`, 'intent', intentId);
  return { status };
}
