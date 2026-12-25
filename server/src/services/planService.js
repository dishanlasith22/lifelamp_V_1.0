import { db } from '../db.js';
import { getConfig } from '../config.js';
import { AppError, fromDbError, unwrap } from '../utils/errors.js';
import { maskPii } from '../utils/pii.js';
import { weekStartLocal } from '../utils/time.js';
import { getUserById } from './userService.js';
import { getSetting } from './settingsService.js';
import { spend, settleSpend, refund } from './walletService.js';
import { generateJson, AiUnavailableError } from './geminiService.js';
import { getProfileContext } from './chatRepo.js';
import { preFilter, getHelplines, recordSafetyEvent } from './safetyService.js';
import { DIMENSIONS } from './schemas/article.js';
import { planPersonalizeResponseSchema, planPersonalizeZod } from './schemas/planPersonalize.js';
import { buildSystemPrompt, buildUserContent, PROMPT_VERSION } from './prompts/planPersonalize.v1.js';

async function requireUser(userId) {
  const user = await getUserById(userId);
  if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Sign in required');
  return user;
}

const rpc = async (fn, args) => {
  const { data, error } = await db().rpc(fn, args);
  if (error) throw fromDbError(error);
  return data;
};

/** Plan page data (Objective 4). Zero AI calls: personalization is cached per node. */
export async function getPlan(userId) {
  const user = await requireUser(userId);
  const weekStart = weekStartLocal(user.timezone);
  const p = await rpc('get_user_plan', { p_user_id: userId, p_week_start: weekStart });
  return {
    hasTemplate: p.has_template,
    weekStart,
    reflectionSubmitted: p.reflection_submitted,
    nodes: p.nodes.map((n) => ({
      id: n.id,
      dimension: n.dimension_key,
      stage: n.stage,
      title: n.title,
      description: n.description,
      sortOrder: n.sort_order,
      parentId: n.parent_id,
      status: n.status,
      personalizedText: n.personalized_text,
      completedAt: n.completed_at,
      currentTemplate: n.current_template,
      topics: n.topics.map((t) => ({ topicKey: t.topic_key, labels: t.labels, done: t.done })),
    })),
    dimensions: p.dimensions.map((d) => ({
      key: d.key,
      labels: d.labels,
      points: d.points,
      level: d.level,
      levelLabels: d.level_labels,
      levelDescription: d.level_description,
      progress: d.progress,
      nextLevel: d.next_level,
    })),
  };
}

export async function setNodeStatus(userId, nodeId, status) {
  const r = await rpc('set_plan_node_status', { p_user_id: userId, p_node_id: nodeId, p_status: status });
  return { status: r.status, pointsAwarded: r.points_awarded };
}

// ---------------------------------------------------------------------------
// Personalization: generated once per node, cached on user_plan_nodes (never regenerate the plan).
// Costs like one chat message (free weekly allowance first, then points).
// ---------------------------------------------------------------------------
export async function personalizeNode(userId, nodeId) {
  const user = await requireUser(userId);
  const node = unwrap(
    await db()
      .from('user_plan_nodes')
      .select('id, personalized_text, plan_template_nodes(dimension_key, title, description)')
      .eq('id', nodeId)
      .eq('user_id', userId)
      .maybeSingle(),
  );
  if (!node) throw new AppError(404, 'PLAN_NODE_NOT_FOUND', 'Plan step not found');
  if (node.personalized_text) return { personalizedText: node.personalized_text, cached: true };

  const tn = node.plan_template_nodes;
  const spendKey = `plan:${nodeId}`; // idempotent: double taps are charged once
  const wallet = await spend(userId, 'chat_message', nodeId, spendKey);
  let result;
  let usage = null;
  try {
    const [ctx, lifetimeInstructions, interests, dims] = await Promise.all([
      getProfileContext(user),
      getSetting('lifetime_instructions', ''),
      interestLabels(userId),
      db().from('dimensions').select('key, labels'),
    ]);
    const dim = (dims.data ?? []).find((d) => d.key === tn.dimension_key);
    result = await generateJson({
      purpose: 'plan',
      model: getConfig().GEMINI_MODEL_CHAT,
      systemPrompt: buildSystemPrompt({ lifetimeInstructions, languageName: ctx.languageName }),
      userContent: buildUserContent({
        profile: ctx.profile,
        dimensionLabel: dim?.labels?.en ?? tn.dimension_key,
        title: tn.title?.en ?? '',
        description: tn.description?.en ?? '',
        interests,
      }),
      responseSchema: planPersonalizeResponseSchema,
      zodSchema: planPersonalizeZod,
      userId,
      promptVersion: PROMPT_VERSION,
      timeoutMs: 30_000,
      onUsage: (u) => {
        usage = u;
      },
    });
  } catch (err) {
    await refund(spendKey);
    if (err instanceof AiUnavailableError)
      throw new AppError(503, 'AI_RESTING', 'LifeLamp is resting. Try again later.');
    throw err;
  }
  if (!result.ok) {
    await refund(spendKey);
    throw new AppError(502, 'AI_FAILED', "Couldn't personalize this step right now. Please try again.");
  }
  const { intro, steps } = result.data;
  const text = steps.length ? `${intro}\n\n${steps.map((s) => `- ${s}`).join('\n')}` : intro;
  // Only the first successful write is kept (two parallel taps never overwrite each other).
  unwrap(
    await db()
      .from('user_plan_nodes')
      .update({ personalized_text: text, personalized_at: new Date().toISOString() })
      .eq('id', nodeId)
      .is('personalized_text', null),
  );
  const saved = unwrap(
    await db().from('user_plan_nodes').select('personalized_text').eq('id', nodeId).single(),
  );
  return {
    personalizedText: saved.personalized_text,
    cached: false,
    wallet: await settleSpend(spendKey, wallet, usage),
  };
}

/**
 * The user's interests/goals as plain labels (max 8). DECISION: weakness keys and sensitive topics
 * are NOT sent: less personal data, and the step text doesn't need them.
 */
async function interestLabels(userId) {
  const rows = unwrap(
    await db()
      .from('user_growth_keys')
      .select('signal, taxonomy_topics(labels, sensitive)')
      .eq('user_id', userId)
      .eq('muted', false)
      .is('deleted_at', null)
      .in('signal', ['interest', 'goal'])
      .order('strength', { ascending: false })
      .limit(8),
  );
  return rows
    .filter((r) => !r.taxonomy_topics?.sensitive)
    .map((r) => r.taxonomy_topics?.labels?.en)
    .filter(Boolean);
}

// ---------------------------------------------------------------------------
// Weekly reflection: 3 short questions, one per rotating dimension (two fixed sets that alternate).
// ---------------------------------------------------------------------------
export const REFLECTION_QUESTIONS = {
  language: 'When did you explain something clearly or really listen to someone this week?',
  thinking: 'What is one decision you thought through carefully this week?',
  attitude: 'How did you handle a difficult moment this week?',
  knowledge: 'What is one new thing you learned this week?',
  skills: 'What did you practise or get better at this week?',
  values: 'When did you keep your word or help someone this week?',
};

export function reflectionDimensions(weekStart) {
  const weeks = Math.round(
    (Date.parse(`${weekStart}T00:00:00Z`) - Date.parse('2024-01-01T00:00:00Z')) / (7 * 864e5),
  );
  return weeks % 2 === 0 ? DIMENSIONS.slice(0, 3) : DIMENSIONS.slice(3, 6);
}

export async function getCurrentReflection(userId) {
  const user = await requireUser(userId);
  const weekStart = weekStartLocal(user.timezone);
  const existing = unwrap(
    await db()
      .from('weekly_reflections')
      .select('answers')
      .eq('user_id', userId)
      .eq('week_start', weekStart)
      .maybeSingle(),
  );
  return {
    weekStart,
    dimensions: reflectionDimensions(weekStart),
    submitted: Boolean(existing),
    answers: existing?.answers?.map((a) => ({ dimension: a.dimension_key, answer: a.answer })) ?? null,
  };
}

/** Saves this week's answers (no AI call). Crisis words → helplines shown, minimal safety event. */
export async function submitReflection(userId, answers) {
  const user = await requireUser(userId);
  const weekStart = weekStartLocal(user.timezone);
  const allowed = new Set(reflectionDimensions(weekStart));
  const clean = answers
    .filter((a) => allowed.has(a.dimension))
    .map((a) => ({
      dimension_key: a.dimension,
      question: REFLECTION_QUESTIONS[a.dimension],
      answer: maskPii(a.answer.trim()),
    }));
  if (!clean.some((a) => a.answer))
    throw new AppError(400, 'REFLECTION_EMPTY', 'Answer at least one question');

  const pre = preFilter(clean.map((a) => a.answer).join('\n'));
  const r = await rpc('submit_reflection', { p_user_id: userId, p_week_start: weekStart, p_answers: clean });
  let crisis = null;
  if (pre.level === 'crisis') {
    await recordSafetyEvent(userId, 'crisis', pre.category, 'reflection');
    crisis = { category: pre.category, helplines: await getHelplines(user.country) };
  }
  return { pointsAwarded: r.points_awarded, nodesActivated: r.nodes_activated, crisis };
}
