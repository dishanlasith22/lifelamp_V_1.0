import { describe, it, expect, vi, beforeEach } from 'vitest';
import sharp from 'sharp';
import { useTestConfig } from './helpers/testConfig.js';
import { fakeDb, hasOp } from './helpers/fakeDb.js';

useTestConfig({ GEMINI_MODEL_MODERATION: 'mod-model', GEMINI_MODEL_CHAT: 'chat-model' });

let fake;
vi.mock('../src/db.js', () => ({ db: () => fake.client }));
vi.mock('../src/services/userService.js', () => ({
  getUserById: vi.fn(async () => ({
    id: 'u1',
    country: 'LK',
    region: 'LK-11',
    preferred_language: 'en',
    timezone: 'UTC',
  })),
}));
vi.mock('../src/services/lookupService.js', () => ({
  getRegions: vi.fn(async () => [{ code: 'LK-11', names: { en: 'Colombo' } }]),
}));
vi.mock('../src/services/chatRepo.js', () => ({
  getProfileContext: vi.fn(async () => ({ profile: {}, languageName: 'English' })),
}));
vi.mock('../src/services/walletService.js', () => ({
  spend: vi.fn(async () => ({ source: 'free', balance: 0, freeLeft: 9 })),
  refund: vi.fn(async () => {}),
  settleSpend: vi.fn(async (_k, w, u) => ({
    ...w,
    cost: w.source === 'points' ? (u?.input ?? 0) + (u?.output ?? 0) : 0,
  })),
}));
vi.mock('../src/services/storageService.js', () => ({
  uploadIntentPhoto: vi.fn(async () => 'u1/photo.jpg'),
  signedUrls: vi.fn(async (paths) => new Map(paths.filter(Boolean).map((p) => [p, `https://signed/${p}`]))),
  removePhotos: vi.fn(async () => {}),
}));
vi.mock('../src/services/safetyService.js', () => ({
  preFilter: vi.fn((t) =>
    /kill myself/.test(t) ? { level: 'crisis', category: 'suicide' } : { level: 'none' },
  ),
  getHelplines: vi.fn(async () => [{ name: 'CCCline' }]),
  recordSafetyEvent: vi.fn(async () => {}),
  crisisReply: () => 'caring reply',
}));
vi.mock('../src/services/geminiService.js', () => ({
  generateJson: vi.fn(),
  embedText: vi.fn(async () => Array(768).fill(0.1)),
  AiUnavailableError: class extends Error {},
}));

const svc = await import('../src/services/intentService.js');
const { clearRulesCache } = await import('../src/services/moderationService.js');
const { generateJson, embedText } = await import('../src/services/geminiService.js');
const { uploadIntentPhoto } = await import('../src/services/storageService.js');
const { spend, refund } = await import('../src/services/walletService.js');

let inserted;
let rpcs;
let matchRows;
function setup() {
  inserted = null;
  rpcs = [];
  matchRows = [];
  fake = fakeDb({
    tables: {
      prohibited_rules: () => ({
        data: [
          { category: 'weapons', pattern: 'air gun', language: 'en', action: 'reject' },
          { category: 'data_electronics', pattern: 'phone', language: 'en', action: 'review' },
        ],
      }),
      physical_intents: (ops) => (hasOp(ops, 'update') ? { data: null } : { data: { id: 'i1' } }),
    },
    rpc: {
      assert_can_post_intent: () => ({ data: null }),
      assert_can_match: () => ({ data: null }),
      insert_intent: (args) => {
        rpcs.push(args);
        inserted = {
          id: 'i1',
          country: 'LK',
          region: 'LK-11',
          kind: args.p_kind,
          type: args.p_type,
          item_category: args.p_item_category,
          title: args.p_title,
          description: args.p_description,
          photo_path: args.p_photo_path,
          moderation_status: args.p_moderation_status,
          moderation_reasons: args.p_reasons,
          status: 'open',
        };
        return { data: inserted };
      },
      find_matches: () => ({ data: matchRows }),
    },
  });
}
const approve = {
  ok: true,
  data: {
    decision: 'approve',
    violated_categories: [],
    contains_personal_info: false,
    contains_person_face: false,
    reason: 'ok',
  },
};
const base = {
  kind: 'offer',
  type: 'item',
  itemCategory: 'books',
  title: 'Grade 10 books',
  description: 'Three books',
};

beforeEach(() => {
  vi.clearAllMocks();
  clearRulesCache();
  setup();
});

describe('createIntent moderation pipeline', () => {
  it('keyword reject: no Gemini call, no photo stored, counted as prohibited', async () => {
    const r = await svc.createIntent('u1', { ...base, title: 'Old air gun' });
    expect(r.status).toBe('rejected');
    expect(r.categories).toEqual(['weapons']);
    expect(generateJson).not.toHaveBeenCalled();
    expect(uploadIntentPhoto).not.toHaveBeenCalled();
    expect(rpcs[0]).toMatchObject({
      p_moderation_status: 'rejected',
      p_prohibited: true,
      p_reasons: ['prohibited', 'weapons'],
    });
  });

  it('approved: photo re-encoded and uploaded, image sent to Gemini, embedding saved, signed URL returned', async () => {
    generateJson.mockResolvedValue(approve);
    const img = (
      await sharp({ create: { width: 10, height: 10, channels: 3, background: '#fff' } })
        .png()
        .toBuffer()
    ).toString('base64');
    const r = await svc.createIntent('u1', { ...base, photo: img });
    expect(r.status).toBe('approved');
    const call = generateJson.mock.calls[0][0];
    expect(call).toMatchObject({ purpose: 'moderation', model: 'mod-model' });
    expect(call.images[0].mimeType).toBe('image/jpeg');
    expect(uploadIntentPhoto).toHaveBeenCalled();
    expect(embedText).toHaveBeenCalled();
    expect(r.intent.photoUrl).toBe('https://signed/u1/photo.jpg');
    expect(r.intent.regionNames).toEqual({ en: 'Colombo' });
  });

  it('masks contact details before moderation and storage', async () => {
    generateJson.mockResolvedValue(approve);
    const r = await svc.createIntent('u1', { ...base, description: 'Call 0771234567 or WhatsApp me' });
    expect(r.contactMasked).toBe(true);
    expect(rpcs[0].p_description).not.toContain('0771234567');
    expect(generateJson.mock.calls[0][0].userContent).not.toContain('0771234567');
  });

  it('a visible face or AI failure sends the post to review (never auto-approve when unsure)', async () => {
    generateJson.mockResolvedValue({ ok: true, data: { ...approve.data, contains_person_face: true } });
    expect((await svc.createIntent('u1', base)).status).toBe('needs_review');
    generateJson.mockResolvedValue({ ok: false, reason: 'error' });
    expect((await svc.createIntent('u1', base)).status).toBe('needs_review');
    expect(embedText).not.toHaveBeenCalled();
  });

  it('keyword "review" + AI approve = review; AI reject wins', async () => {
    generateJson.mockResolvedValue(approve);
    expect(
      (await svc.createIntent('u1', { ...base, itemCategory: 'electronics', title: 'Old phone' })).status,
    ).toBe('needs_review');
    generateJson.mockResolvedValue({
      ok: true,
      data: { ...approve.data, decision: 'reject', violated_categories: ['medicines', 'made_up'] },
    });
    const r = await svc.createIntent('u1', base);
    expect(r.status).toBe('rejected');
    expect(r.categories).toEqual(['medicines']);
  });

  it('crisis words: nothing posted, helplines returned', async () => {
    const r = await svc.createIntent('u1', { ...base, description: 'I want to kill myself' });
    expect(r.status).toBe('not_posted');
    expect(r.crisis.helplines[0].name).toBe('CCCline');
    expect(rpcs).toHaveLength(0);
  });
});

describe('findMatches charging', () => {
  it('charges a goods search with an hourly key; refunds when there are no matches', async () => {
    const r1 = await svc.findMatches('u1', 'i1');
    expect(r1.matches).toEqual([]);
    expect(spend.mock.calls[0][3]).toMatch(/^search:i1:\d{4}-\d{2}-\d{2}T\d{2}$/);
    expect(refund).toHaveBeenCalledWith(spend.mock.calls[0][3]);

    matchRows = [
      {
        intent_id: 'o1',
        kind: 'need',
        type: 'item',
        item_category: 'books',
        title: 'Need books',
        country: 'LK',
        region: 'LK-11',
        photo_path: null,
        pi_username: 'amal',
        reputation_score: 3,
        same_region: true,
        request_status: null,
      },
    ];
    const r2 = await svc.findMatches('u1', 'i1');
    expect(r2.matches[0]).toMatchObject({
      id: 'o1',
      piUsername: 'amal',
      sameRegion: true,
      regionNames: { en: 'Colombo' },
    });
    expect(refund).toHaveBeenCalledTimes(1);
  });
});

describe('whereToFind', () => {
  it('scrubs any contact details or links the model returns', async () => {
    generateJson.mockResolvedValue({
      ok: true,
      data: {
        intro: 'Try these',
        place_types: [{ place: 'Second-hand bookshops', tip: 'Call 0771234567 or see www.books.lk' }],
        safety_note: 'Meet in public.',
      },
    });
    const r = await svc.whereToFind('u1', { title: 'Grade 10 books', itemCategory: 'books' });
    expect(r.placeTypes[0].tip).not.toMatch(/0771234567|books\.lk/);
    expect(spend.mock.calls[0][1]).toBe('where_to_find');
  });

  it('refunds when Gemini fails', async () => {
    generateJson.mockResolvedValue({ ok: false, reason: 'error' });
    await expect(svc.whereToFind('u1', { title: 'Chair', itemCategory: 'furniture' })).rejects.toMatchObject({
      code: 'AI_FAILED',
    });
    expect(refund).toHaveBeenCalled();
  });
});
