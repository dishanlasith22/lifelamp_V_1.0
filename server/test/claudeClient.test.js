import { describe, it, expect, vi, beforeEach } from 'vitest';
import { z } from 'zod';
import { useTestConfig } from './helpers/testConfig.js';
import { loadConfig } from '../src/config.js';

useTestConfig({ GEMINI_DAILY_GLOBAL_CALL_CAP: '100', ANTHROPIC_API_KEY: 'test-key' });

vi.mock('../src/services/settingsService.js', () => ({
  getSettings: vi.fn(async () => ({ ai_kill_switch: false, default_ai_daily_cap_per_user: 50 })),
}));
vi.mock('../src/services/aiUsageService.js', () => ({
  logAiCall: vi.fn(async () => 0.0001),
  countCallsToday: vi.fn(async () => 0),
}));
vi.mock('../src/db.js', () => ({
  db: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: { ai_blocked: false, ai_daily_cap: null } }) }),
      }),
    }),
  }),
}));

const { generateJson, setGeminiClient } = await import('../src/services/geminiService.js');
const { setClaudeClient, toClaudeSchema } = await import('../src/services/claudeClient.js');
const { logAiCall } = await import('../src/services/aiUsageService.js');

const msg = (text, stop = 'end_turn') => ({
  content: [{ type: 'text', text }],
  stop_reason: stop,
  usage: { input_tokens: 300, output_tokens: 900 },
});
const args = {
  purpose: 'article',
  model: 'claude-haiku-5-5',
  systemPrompt: 'sys',
  userContent: 'write',
  responseSchema: {
    type: 'object',
    properties: { a: { type: 'integer', minimum: 1 }, list: { type: 'array', maxItems: 3, minItems: 2 } },
    required: ['a'],
  },
  zodSchema: z.object({ a: z.number() }),
};

beforeEach(() => vi.clearAllMocks());

describe('Claude models in generateJson', () => {
  it('routes claude-* models to Claude (never Gemini) and logs tokens', async () => {
    const gemini = vi.fn();
    setGeminiClient({ models: { generateContent: gemini } });
    const create = vi.fn(async () => msg('{"a":1}'));
    setClaudeClient({ messages: { create } });
    const onUsage = vi.fn();

    expect(await generateJson({ ...args, onUsage })).toEqual({
      ok: true,
      data: { a: 1 },
      model: 'claude-haiku-5-5',
    });
    expect(gemini).not.toHaveBeenCalled();
    const body = create.mock.calls[0][0];
    expect(body.model).toBe('claude-haiku-5-5');
    expect(body.system).toBe('sys');
    expect(body.messages).toEqual([{ role: 'user', content: [{ type: 'text', text: 'write' }] }]);
    expect(body.output_config.format.type).toBe('json_schema');
    expect(body.output_config.format.schema.additionalProperties).toBe(false);
    expect(logAiCall).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'claude-haiku-5-5',
        input_tokens: 300,
        output_tokens: 900,
        success: true,
      }),
    );
    expect(onUsage).toHaveBeenCalledWith({ input: 300, output: 900, cost: 0.0001 });
  });

  it('treats a refusal like a safety block', async () => {
    setClaudeClient({ messages: { create: vi.fn(async () => msg('', 'refusal')) } });
    expect(await generateJson(args)).toEqual({ ok: false, reason: 'safety_block' });
  });

  it('reports the HTTP status of a failed call (529 overloaded) after one retry', async () => {
    const err = Object.assign(new Error('overloaded'), { status: 529 });
    const create = vi.fn(async () => {
      throw err;
    });
    setClaudeClient({ messages: { create } });
    expect(await generateJson(args)).toEqual({ ok: false, reason: 'error', status: 529 });
    expect(create).toHaveBeenCalledTimes(2);
  });
});

describe('toClaudeSchema', () => {
  it('drops unsupported limits and closes objects', () => {
    expect(toClaudeSchema(args.responseSchema)).toEqual({
      type: 'object',
      properties: { a: { type: 'integer' }, list: { type: 'array' } },
      required: ['a'],
      additionalProperties: false,
    });
  });
});

describe('article model config', () => {
  const base = {
    APP_BASE_URL: 'http://x',
    JWT_SECRET: 'x'.repeat(32),
    SUPABASE_URL: 'http://s.co',
    SUPABASE_SERVICE_ROLE_KEY: 'k',
  };
  it('uses Claude Haiku 5.5 when a key is set', () => {
    const c = loadConfig({ ...base, ANTHROPIC_API_KEY: 'k', GEMINI_MODEL_ARTICLE: 'g' });
    expect(c.articleModel).toBe('claude-haiku-5-5');
    expect(c.claudeStudioModels).toEqual(['claude-haiku-5-5', 'claude-sonnet-5-5']);
  });
  it('falls back to the Gemini article model without a key', () => {
    const c = loadConfig({ ...base, GEMINI_MODEL_ARTICLE: 'g' });
    expect(c.articleModel).toBe('g');
    expect(c.claudeStudioModels).toEqual([]);
  });
});
