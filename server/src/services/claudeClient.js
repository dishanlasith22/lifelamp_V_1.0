import Anthropic from '@anthropic-ai/sdk';
import { getConfig } from '../config.js';

// Claude (Anthropic) transport for geminiService.generateJson. Only geminiService imports this file,
// so every AI call still goes through one wrapper (logging, caps, kill switch, JSON validation).
// DECISION (Dec 2026, admin): articles are written with Claude Haiku 5.5 by default; Sonnet 5.5 and
// the Gemini models stay selectable in the content studio. Chat, moderation, embeddings stay on Gemini.

/** True when a model id belongs to Claude, so the wrapper routes it here. */
export const isClaudeModel = (model) => /^claude-/.test(String(model ?? ''));

let client;
/** Test hook: inject a fake client with messages.create(). */
export function setClaudeClient(c) {
  client = c;
}
export function claudeConfigured() {
  return Boolean(client) || Boolean(getConfig().ANTHROPIC_API_KEY);
}
function getClient() {
  if (!client) {
    const { ANTHROPIC_API_KEY } = getConfig();
    if (!ANTHROPIC_API_KEY) {
      const err = new Error('ANTHROPIC_API_KEY is not set');
      err.code = 'NOT_CONFIGURED';
      throw err;
    }
    // Retries are done by the wrapper (and the studio worker), so the SDK must not retry on its own:
    // otherwise one slow call could be paid for several times.
    client = new Anthropic({ apiKey: ANTHROPIC_API_KEY, maxRetries: 0 });
  }
  return client;
}

// Structured outputs accept a subset of JSON Schema. Length/count limits are dropped here; zod still
// checks them after the call, so nothing invalid is ever saved.
const DROP = new Set(['minLength', 'maxLength', 'minimum', 'maximum', 'maxItems', 'pattern', 'format']);
export function toClaudeSchema(schema) {
  if (Array.isArray(schema)) return schema.map(toClaudeSchema);
  if (!schema || typeof schema !== 'object') return schema;
  const out = {};
  for (const [k, v] of Object.entries(schema)) {
    if (DROP.has(k)) continue;
    if (k === 'minItems' && v > 1) continue; // only 0 and 1 are supported
    out[k] = k === 'enum' ? v : toClaudeSchema(v);
  }
  if (out.type === 'object' && out.properties) out.additionalProperties = false;
  return out;
}

/** Gemini-style contents ([{role:'user'|'model', parts}]) → Claude messages. */
function toMessages(contents) {
  return contents.map((c) => ({
    role: c.role === 'model' ? 'assistant' : 'user',
    content: c.parts.map((p) =>
      p.inlineData
        ? {
            type: 'image',
            source: { type: 'base64', media_type: p.inlineData.mimeType, data: p.inlineData.data },
          }
        : { type: 'text', text: p.text ?? '' },
    ),
  }));
}

/**
 * One Claude call. Returns the same shape as the Gemini path: text + usage + blocked flag.
 * Throws the SDK error (with a numeric .status) on HTTP failures so the wrapper's retry rules apply.
 */
export async function claudeGenerate({ model, systemPrompt, contents, responseSchema, timeoutMs }) {
  let res;
  try {
    res = await getClient().messages.create(
      {
        model,
        // Long articles (up to ~800 words, si/ta translations) plus thinking need room; non-streaming
        // stays well under the SDK's HTTP timeout at this size.
        max_tokens: 16000,
        system: systemPrompt,
        messages: toMessages(contents),
        output_config: {
          // DECISION: low effort: writing a lesson needs little reasoning, and thinking is billed as output.
          effort: 'low',
          ...(responseSchema
            ? { format: { type: 'json_schema', schema: toClaudeSchema(responseSchema) } }
            : {}),
        },
      },
      { timeout: timeoutMs },
    );
  } catch (err) {
    if (err instanceof Anthropic.APIConnectionTimeoutError) {
      const e = new Error('Claude request timed out');
      e.name = 'TimeoutError';
      throw e;
    }
    throw err; // Anthropic.APIError subclasses carry .status (429, 500, 529 overloaded, ...)
  }
  const text = res.content
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('');
  return {
    text,
    // A refusal is Claude's safety decline: handled like Gemini's safety block.
    blocked: res.stop_reason === 'refusal',
    usage: {
      input: res.usage?.input_tokens ?? null,
      output: res.usage?.output_tokens ?? null,
    },
  };
}
