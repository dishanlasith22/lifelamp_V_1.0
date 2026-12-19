import { randomUUID } from 'node:crypto';
import { getConfig } from '../config.js';
import { logger } from '../logger.js';
import { AppError } from '../utils/errors.js';
import { maskPii } from '../utils/pii.js';
import { nowLocalString, zonedLocalToUtc } from '../utils/time.js';
import { AiUnavailableError, generateJson } from './geminiService.js';
import { companionResponseSchema, companionZod, ROLE_KEYS } from './schemas/companionChat.js';
import { buildSystemPrompt, buildUserContent, PROMPT_VERSION } from './prompts/companionChat.v1.js';
import {
  crisisReply,
  fallbackReply,
  getHelplines,
  minorReply,
  preFilter,
  recordSafetyEvent,
  restingReply,
} from './safetyService.js';
import { getWalletSummary, refund, spend } from './walletService.js';
import { getTaxonomy, saveDetectedKeys } from './growthKeyService.js';
import { saveLifeTraits } from './lifeTraitService.js';
import { getUsage } from './categoryService.js';
import { getSetting } from './settingsService.js';
import { getUserById, updateUser } from './userService.js';
import * as repo from './chatRepo.js';

/**
 * One companion chat turn (Objective 2): exactly one Gemini call per message, which returns the reply,
 * topic keys, safety, optional reminder / physical-need suggestions and the active role.
 * @param {string} userId
 * @param {{ text: string, inputMode: 'text'|'voice', roleMode: string }} input
 */
export async function handleMessage(userId, { text, inputMode, roleMode }) {
  const user = await getUserById(userId);
  if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Sign in required');
  const lang = user.preferred_language;
  const clean = maskPii(text);
  const session = await repo.getOrCreateSession(userId, roleMode);
  if (session.role_mode !== roleMode) await repo.updateSession(session.id, { role_mode: roleMode });

  const saveTurn = async (reply, { aiRole = null, safetyLevel = 'none' } = {}) => {
    await repo.insertMessages([
      {
        session_id: session.id,
        role: 'user',
        content: clean,
        input_mode: inputMode,
        safety_level: safetyLevel,
      },
      {
        session_id: session.id,
        role: 'assistant',
        content: reply,
        ai_role: aiRole,
        safety_level: safetyLevel,
      },
    ]);
  };

  // --- Layer 1 safety: crisis wins, before any charge or AI call (Section 12) ---
  const pre = preFilter(text);
  if (pre.level === 'crisis') {
    return crisisResult(userId, user, session, saveTurn, pre.category, crisisReply(lang), null);
  }

  // --- Spend (free allowance first, then points). Throws 402 INSUFFICIENT_POINTS. ---
  const spendKey = `chat:${randomUUID()}`;
  const wallet = await spend(userId, 'chat_message', session.id, spendKey);

  // --- One Gemini call ---
  let result;
  try {
    const [roles, ctx, taxonomy] = await Promise.all([
      repo.getRolePrompts(),
      repo.getProfileContext(user),
      getTaxonomy(),
    ]);
    const history = await repo.getRecentMessages(session.id);
    result = await generateJson({
      purpose: 'chat',
      model: getConfig().GEMINI_MODEL_CHAT,
      systemPrompt: buildSystemPrompt({
        roles,
        roleMode,
        profile: ctx.profile,
        topicsByType: taxonomy.byType,
        nowLocal: nowLocalString(user.timezone),
        languageName: ctx.languageName,
      }),
      userContent: buildUserContent({ summary: session.summary, history, text: clean }),
      responseSchema: companionResponseSchema,
      zodSchema: companionZod,
      userId,
      aiRole: roleMode === 'auto' ? null : roleMode,
      promptVersion: PROMPT_VERSION,
    });
  } catch (err) {
    await refund(spendKey);
    if (err instanceof AiUnavailableError) {
      const reply = restingReply(lang);
      return baseResult({ reply, wallet: await walletAfterRefund(wallet), resting: true });
    }
    throw err;
  }

  // Gemini refused for safety → route to the safety layer, not an error page (Section 8.1).
  if (!result.ok && result.reason === 'safety_block') {
    await refund(spendKey);
    return crisisResult(userId, user, session, saveTurn, 'self_harm', crisisReply(lang), null, 'concern');
  }
  // Malformed / failed → safe fallback, no tags, refund.
  if (!result.ok) {
    await refund(spendKey);
    const reply = fallbackReply(lang);
    return baseResult({ reply, wallet: await walletAfterRefund(wallet) });
  }

  const ai = result.data;
  const activeRole =
    roleMode !== 'auto' ? roleMode : ROLE_KEYS.includes(ai.active_role) ? ai.active_role : 'friend';

  // --- Layer 2 safety ---
  if (ai.safety.level === 'crisis') {
    await refund(spendKey); // crisis messages are never charged
    return crisisResult(userId, user, session, saveTurn, ai.safety.category, ai.reply, activeRole);
  }
  if (ai.safety.category === 'possible_minor') {
    await recordSafetyEvent(userId, 'concern', 'possible_minor', 'chat');
    if (user.status === 'active') await updateUser(userId, { status: 'age_review' });
    const reply = minorReply(lang);
    await saveTurn(reply, { aiRole: activeRole, safetyLevel: 'concern' });
    return baseResult({ reply, activeRole, safety: ai.safety, wallet });
  }
  if (ai.safety.level === 'concern') await recordSafetyEvent(userId, 'concern', ai.safety.category, 'chat');

  // --- Normal turn ---
  await saveTurn(ai.reply, { aiRole: activeRole, safetyLevel: ai.safety.level });
  if (ai.updated_summary)
    await repo.updateSession(session.id, { summary: maskPii(ai.updated_summary).slice(0, 600) });

  let saved = [];
  let lifeSaved = [];
  if (user.auto_tagging_enabled && ai.safety.level === 'none') {
    try {
      saved = await saveDetectedKeys(userId, ai.detected_topic_keys);
    } catch (err) {
      logger.error({ err }, 'saving growth keys failed');
    }
    try {
      lifeSaved = await saveLifeTraits(userId, ai.life_traits);
    } catch (err) {
      logger.error({ err }, 'saving life traits failed');
    }
  }
  const taxonomy = await getTaxonomy();

  return baseResult({
    reply: ai.reply,
    activeRole,
    safety: ai.safety,
    wallet,
    detectedKeysSaved: saved.map((k) => ({
      topicKey: k.topic_key,
      signal: k.signal,
      labels: taxonomy.byKey.get(k.topic_key)?.labels,
    })),
    lifeTraitsSaved: lifeSaved,
    reminderSuggestion: toReminderSuggestion(ai.reminder_suggestion, user.timezone),
    physicalNeed: ai.physical_need ?? null,
    categorySuggestion:
      ai.safety.level === 'none'
        ? await categorySuggestion(
            userId,
            saved.filter((k) => k.signal !== 'weakness').map((k) => k.topic_key),
          )
        : null,
  });
}

function baseResult(r) {
  return {
    reply: r.reply,
    activeRole: r.activeRole ?? null,
    safety: r.safety ?? { level: 'none', category: 'none' },
    helplines: r.helplines ?? null,
    detectedKeysSaved: r.detectedKeysSaved ?? [],
    lifeTraitsSaved: r.lifeTraitsSaved ?? [],
    reminderSuggestion: r.reminderSuggestion ?? null,
    physicalNeed: r.physicalNeed ?? null,
    categorySuggestion: r.categorySuggestion ?? null,
    resting: Boolean(r.resting),
    wallet: { balance: r.wallet?.balance ?? 0, freeLeft: r.wallet?.freeLeft ?? 0 },
  };
}

/** Crisis: helplines card + caring reply; no topic key, no charge, minimal safety_events row. */
async function crisisResult(userId, user, _session, saveTurn, category, reply, activeRole, level = 'crisis') {
  await recordSafetyEvent(userId, level, category, 'chat');
  await saveTurn(reply, { aiRole: activeRole, safetyLevel: 'crisis' });
  const [helplines, w] = await Promise.all([getHelplines(user.country), walletSnapshot(userId)]);
  return baseResult({ reply, activeRole, safety: { level: 'crisis', category }, helplines, wallet: w });
}

async function walletSnapshot(userId) {
  const w = await getWalletSummary(userId);
  return { balance: w.balance, freeLeft: null };
}
async function walletAfterRefund(wallet) {
  return wallet.source === 'free'
    ? { balance: wallet.balance, freeLeft: wallet.freeLeft + 1 }
    : { balance: wallet.balance + wallet.cost, freeLeft: 0 };
}

function toReminderSuggestion(s, timeZone) {
  if (!s) return null;
  const due = zonedLocalToUtc(s.due_at_local, timeZone);
  if (!due || due.getTime() < Date.now() - 60_000) return null;
  return { text: s.text, dueAt: due.toISOString(), repeat: s.repeat === 'none' ? null : s.repeat };
}

async function categorySuggestion(userId, topicKeys) {
  try {
    const s = await repo.findCategorySuggestion(userId, topicKeys);
    if (!s) return null;
    const usage = await getUsage(userId);
    const costs = await getSetting('point_costs', {});
    return {
      ...s,
      freeSlotsLeft: Math.max(0, usage.freeLimit - usage.used),
      weeklyCost: Number(costs?.extra_category_per_week ?? 20),
    };
  } catch (err) {
    logger.error({ err }, 'category suggestion failed');
    return null;
  }
}
