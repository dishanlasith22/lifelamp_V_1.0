import sharp from 'sharp';
import { db } from '../db.js';
import { getConfig } from '../config.js';
import { logger } from '../logger.js';
import { AppError, unwrap } from '../utils/errors.js';
import { generateJson, AiUnavailableError } from './geminiService.js';
import { getSetting } from './settingsService.js';
import { moderationResponseSchema, moderationZod, PROHIBITED_CATEGORIES } from './schemas/matching.js';
import { buildSystemPrompt, buildUserContent, PROMPT_VERSION } from './prompts/intentModeration.v1.js';

// ---------------------------------------------------------------------------
// 1. Keyword / regex rules (prohibited_rules, all languages). Admin-editable; cached 5 minutes.
// ---------------------------------------------------------------------------
let rulesCache = { at: 0, rules: [] };
export function clearRulesCache() {
  rulesCache = { at: 0, rules: [] };
}
export async function getRules() {
  if (Date.now() - rulesCache.at < 300_000 && rulesCache.rules.length) return rulesCache.rules;
  const rows = unwrap(
    await db().from('prohibited_rules').select('category, pattern, language, action').eq('active', true),
  );
  rulesCache = { at: Date.now(), rules: compileRules(rows) };
  return rulesCache.rules;
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isLatin = (s) => /^[\p{Script=Latin}\d\s'-]+$/u.test(s);

/** Latin keywords match on word boundaries (with a simple plural); other scripts match at the start of a word. */
export function compileRules(rows) {
  return rows.flatMap((r) => {
    try {
      let re;
      if (r.pattern.startsWith('re:')) re = new RegExp(r.pattern.slice(3), 'iu');
      else if (isLatin(r.pattern))
        re = new RegExp(`(?<![\\p{L}\\d])${escape(r.pattern)}(?:s|es)?(?![\\p{L}\\d])`, 'iu');
      // Other scripts (Sinhala, Tamil, ...): the keyword must start a word (no letter or vowel sign before it),
      // any ending may follow (ණයක්, ණයට). A match inside a word (ණය in තීරණය, ප්‍රමාණය) is not a hit.
      else re = new RegExp(`(?<![\\p{L}\\p{M}\\d])${escape(r.pattern)}`, 'iu');
      return [{ ...r, re }];
    } catch {
      // An invalid admin regex must never break posting: skip it and log for the admin.
      logger.warn({ category: r.category, pattern: r.pattern }, 'invalid prohibited rule skipped');
      return [];
    }
  });
}

const FACTORY_RESET = /factory[\s-]?reset|wiped|reset to factory|ෆැක්ටරි|ரீசெட்/iu;

/** @returns {{ action: 'reject'|'review'|null, categories: string[] }} */
export function keywordCheck(text, rules) {
  let action = null;
  const categories = new Set();
  for (const r of rules) {
    if (!r.re.test(text)) continue;
    // Phones/laptops are fine when described as factory-reset (Section 11.2 #18).
    if (r.category === 'data_electronics' && FACTORY_RESET.test(text)) continue;
    categories.add(r.category);
    if (r.action === 'reject') action = 'reject';
    else if (!action) action = 'review';
  }
  return { action, categories: [...categories] };
}

// ---------------------------------------------------------------------------
// 2. Contact details in posts: masked with "•••" (Section 11.3). Phones (incl. Sri Lankan formats),
// emails, links and social handles.
// ---------------------------------------------------------------------------
const CONTACT_PATTERNS = [
  /[\w.+-]+@[\w-]+\.[\w.-]+/g, // email
  /(?:https?:\/\/|www\.)\S+/gi, // links
  /\b[\w-]+\.(?:com|lk|net|org|io|me|in|co)(?:\/\S*)?\b/gi, // bare domains
  /(?:\+94|0094|\b0)\s?7\d(?:[\s-]?\d){7}\b/g, // LK mobile 07X XXX XXXX, +94 7X...
  /(?:\+94|0094|\b0)\s?(?:1[1-9]|[2-6]\d|8[1-2]|9[1-9])(?:[\s-]?\d){7}\b/g, // LK landline 011 234 5678
  /\+?\d[\d\s-]{8,}\d/g, // other long phone-like numbers
  /(?<![\w.])@[a-z0-9_.]{3,30}\b/gi, // @handles
  /\b(?:whats\s?app|viber|telegram|imo|fb|facebook|insta(?:gram)?)\s*[:-]?\s*\S+/gi, // "WhatsApp: ..."
];
export function maskContacts(text) {
  let masked = false;
  let out = String(text ?? '');
  for (const re of CONTACT_PATTERNS) {
    out = out.replace(re, () => {
      masked = true;
      return '•••';
    });
  }
  return { text: out, masked };
}

// ---------------------------------------------------------------------------
// 3. Photos: decode, strip ALL metadata (EXIF/GPS), auto-rotate, resize, re-encode as JPEG.
// sharp drops metadata unless .withMetadata() is called — we never call it (risk 11).
// ---------------------------------------------------------------------------
const MAX_PHOTO_BYTES = 6 * 1024 * 1024;
export async function processPhoto(base64) {
  const input = Buffer.from(String(base64), 'base64');
  if (!input.length || input.length > MAX_PHOTO_BYTES) {
    throw new AppError(400, 'PHOTO_INVALID', 'The photo must be an image under 6 MB.');
  }
  try {
    const meta = await sharp(input).metadata();
    if (!['jpeg', 'png', 'webp', 'heif', 'avif'].includes(meta.format)) throw new Error('format');
    return await sharp(input)
      .rotate()
      .resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 80, mozjpeg: true })
      .toBuffer();
  } catch {
    throw new AppError(400, 'PHOTO_INVALID', 'The photo could not be read. Please try another image.');
  }
}

// ---------------------------------------------------------------------------
// 4. Gemini moderation (text + image). Any failure → 'review' (never auto-approve when unsure).
// ---------------------------------------------------------------------------
export async function aiModerate({ userId, kind, type, itemCategory, title, description, photo }) {
  // Admin setting (Section 11.2 #13); default off. A settings read failure keeps the stricter rule.
  const allowSealedFood = (await getSetting('allow_sealed_food', false).catch(() => false)) === true;
  try {
    const r = await generateJson({
      purpose: 'moderation',
      model: getConfig().GEMINI_MODEL_MODERATION,
      systemPrompt: buildSystemPrompt({ categories: PROHIBITED_CATEGORIES, allowSealedFood }),
      userContent: buildUserContent({
        kind,
        type,
        itemCategory,
        title,
        description,
        hasPhoto: Boolean(photo),
      }),
      images: photo ? [{ mimeType: 'image/jpeg', data: photo.toString('base64') }] : [],
      responseSchema: moderationResponseSchema,
      zodSchema: moderationZod,
      userId,
      promptVersion: PROMPT_VERSION,
      timeoutMs: 30_000,
    });
    if (!r.ok) {
      return {
        decision: r.reason === 'safety_block' ? 'reject' : 'review',
        categories: [],
        reason: `ai_${r.reason}`,
      };
    }
    const d = r.data;
    let decision = d.decision;
    if (decision === 'approve' && (d.contains_person_face || d.contains_personal_info)) decision = 'review';
    return {
      decision,
      categories: d.violated_categories.filter((c) => PROHIBITED_CATEGORIES.includes(c)),
      reason: d.reason,
      face: d.contains_person_face,
      personalInfo: d.contains_personal_info,
    };
  } catch (err) {
    if (!(err instanceof AiUnavailableError)) logger.warn({ err: err.message }, 'moderation call failed');
    return { decision: 'review', categories: [], reason: 'ai_unavailable' };
  }
}

// ---------------------------------------------------------------------------
// Match-room messages (Section 11.3): block scam / off-app payment / secret requests; warn (not block)
// when contact details or an address are shared.
// ---------------------------------------------------------------------------
const SCAM_PATTERNS = [
  /send\s+(?:the\s+)?(?:pi|money|cash|payment)\s+(?:first|before|in advance)/i,
  /(?:processing|customs|delivery|registration|clearance)\s+fee/i,
  /(?:pass\s?phrase|seed\s?phrase|secret\s?phrase|recovery\s?phrase|private\s?key|password|pin\s?code|otp)\b/i,
  /(?:advance|upfront)\s+payment/i,
  /(?:bank\s+transfer|deposit\s+to\s+my|western\s+union|money\s?gram|ez\s?cash|frimi)/i,
  /\b(?:pi|crypto|usdt|btc|bitcoin)\b.{0,30}\b(?:send|transfer|pay|wallet\s+address)\b/i,
  /\b(?:send|transfer|pay)\b.{0,30}\b(?:pi|crypto|usdt|btc|bitcoin)\b/i,
  /මුදල්\s*කලින්|ඉස්සර\s*වෙලා\s*සල්ලි|පාස්වර්ඩ්/u,
  /முன்பணம்|கடவுச்சொல்/u,
];
const ADDRESS_HINT =
  /\b(?:no\.?\s*\d+|\d+\s*(?:\/\d+)?\s*,?\s*(?:road|rd|street|st|lane|mawatha|avenue|place|gardens))\b|මාවත|පාර|வீதி|சாலை/iu;

/** @returns {{ blocked: boolean, warn: boolean }} */
export function checkMatchMessage(text) {
  if (SCAM_PATTERNS.some((re) => re.test(text))) return { blocked: true, warn: false };
  const contact = maskContacts(text).masked || ADDRESS_HINT.test(text);
  return { blocked: false, warn: contact };
}
