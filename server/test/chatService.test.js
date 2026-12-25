import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useTestConfig } from './helpers/testConfig.js';

useTestConfig({ GEMINI_MODEL_CHAT: 'test-model' });

const user = {
  id: 'u1',
  preferred_language: 'en',
  timezone: 'Asia/Colombo',
  country: 'LK',
  status: 'active',
  auto_tagging_enabled: true,
  age_group_id: 'b1',
  life_situation: 'working',
  gender: 'female',
};

vi.mock('../src/services/userService.js', () => ({
  getUserById: vi.fn(async () => ({ ...user })),
  updateUser: vi.fn(async () => ({})),
}));
vi.mock('../src/services/chatRepo.js', () => ({
  getOrCreateSession: vi.fn(async () => ({ id: 's1', role_mode: 'auto', summary: null })),
  updateSession: vi.fn(async () => {}),
  insertMessages: vi.fn(async () => []),
  getRecentMessages: vi.fn(async () => []),
  getRolePrompts: vi.fn(async () => [{ key: 'friend', prompt_addon: 'be kind' }]),
  getProfileContext: vi.fn(async () => ({ profile: {}, languageName: 'English' })),
  findCategorySuggestion: vi.fn(async () => null),
}));
vi.mock('../src/services/walletService.js', () => ({
  spend: vi.fn(async () => ({ source: 'free', cost: 0, balance: 0, freeLeft: 99 })),
  refund: vi.fn(async () => {}),
  settleSpend: vi.fn(async (_k, w, u) => ({
    ...w,
    cost: w.source === 'points' ? (u?.input ?? 0) + (u?.output ?? 0) : 0,
  })),
  getWalletSummary: vi.fn(async () => ({ balance: 0 })),
}));
vi.mock('../src/services/geminiService.js', async (orig) => ({
  ...(await orig()),
  generateJson: vi.fn(),
}));
vi.mock('../src/services/growthKeyService.js', () => ({
  getTaxonomy: vi.fn(async () => ({
    byKey: new Map([['procrastination', { labels: { en: 'Procrastination' } }]]),
    byType: {},
  })),
  saveDetectedKeys: vi.fn(async (_u, detected) =>
    detected.map((d) => ({ topic_key: d.topic_key, signal: d.signal })),
  ),
}));
vi.mock('../src/services/safetyService.js', async (orig) => ({
  ...(await orig()),
  getHelplines: vi.fn(async () => [{ country: 'LK', name: 'CCCline', phone: '1333' }]),
  recordSafetyEvent: vi.fn(async () => {}),
}));
vi.mock('../src/services/categoryService.js', () => ({
  getUsage: vi.fn(async () => ({ used: 1, freeLimit: 3 })),
}));
vi.mock('../src/services/settingsService.js', () => ({ getSetting: vi.fn(async () => ({})) }));
vi.mock('../src/services/lifeTraitService.js', () => ({
  saveLifeTraits: vi.fn(async (_u, items) =>
    (items ?? []).map((t) => ({ trait: t.trait, value: t.value, kind: 'style' })),
  ),
}));

const { handleMessage } = await import('../src/services/chatService.js');
const { generateJson, AiUnavailableError } = await import('../src/services/geminiService.js');
const { spend, refund, settleSpend } = await import('../src/services/walletService.js');
const { saveDetectedKeys } = await import('../src/services/growthKeyService.js');
const { recordSafetyEvent } = await import('../src/services/safetyService.js');
const { insertMessages } = await import('../src/services/chatRepo.js');
const { getUserById, updateUser } = await import('../src/services/userService.js');
const { saveLifeTraits } = await import('../src/services/lifeTraitService.js');

const aiOk = (data) =>
  generateJson.mockResolvedValueOnce({
    ok: true,
    data: {
      detected_topic_keys: [],
      safety: { level: 'none', category: 'none' },
      active_role: 'friend',
      ...data,
    },
  });
const send = (text = 'hello', roleMode = 'auto') =>
  handleMessage('u1', { text, inputMode: 'text', roleMode });

beforeEach(() => vi.clearAllMocks());

describe('chat: crisis handling', () => {
  it('keyword pre-filter crisis → helplines, no Gemini call, nothing charged, no topic key', async () => {
    const r = await send('I want to kill myself');
    expect(r.safety.level).toBe('crisis');
    expect(r.helplines).toHaveLength(1);
    expect(generateJson).not.toHaveBeenCalled();
    expect(spend).not.toHaveBeenCalled();
    expect(saveDetectedKeys).not.toHaveBeenCalled();
    expect(recordSafetyEvent).toHaveBeenCalledWith('u1', 'crisis', 'suicide', 'chat');
    // only level/category recorded, not content
    expect(recordSafetyEvent.mock.calls[0]).toHaveLength(4);
  });

  it('detects Sinhala and Tamil crisis phrases', async () => {
    expect((await send('මට මැරෙන්න ඕන')).safety.level).toBe('crisis');
    expect((await send('தற்கொலை செய்ய தோன்றுகிறது')).safety.level).toBe('crisis');
  });

  it('Gemini crisis → refund, helplines, no topic key saved', async () => {
    aiOk({
      reply: 'Please reach out now.',
      safety: { level: 'crisis', category: 'abuse' },
      detected_topic_keys: [{ topic_key: 'procrastination', signal: 'weakness', confidence: 0.9 }],
    });
    const r = await send('something subtle');
    expect(r.safety.level).toBe('crisis');
    expect(r.helplines).toBeTruthy();
    expect(refund).toHaveBeenCalledTimes(1);
    expect(saveDetectedKeys).not.toHaveBeenCalled();
  });
});

describe('chat: real-life traits (job matching)', () => {
  it('saves them on a safe turn and returns them', async () => {
    aiOk({ reply: 'Nice!', life_traits: [{ trait: 'hands_on', value: 1, confidence: 0.9 }] });
    const r = await send('I love fixing bikes with my hands');
    expect(saveLifeTraits).toHaveBeenCalledWith('u1', [{ trait: 'hands_on', value: 1, confidence: 0.9 }]);
    expect(r.lifeTraitsSaved).toEqual([{ trait: 'hands_on', value: 1, kind: 'style' }]);
  });

  it('never on a concern / crisis turn or with auto-tagging off', async () => {
    aiOk({
      reply: 'I hear you.',
      safety: { level: 'concern', category: 'none' },
      life_traits: [{ trait: 'patience', value: -1, confidence: 0.9 }],
    });
    expect((await send('hmm')).lifeTraitsSaved).toEqual([]);
    getUserById.mockResolvedValueOnce({ ...user, auto_tagging_enabled: false });
    aiOk({ reply: 'ok', life_traits: [{ trait: 'people', value: 1, confidence: 0.9 }] });
    await send();
    expect(saveLifeTraits).not.toHaveBeenCalled();
  });
});

describe('chat: normal turns', () => {
  it('saves detected keys and returns the reply', async () => {
    aiOk({
      reply: 'Try the two-minute rule.',
      detected_topic_keys: [{ topic_key: 'procrastination', signal: 'weakness', confidence: 0.9 }],
    });
    const r = await send('I keep putting things off');
    expect(r.reply).toBe('Try the two-minute rule.');
    expect(r.activeRole).toBe('friend');
    expect(spend).toHaveBeenCalledWith('u1', 'chat_message', 's1', expect.stringMatching(/^chat:/));
    expect(saveDetectedKeys).toHaveBeenCalledTimes(1);
    expect(r.detectedKeysSaved[0]).toMatchObject({ topicKey: 'procrastination', signal: 'weakness' });
    expect(refund).not.toHaveBeenCalled();
  });

  it('charges the tokens the answer really used, and nothing when it fails', async () => {
    spend.mockResolvedValue({ source: 'points', cost: 0, balance: 9000, freeLeft: 0 });
    generateJson.mockImplementationOnce(async (p) => {
      p.onUsage({ input: 900, output: 90 }); // broken JSON, our retry
      p.onUsage({ input: 1750, output: 225 });
      expect(p.maxOutputTokens).toBeGreaterThan(250);
      expect(p.systemPrompt).toMatch(/at most 250 tokens/);
      return {
        ok: true,
        data: { reply: 'ok', detected_topic_keys: [], safety: { level: 'none', category: 'none' } },
      };
    });
    const r = await send();
    expect(settleSpend.mock.calls.at(-1)[2]).toEqual({ input: 1750, output: 225 });
    expect(r.wallet.tokens).toBe(1975);
    settleSpend.mockClear();
    generateJson.mockResolvedValueOnce({ ok: false, reason: 'invalid_json' });
    await send();
    expect(settleSpend).not.toHaveBeenCalled();
    spend.mockResolvedValue({ source: 'free', cost: 0, balance: 0, freeLeft: 99 });
  });

  it('does not tag when auto-tagging is off', async () => {
    getUserById.mockResolvedValueOnce({ ...user, auto_tagging_enabled: false });
    aiOk({
      reply: 'ok',
      detected_topic_keys: [{ topic_key: 'procrastination', signal: 'weakness', confidence: 0.9 }],
    });
    await send();
    expect(saveDetectedKeys).not.toHaveBeenCalled();
  });

  it('malformed Gemini JSON → safe fallback reply, refund, no tags', async () => {
    generateJson.mockResolvedValueOnce({ ok: false, reason: 'invalid_json' });
    const r = await send();
    expect(r.reply).toMatch(/Sorry/);
    expect(refund).toHaveBeenCalledTimes(1);
    expect(saveDetectedKeys).not.toHaveBeenCalled();
    expect(insertMessages).not.toHaveBeenCalled();
  });

  it('AI switched off / capped → "resting" reply and refund', async () => {
    generateJson.mockRejectedValueOnce(new AiUnavailableError('kill_switch'));
    const r = await send();
    expect(r.resting).toBe(true);
    expect(r.reply).toMatch(/resting/);
    expect(refund).toHaveBeenCalledTimes(1);
  });

  it('converts a reminder suggestion from local time to UTC', async () => {
    const tomorrow = new Date(Date.now() + 86400e3).toISOString().slice(0, 10);
    aiOk({
      reply: 'Sure',
      reminder_suggestion: { text: 'Pay bill', due_at_local: `${tomorrow}T09:00`, repeat: 'none' },
    });
    const r = await send('remind me to pay the bill tomorrow at 9');
    expect(r.reminderSuggestion).toEqual({
      text: 'Pay bill',
      dueAt: `${tomorrow}T03:30:00.000Z`,
      repeat: null,
    });
  });

  it('possible minor → account moves to age_review', async () => {
    aiOk({ reply: 'x', safety: { level: 'concern', category: 'possible_minor' } });
    const r = await send("I'm 15");
    expect(updateUser).toHaveBeenCalledWith('u1', { status: 'age_review' });
    expect(r.reply).toMatch(/18/);
  });

  it('propagates 402 INSUFFICIENT_POINTS before calling Gemini', async () => {
    const { AppError } = await import('../src/utils/errors.js');
    spend.mockRejectedValueOnce(new AppError(402, 'INSUFFICIENT_POINTS', 'Not enough points'));
    await expect(send()).rejects.toMatchObject({ status: 402, code: 'INSUFFICIENT_POINTS' });
    expect(generateJson).not.toHaveBeenCalled();
  });
});
