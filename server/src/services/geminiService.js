import { GoogleGenAI } from '@google/genai';
import { getConfig } from '../config.js';
import { logger } from '../logger.js';
import { db } from '../db.js';
import { getSettings } from './settingsService.js';
import { countCallsToday, logAiCall } from './aiUsageService.js';
import { claudeGenerate, isClaudeModel } from './claudeClient.js';

// The ONLY place that talks to Gemini (Section 16). Everything else calls generateJson()/transcribeAudio().
// generateJson() also serves Claude models (id starts with "claude-"), through claudeClient.js.

export class AiUnavailableError extends Error {
  /** @param {'kill_switch'|'global_cap'|'user_cap'|'user_blocked'|'not_configured'} reason */
  constructor(reason) {
    super(`AI unavailable: ${reason}`);
    this.code = 'AI_UNAVAILABLE';
    this.reason = reason;
  }
}

let client;
/** Test hook: inject a fake client with models.generateContent(). */
export function setGeminiClient(c) {
  client = c;
}
function getClient() {
  if (!client) {
    const { GEMINI_API_KEY } = getConfig();
    if (!GEMINI_API_KEY) throw new AiUnavailableError('not_configured');
    client = new GoogleGenAI({ apiKey: GEMINI_API_KEY });
  }
  return client;
}

/** Kill switch, global daily circuit breaker and per-user daily cap (Sections 8.1, 10.4). */
export async function assertAiAllowed(userId) {
  const settings = await getSettings();
  if (settings.ai_kill_switch === true) throw new AiUnavailableError('kill_switch');
  if ((await countCallsToday()) >= getConfig().GEMINI_DAILY_GLOBAL_CALL_CAP) {
    throw new AiUnavailableError('global_cap');
  }
  if (userId) {
    const { data: user } = await db()
      .from('users')
      .select('ai_blocked, ai_daily_cap')
      .eq('id', userId)
      .maybeSingle();
    if (user?.ai_blocked) throw new AiUnavailableError('user_blocked');
    const cap = user?.ai_daily_cap ?? Number(settings.default_ai_daily_cap_per_user ?? 200);
    if ((await countCallsToday(userId)) >= cap) throw new AiUnavailableError('user_cap');
  }
}

const isRetryable = (err) => {
  const s = err?.status ?? err?.code;
  return (
    s === 429 ||
    (typeof s === 'number' && s >= 500) ||
    err?.name === 'AbortError' ||
    err?.name === 'TimeoutError'
  );
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function callOnce({
  model,
  systemPrompt,
  contents,
  responseSchema,
  meta: metaIn,
  timeoutMs: customTimeout,
  maxOutputTokens,
  noThinking,
}) {
  const started = Date.now();
  // onUsage (optional) receives the call's tokens and estimated cost; it is not logged.
  const { onUsage, ...meta } = metaIn;
  const timeoutMs = customTimeout ?? getConfig().GEMINI_TIMEOUT_MS;
  try {
    if (isClaudeModel(model)) {
      const out = await claudeGenerate({
        model,
        systemPrompt,
        contents,
        responseSchema,
        timeoutMs,
        noThinking,
      });
      const cost = await logAiCall({
        ...meta,
        model,
        input_tokens: out.usage.input,
        output_tokens: out.usage.output,
        total_tokens: (out.usage.input ?? 0) + (out.usage.output ?? 0),
        latency_ms: Date.now() - started,
        success: !out.blocked,
        error_code: out.blocked ? 'safety_block' : null,
      });
      onUsage?.({ input: out.usage.input ?? 0, output: out.usage.output ?? 0, cost: cost ?? 0 });
      return { text: out.text, blocked: out.blocked };
    }
    const res = await getClient().models.generateContent({
      model,
      contents,
      config: {
        systemInstruction: systemPrompt,
        ...(responseSchema
          ? { responseMimeType: 'application/json', responseJsonSchema: responseSchema }
          : {}),
        temperature: 0.6,
        ...(maxOutputTokens ? { maxOutputTokens } : {}),
        abortSignal: AbortSignal.timeout(timeoutMs),
      },
    });
    const usage = res.usageMetadata ?? {};
    const blocked =
      Boolean(res.promptFeedback?.blockReason) || res.candidates?.[0]?.finishReason === 'SAFETY';
    const cost = await logAiCall({
      ...meta,
      model,
      input_tokens: usage.promptTokenCount ?? null,
      output_tokens: usage.candidatesTokenCount ?? null,
      total_tokens: usage.totalTokenCount ?? null,
      latency_ms: Date.now() - started,
      success: !blocked,
      error_code: blocked ? 'safety_block' : null,
    });
    // Usage is returned so callers that keep per-item costs (content studio) don't need a second query.
    onUsage?.({
      input: usage.promptTokenCount ?? 0,
      output: usage.candidatesTokenCount ?? 0,
      cost: cost ?? 0,
    });
    return { text: res.text ?? '', blocked };
  } catch (err) {
    await logAiCall({
      ...meta,
      model,
      latency_ms: Date.now() - started,
      success: false,
      error_code: String(err?.status ?? err?.name ?? 'error').slice(0, 40),
    });
    throw err;
  }
}

/** Retry once on 5xx / 429 / timeout with backoff. */
async function callWithRetry(args) {
  try {
    return await callOnce(args);
  } catch (err) {
    if (!isRetryable(err)) throw err;
    await sleep(800 + Math.random() * 400);
    return callOnce(args);
  }
}

/**
 * Primary model first. If it is overloaded or out of quota (429 / 5xx / timeout) and a fallback
 * model is given, try the fallback once. A 429 skips the same-model retry (quota won't recover in 1 s).
 * Returns the call output plus the model that produced it.
 */
async function callWithFallback(args, fallbackModel) {
  if (!fallbackModel || fallbackModel === args.model) {
    return { ...(await callWithRetry(args)), model: args.model };
  }
  try {
    return { ...(await callOnce(args)), model: args.model };
  } catch (err) {
    if (!isRetryable(err)) throw err;
    if (err?.status !== 429) {
      await sleep(800 + Math.random() * 400);
      try {
        return { ...(await callOnce(args)), model: args.model };
      } catch (err2) {
        if (!isRetryable(err2)) throw err2;
      }
    }
    logger.info(
      { purpose: args.meta.purpose, from: args.model, to: fallbackModel },
      'Gemini fallback model used',
    );
    return { ...(await callOnce({ ...args, model: fallbackModel })), model: fallbackModel };
  }
}

function parseJson(text) {
  const cleaned = String(text)
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```$/, '');
  return JSON.parse(cleaned);
}

/**
 * Structured Gemini call. Never throws for model/JSON problems: returns { ok:false } so callers
 * can use a safe fallback. Throws AiUnavailableError when AI is switched off or capped.
 * @param {{ purpose: string, model: string, systemPrompt: string, userContent: string,
 *   responseSchema: object, zodSchema: import('zod').ZodTypeAny, userId?: string|null,
 *   aiRole?: string|null, promptVersion?: string, timeoutMs?: number, fallbackModel?: string,
 *   images?: { mimeType: string, data: string }[], jobId?: string|null, maxOutputTokens?: number,
 *   onUsage?: (u: { input: number, output: number, cost: number }) => void }} p
 *   images = base64, kept in memory only; onUsage is called once per Gemini call
 * @returns {Promise<{ ok: true, data: any, model: string } | { ok: false, reason: 'safety_block'|'invalid_json'|'error', status?: number|null }>}
 */
export async function generateJson(p) {
  await assertAiAllowed(p.userId);
  const meta = {
    user_id: p.userId ?? null,
    purpose: p.purpose,
    ai_role: p.aiRole ?? null,
    prompt_version: p.promptVersion ?? null,
    // Content-studio jobs tag their calls so the job's real cost can be summed exactly.
    ...(p.jobId ? { job_id: p.jobId } : {}),
    ...(p.onUsage ? { onUsage: p.onUsage } : {}),
  };
  const imageParts = (p.images ?? []).map((img) => ({
    inlineData: { mimeType: img.mimeType, data: img.data },
  }));
  let contents = [{ role: 'user', parts: [{ text: p.userContent }, ...imageParts] }];
  let usedModel = p.model;

  for (let attempt = 0; attempt < 2; attempt++) {
    let out;
    try {
      out = await callWithFallback(
        {
          model: attempt === 0 ? p.model : usedModel,
          systemPrompt: p.systemPrompt,
          contents,
          responseSchema: p.responseSchema,
          meta,
          timeoutMs: p.timeoutMs,
          maxOutputTokens: p.maxOutputTokens,
          noThinking: p.noThinking,
        },
        attempt === 0 ? p.fallbackModel : null,
      );
      usedModel = out.model;
    } catch (err) {
      // The API error message is safe to log (it never contains the key or user content).
      logger.warn(
        {
          purpose: p.purpose,
          model: p.model,
          status: err?.status,
          name: err?.name,
          detail: String(err?.message ?? '').slice(0, 300),
        },
        'Gemini call failed',
      );
      // status lets callers tell a rate limit (429) from other failures (content studio backoff).
      return { ok: false, reason: 'error', status: err?.status ?? null };
    }
    if (out.blocked) return { ok: false, reason: 'safety_block' };
    try {
      return { ok: true, data: p.zodSchema.parse(parseJson(out.text)), model: usedModel };
    } catch {
      // Second attempt: ask the model to fix its JSON.
      contents = [
        ...contents,
        { role: 'model', parts: [{ text: out.text.slice(0, 4000) }] },
        {
          role: 'user',
          parts: [
            {
              text: 'Your last answer was not valid JSON for the required schema. Reply again with ONLY valid JSON matching the schema.',
            },
          ],
        },
      ];
    }
  }
  return { ok: false, reason: 'invalid_json' };
}

/**
 * Voice fallback (Section 2, guardrail 5): transcribe short audio, return text only.
 * The audio buffer lives only in memory for this call and is never stored.
 */
export async function transcribeAudio({ audioBase64, mimeType, languageName, userId, onUsage }) {
  await assertAiAllowed(userId);
  const model = getConfig().GEMINI_MODEL_CHAT;
  const meta = {
    user_id: userId,
    purpose: 'transcription',
    ai_role: null,
    prompt_version: 'transcribe.v1',
    ...(onUsage ? { onUsage } : {}),
  };
  try {
    const out = await callWithRetry({
      model,
      systemPrompt: `Transcribe the speech exactly as spoken (expected language: ${languageName}). Output only the transcript text. If there is no speech, output nothing.`,
      contents: [{ role: 'user', parts: [{ inlineData: { mimeType, data: audioBase64 } }] }],
      meta,
    });
    return out.blocked ? '' : out.text.trim().slice(0, 2000);
  } catch {
    return null;
  }
}

/**
 * Text embedding for matching (Section 8.5). Returns a number[] of `dimensions` length, or null on
 * failure (matching then falls back to category + text search). Logged to ai_call_log.
 */
export async function embedText({ text, userId = null, dimensions = 768 }) {
  await assertAiAllowed(userId);
  const model = getConfig().GEMINI_EMBEDDING_MODEL;
  const meta = { user_id: userId, purpose: 'embedding', ai_role: null, prompt_version: null };
  const started = Date.now();
  try {
    const res = await getClient().models.embedContent({
      model,
      contents: String(text).slice(0, 2000),
      config: {
        outputDimensionality: dimensions,
        abortSignal: AbortSignal.timeout(getConfig().GEMINI_TIMEOUT_MS),
      },
    });
    const values = res.embeddings?.[0]?.values;
    const ok = Array.isArray(values) && values.length === dimensions;
    await logAiCall({
      ...meta,
      model,
      latency_ms: Date.now() - started,
      success: ok,
      error_code: ok ? null : 'bad_dimensions',
    });
    return ok ? values : null;
  } catch (err) {
    await logAiCall({
      ...meta,
      model,
      latency_ms: Date.now() - started,
      success: false,
      error_code: String(err?.status ?? err?.name ?? 'error').slice(0, 40),
    });
    logger.warn(
      { status: err?.status, detail: String(err?.message ?? '').slice(0, 200) },
      'Gemini embedding failed',
    );
    return null;
  }
}
