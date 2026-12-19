import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useTestConfig } from './helpers/testConfig.js';
import { fakeDb, hasOp, opArg } from './helpers/fakeDb.js';
import { TRAIT_KEYS, TRAITS_VERSION } from '../src/services/astro/traits.js';
import { TRAIT_CODES } from '../src/services/astro/traitCodes.js';
import { computeChart } from '../src/services/astro/chart.js';

useTestConfig();

let fake;
let user;
let users;
let todayCount;
let inserted;
let readResult;
let updateUser;
let safety;
vi.mock('../src/db.js', () => ({ db: () => fake.client }));
vi.mock('../src/services/settingsService.js', () => ({
  getSetting: vi.fn(async (k, d) => (k === 'horoscope_enabled' ? true : d)),
}));
vi.mock('../src/services/userService.js', () => ({
  getUserById: vi.fn(async () => user),
  updateUser: vi.fn(async (...a) => updateUser.push(a)),
}));
vi.mock('../src/services/safetyService.js', () => ({
  recordSafetyEvent: vi.fn(async (...a) => safety.push(a)),
}));

const { createTraitQr, readTraitQr, listTraitQrs, revokeTraitQr } =
  await import('../src/services/traitQrService.js');
const { decodeTraitQr, encodeTraitQr } = await import('../src/services/traitQrCodec.js');
const { TERMS_VERSION } = await import('../src/services/horoscopeService.js');

// A real chart for 2 April 1990, 08:15 in Colombo: the QR birth date must fit it.
const CHART = computeChart({
  date: { year: 1990, month: 4, day: 2 },
  time: { hour: 8, minute: 15 },
  timeAccuracy: 'exact',
  place: { lat: 6.93, lon: 79.85, timezone: 'Asia/Colombo' },
});
const SHARE = '3f1c2a4b-5d6e-4f70-8a9b-0c1d2e3f4a5b';
const CHART_AT = '2026-12-01T10:00:00.000Z';
const traitRows = TRAIT_KEYS.map((k, i) => ({
  trait: k,
  rating: (i % 5) + 1,
  rules_version: TRAITS_VERSION,
}));
const body = (o = {}) => ({
  recipient: '@Employer1',
  birthDate: { year: 1990, month: 4, day: 2 },
  consent: true,
  ...o,
});

beforeEach(() => {
  user = { id: 'u1', role: 'user', status: 'active' };
  users = [{ id: 'u2', pi_username: 'Employer1' }];
  todayCount = 0;
  inserted = null;
  readResult = {
    status: 'ok',
    owner_username: 'owner1',
    created_at: CHART_AT,
    expires_at: '2027-01-01T00:00:00Z',
  };
  updateUser = [];
  safety = [];
  fake = fakeDb({
    tables: {
      horoscope_charts: () => ({
        data: { chart: CHART, terms_version: TERMS_VERSION, updated_at: CHART_AT },
      }),
      horoscope_traits: () => ({ data: traitRows }),
      users: (ops) => ({
        data: users.find((u) => u.pi_username === opArg(ops, 'eq', 'pi_username')) ?? null,
      }),
      trait_qr_shares: (ops) => {
        if (hasOp(ops, 'insert')) {
          inserted = ops.find((o) => o[0] === 'insert')[1];
          return { data: { id: SHARE, created_at: CHART_AT, expires_at: inserted.expires_at } };
        }
        if (hasOp(ops, 'update'))
          return { data: opArg(ops, 'eq', 'owner_id') === 'u1' ? [{ id: SHARE }] : [] };
        if (hasOp(ops, 'gte')) return { count: todayCount, error: null };
        return {
          data: [
            {
              id: 'a',
              chart_saved_at: CHART_AT,
              expires_at: '2099-01-01T00:00:00Z',
              revoked_at: null,
              read_count: 2,
              recipient: { pi_username: 'Employer1' },
            },
            {
              id: 'b',
              chart_saved_at: '2026-01-01T00:00:00Z',
              expires_at: '2099-01-01T00:00:00Z',
              revoked_at: null,
              read_count: 0,
              recipient: { pi_username: 'x' },
            },
            {
              id: 'c',
              chart_saved_at: CHART_AT,
              expires_at: '2020-01-01T00:00:00Z',
              revoked_at: null,
              read_count: 0,
              recipient: { pi_username: 'x' },
            },
            {
              id: 'd',
              chart_saved_at: CHART_AT,
              expires_at: '2099-01-01T00:00:00Z',
              revoked_at: CHART_AT,
              read_count: 0,
              recipient: { pi_username: 'x' },
            },
          ],
        };
      },
    },
    rpc: { read_trait_qr: () => ({ data: readResult, error: null }) },
  });
});

describe('createTraitQr', () => {
  it('makes a sealed QR for the named user; the database row has no birth date or ratings', async () => {
    const { qr } = await createTraitQr('u1', body());
    expect(qr.recipient).toBe('Employer1');
    expect(qr.traitCount).toBe(TRAIT_KEYS.length);
    const p = decodeTraitQr(qr.code);
    expect(p.shareId).toBe(SHARE);
    expect(p.birthDate).toEqual({ year: 1990, month: 4, day: 2 });
    expect(p.traits).toContainEqual([TRAIT_CODES.patience, 1]);
    expect(inserted.recipient_id).toBe('u2');
    expect(inserted.chart_saved_at).toBe(CHART_AT);
    expect(JSON.stringify(inserted)).not.toMatch(/1990|birth/);
    const days = (new Date(inserted.expires_at) - Date.now()) / 86_400_000;
    expect(Math.round(days)).toBe(30);
  });

  it('refuses without consent, an unknown or own username, an impossible date, and over the daily limit', async () => {
    await expect(createTraitQr('u1', body({ consent: false }))).rejects.toMatchObject({
      code: 'CONSENT_REQUIRED',
    });
    await expect(createTraitQr('u1', body({ recipient: 'nobody' }))).rejects.toMatchObject({
      code: 'RECIPIENT_NOT_FOUND',
    });
    users.push({ id: 'u1', pi_username: 'me' });
    await expect(createTraitQr('u1', body({ recipient: 'me' }))).rejects.toMatchObject({
      code: 'RECIPIENT_SELF',
    });
    await expect(
      createTraitQr('u1', body({ birthDate: { year: 1990, month: 2, day: 31 } })),
    ).rejects.toMatchObject({
      code: 'INVALID_QR_DETAILS',
    });
    todayCount = 10;
    await expect(createTraitQr('u1', body())).rejects.toMatchObject({ code: 'QR_DAILY_LIMIT' });
    expect(inserted).toBeNull();
  });

  it('refuses a birth date that does not fit the saved chart (no false dates in the QR)', async () => {
    for (const birthDate of [
      { year: 1990, month: 4, day: 4 },
      { year: 1991, month: 4, day: 2 },
      { year: 1985, month: 11, day: 20 },
    ]) {
      await expect(createTraitQr('u1', body({ birthDate }))).rejects.toMatchObject({
        code: 'BIRTH_DATE_MISMATCH',
        status: 400,
      });
    }
    expect(inserted).toBeNull();
  });

  it('a birth date under 18 → nothing made, account to age review (Section 12.4)', async () => {
    const y = new Date().getUTCFullYear() - 10;
    await expect(
      createTraitQr('u1', body({ birthDate: { year: y, month: 1, day: 1 } })),
    ).rejects.toMatchObject({
      code: 'ADULTS_ONLY',
    });
    expect(updateUser).toEqual([['u1', { status: 'age_review' }]]);
    expect(safety[0]).toEqual(['u1', 'concern', 'possible_minor', 'horoscope']);
    expect(inserted).toBeNull();
  });

  it('accounts under review cannot make QRs', async () => {
    user.status = 'age_review';
    await expect(createTraitQr('u1', body())).rejects.toMatchObject({ code: 'ACCOUNT_RESTRICTED' });
  });
});

describe('readTraitQr', () => {
  const code = () =>
    encodeTraitQr({
      shareId: SHARE,
      birthDate: { year: 1990, month: 4, day: 2 },
      rulesVersion: TRAITS_VERSION,
      traits: [
        [TRAIT_CODES.travel, 5],
        [TRAIT_CODES.patience, 2],
        [250, 3],
      ],
    });

  it('returns the owner, birth date and traits in trait order; unknown numbers are skipped', async () => {
    const { reading } = await readTraitQr('u2', { code: code() });
    expect(reading.owner).toBe('owner1');
    expect(reading.birthDate).toBe('1990-04-02');
    expect(reading.traits.map((t) => t.key)).toEqual(['patience', 'travel']);
    expect(reading.traits[1]).toMatchObject({ rating: 5, tendency: true });
  });

  it('other text → QR_INVALID; another user → QR_NOT_FOR_YOU; cancelled → QR_REVOKED', async () => {
    await expect(readTraitQr('u2', { code: 'hello' })).rejects.toMatchObject({ code: 'QR_INVALID' });
    readResult = { status: 'not_for_you' };
    await expect(readTraitQr('u3', { code: code() })).rejects.toMatchObject({
      status: 403,
      code: 'QR_NOT_FOR_YOU',
    });
    readResult = { status: 'revoked' };
    await expect(readTraitQr('u2', { code: code() })).rejects.toMatchObject({
      status: 410,
      code: 'QR_REVOKED',
    });
  });
});

describe('history', () => {
  it('works out each QR’s status', async () => {
    const { history } = await listTraitQrs('u1');
    expect(history.map((h) => [h.id, h.status])).toEqual([
      ['a', 'active'],
      ['b', 'outdated'],
      ['c', 'expired'],
      ['d', 'revoked'],
    ]);
    expect(history[0]).toMatchObject({ recipient: 'Employer1', readCount: 2 });
  });

  it('cancel works only for the owner’s own QR', async () => {
    expect(await revokeTraitQr('u1', SHARE)).toEqual({ revoked: true });
    await expect(revokeTraitQr('u1', 'not-a-uuid')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
