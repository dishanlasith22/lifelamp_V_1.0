import { describe, it, expect, vi, beforeEach } from 'vitest';
import { z } from 'zod';
import { useTestConfig } from './helpers/testConfig.js';

useTestConfig({ GEMINI_DAILY_GLOBAL_CALL_CAP: '100' });

const settings = { ai_kill_switch: false, default_ai_daily_cap_per_user: 50 };
vi.mock('../src/services/settingsService.js', () => ({ getSettings: vi.fn(async () => settings) }));
vi.mock('../src/services/aiUsageService.js', () => ({
  logAiCall: vi.fn(async () => {}),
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

const { generateJson, setGeminiClient, AiUnavailableError } =
  await import('../src/services/geminiService.js');
const { logAiCall, countCallsToday } = await import('../src/services/aiUsageService.js');

const usage = { promptTokenCount: 100, candidatesTokenCount: 20, totalTokenCount: 120 };
const reply = (text) => ({ text, usageMetadata: usage, candidates: [{ finishReason: 'STOP' }] });
const args = {
  purpose: 'chat',
  model: 'm',
  systemPrompt: 's',
  userContent: 'u',
  responseSchema: {},
  zodSchema: z.object({ a: z.number() }),
  userId: 'u1',
};

beforeEach(() => {
  vi.clearAllMocks();
  settings.ai_kill_switch = false;
});

describe('geminiService.generateJson', () => {
  it('returns parsed data and logs tokens for every call', async () => {
    setGeminiClient({ models: { generateContent: vi.fn(async () => reply('{"a":1}')) } });
    expect(await generateJson(args)).toEqual({ ok: true, data: { a: 1 }, model: 'm' });
    expect(logAiCall).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: 'u1',
        purpose: 'chat',
        input_tokens: 100,
        output_tokens: 20,
        success: true,
      }),
    );
  });

  it('retries once on 429 and logs both calls', async () => {
    const gen = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('rate'), { status: 429 }))
      .mockResolvedValueOnce(reply('{"a":2}'));
    setGeminiClient({ models: { generateContent: gen } });
    expect(await generateJson(args)).toEqual({ ok: true, data: { a: 2 }, model: 'm' });
    expect(gen).toHaveBeenCalledTimes(2);
    expect(logAiCall).toHaveBeenCalledTimes(2);
    expect(logAiCall.mock.calls[0][0]).toMatchObject({ success: false, error_code: '429' });
  });

  it('asks the model to fix invalid JSON once, then gives up safely', async () => {
    const gen = vi.fn(async () => reply('not json'));
    setGeminiClient({ models: { generateContent: gen } });
    expect(await generateJson(args)).toEqual({ ok: false, reason: 'invalid_json' });
    expect(gen).toHaveBeenCalledTimes(2);
  });

  it('reports a safety block instead of throwing', async () => {
    setGeminiClient({
      models: {
        generateContent: vi.fn(async () => ({
          text: '',
          usageMetadata: usage,
          candidates: [{ finishReason: 'SAFETY' }],
        })),
      },
    });
    expect(await generateJson(args)).toEqual({ ok: false, reason: 'safety_block' });
  });

  it('kill switch and global cap stop the call before Gemini', async () => {
    const gen = vi.fn();
    setGeminiClient({ models: { generateContent: gen } });
    settings.ai_kill_switch = true;
    await expect(generateJson(args)).rejects.toBeInstanceOf(AiUnavailableError);
    settings.ai_kill_switch = false;
    countCallsToday.mockResolvedValueOnce(100);
    await expect(generateJson(args)).rejects.toMatchObject({ reason: 'global_cap' });
    expect(gen).not.toHaveBeenCalled();
  });

  it('falls back to the fallback model on quota errors (no same-model retry on 429)', async () => {
    const gen = vi.fn(async ({ model }) => {
      if (model === 'm') throw Object.assign(new Error('quota'), { status: 429 });
      return reply('{"a":3}');
    });
    setGeminiClient({ models: { generateContent: gen } });
    expect(await generateJson({ ...args, fallbackModel: 'lite' })).toEqual({
      ok: true,
      data: { a: 3 },
      model: 'lite',
    });
    expect(gen.mock.calls.map((c) => c[0].model)).toEqual(['m', 'lite']);
    expect(logAiCall.mock.calls.map((c) => [c[0].model, c[0].success])).toEqual([
      ['m', false],
      ['lite', true],
    ]);
  });

  it('on 503 retries the primary once, then falls back', async () => {
    const gen = vi.fn(async ({ model }) => {
      if (model === 'm') throw Object.assign(new Error('busy'), { status: 503 });
      return reply('{"a":4}');
    });
    setGeminiClient({ models: { generateContent: gen } });
    expect((await generateJson({ ...args, fallbackModel: 'lite' })).model).toBe('lite');
    expect(gen.mock.calls.map((c) => c[0].model)).toEqual(['m', 'm', 'lite']);
  });
});
