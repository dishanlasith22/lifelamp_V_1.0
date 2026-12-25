import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useTestConfig } from './helpers/testConfig.js';
import { fakeDb, hasOp } from './helpers/fakeDb.js';

useTestConfig({ GEMINI_MODEL_CHAT: 'chat-model' });

let fake;
vi.mock('../src/db.js', () => ({ db: () => fake.client }));
vi.mock('../src/services/settingsService.js', () => ({ getSetting: vi.fn(async () => 'Grow steadily.') }));
vi.mock('../src/services/userService.js', () => ({
  getUserById: vi.fn(async () => ({ id: 'u1', timezone: 'UTC', country: 'LK', preferred_language: 'si' })),
}));
vi.mock('../src/services/chatRepo.js', () => ({
  getProfileContext: vi.fn(async () => ({
    profile: { ageBand: '23–27', lifeSituation: 'Working', field: 'Engineering', country: 'LK' },
    languageName: 'Sinhala',
  })),
}));
vi.mock('../src/services/walletService.js', () => ({
  spend: vi.fn(async () => ({ source: 'free', balance: 0, freeLeft: 99 })),
  refund: vi.fn(async () => {}),
  settleSpend: vi.fn(async (_k, w, u) => ({
    ...w,
    cost: w.source === 'points' ? (u?.input ?? 0) + (u?.output ?? 0) : 0,
  })),
}));
vi.mock('../src/services/safetyService.js', () => ({
  preFilter: vi.fn((t) =>
    /kill myself/.test(t) ? { level: 'crisis', category: 'suicide' } : { level: 'none' },
  ),
  getHelplines: vi.fn(async () => [{ name: 'CCCline', phone: '1333' }]),
  recordSafetyEvent: vi.fn(async () => {}),
}));
vi.mock('../src/services/geminiService.js', () => ({
  generateJson: vi.fn(),
  AiUnavailableError: class extends Error {},
}));

const svc = await import('../src/services/planService.js');
const { generateJson } = await import('../src/services/geminiService.js');
const { spend, refund } = await import('../src/services/walletService.js');
const { recordSafetyEvent } = await import('../src/services/safetyService.js');

let node;
let rpcCalls;
function setup() {
  rpcCalls = [];
  fake = fakeDb({
    tables: {
      user_plan_nodes: (ops) => {
        if (hasOp(ops, 'update')) {
          if (!node.personalized_text)
            node.personalized_text = ops.find((o) => o[0] === 'update')[1].personalized_text;
          return { data: null };
        }
        return { data: { ...node } };
      },
      user_growth_keys: () => ({
        data: [
          { signal: 'interest', taxonomy_topics: { labels: { en: 'Cooking' }, sensitive: false } },
          { signal: 'goal', taxonomy_topics: { labels: { en: 'Retirement planning' }, sensitive: true } },
        ],
      }),
      dimensions: () => ({ data: [{ key: 'skills', labels: { en: 'Skills' } }] }),
      weekly_reflections: () => ({ data: null }),
    },
    rpc: {
      submit_reflection: (args) => (rpcCalls.push(args), { data: { points_awarded: 2, nodes_activated: 0 } }),
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  node = {
    id: 'n1',
    personalized_text: null,
    plan_template_nodes: {
      dimension_key: 'skills',
      title: { en: 'Manage your time' },
      description: { en: 'Plan tomorrow.' },
    },
  };
  setup();
});

describe('personalizeNode', () => {
  it('returns cached text with zero Gemini calls and no charge', async () => {
    node.personalized_text = 'Cached';
    expect(await svc.personalizeNode('u1', 'n1')).toEqual({ personalizedText: 'Cached', cached: true });
    expect(generateJson).not.toHaveBeenCalled();
    expect(spend).not.toHaveBeenCalled();
  });

  it('generates once, charges like a chat message, never sends sensitive interests, caches the text', async () => {
    generateJson.mockResolvedValue({
      ok: true,
      data: { intro: 'Why it matters.', steps: ['Plan at 8pm', 'Pick 3 tasks'] },
    });
    const r = await svc.personalizeNode('u1', 'n1');
    expect(r.personalizedText).toBe('Why it matters.\n\n- Plan at 8pm\n- Pick 3 tasks');
    expect(spend).toHaveBeenCalledWith('u1', 'chat_message', 'n1', 'plan:n1');
    const call = generateJson.mock.calls[0][0];
    expect(call).toMatchObject({ purpose: 'plan', model: 'chat-model' });
    expect(call.userContent).toContain('Cooking');
    expect(call.userContent).not.toContain('Retirement');
    expect(call.systemPrompt).toContain('Sinhala');
    expect(call.systemPrompt).toContain('Grow steadily.');
    expect(node.personalized_text).toBe(r.personalizedText);
  });

  it('refunds on a failed or invalid Gemini response', async () => {
    generateJson.mockResolvedValue({ ok: false, reason: 'invalid_json' });
    await expect(svc.personalizeNode('u1', 'n1')).rejects.toMatchObject({ code: 'AI_FAILED' });
    expect(refund).toHaveBeenCalledWith('plan:n1');
    expect(node.personalized_text).toBeNull();
  });
});

describe('weekly reflection', () => {
  it('rotates between two sets of three dimensions week by week', () => {
    expect(svc.reflectionDimensions('2024-01-01')).toEqual(['language', 'thinking', 'attitude']);
    expect(svc.reflectionDimensions('2024-01-08')).toEqual(['knowledge', 'skills', 'values']);
    expect(svc.reflectionDimensions('2024-01-15')).toEqual(['language', 'thinking', 'attitude']);
  });

  it("keeps only this week's dimensions, masks PII, stores the question text", async () => {
    const dims = svc.reflectionDimensions((await svc.getCurrentReflection('u1')).weekStart);
    await svc.submitReflection('u1', [
      { dimension: dims[0], answer: 'Called 0771234567 to plan' },
      { dimension: dims[0] === 'language' ? 'values' : 'language', answer: 'not this week' },
    ]);
    const answers = rpcCalls[0].p_answers;
    expect(answers).toHaveLength(1);
    expect(answers[0]).toMatchObject({ dimension_key: dims[0], question: svc.REFLECTION_QUESTIONS[dims[0]] });
    expect(answers[0].answer).not.toContain('0771234567');
  });

  it('rejects all-empty answers and shows helplines on crisis words (no content in the safety event)', async () => {
    const [d] = svc.reflectionDimensions((await svc.getCurrentReflection('u1')).weekStart);
    await expect(svc.submitReflection('u1', [{ dimension: d, answer: '   ' }])).rejects.toMatchObject({
      code: 'REFLECTION_EMPTY',
    });
    const r = await svc.submitReflection('u1', [{ dimension: d, answer: 'I want to kill myself' }]);
    expect(r.crisis.helplines[0].phone).toBe('1333');
    expect(recordSafetyEvent).toHaveBeenCalledWith('u1', 'crisis', 'suicide', 'reflection');
  });
});
