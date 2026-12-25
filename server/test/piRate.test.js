import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useTestConfig } from './helpers/testConfig.js';

useTestConfig();

let saved = null;
vi.mock('../src/services/settingsService.js', () => ({ getSetting: vi.fn(async (_k, d) => saved ?? d) }));
const upsert = vi.fn(async () => ({ error: null }));
vi.mock('../src/db.js', () => ({ db: () => ({ from: () => ({ upsert }) }) }));

const { getPiUsd, setRateFetch } = await import('../src/services/piRateService.js');
const okx = (last) => vi.fn(async () => ({ ok: true, json: async () => ({ data: [{ last }] }) }));
const hoursAgo = (h) => new Date(Date.now() - h * 3600_000).toISOString();

describe('Pi price (OKX)', () => {
  beforeEach(() => {
    saved = null;
    upsert.mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it('reads the price once for parallel callers, keeps it 10 minutes and saves it; sends no user data', async () => {
    vi.useFakeTimers();
    const f = okx('0.05633');
    setRateFetch(f);
    const all = await Promise.all([getPiUsd(), getPiUsd(), getPiUsd()]);
    expect(all.map((r) => r.rate)).toEqual([0.05633, 0.05633, 0.05633]);
    expect(f).toHaveBeenCalledTimes(1);
    expect(f.mock.calls[0][0]).toBe('https://www.okx.com/api/v5/market/ticker?instId=PI-USDT');
    expect(Object.keys(f.mock.calls[0][1])).toEqual(['signal']);
    expect(upsert.mock.calls[0][0]).toMatchObject({ key: 'pi_usd_last', value: { rate: 0.05633 } });
    vi.advanceTimersByTime(11 * 60_000);
    await getPiUsd();
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('uses the last good price for up to a day when OKX is down, then refuses', async () => {
    saved = { rate: 0.05, at: hoursAgo(5) };
    setRateFetch(vi.fn(async () => ({ ok: false, status: 503 })));
    expect((await getPiUsd()).rate).toBe(0.05);
    saved = { rate: 0.05, at: hoursAgo(25) };
    setRateFetch(vi.fn(async () => Promise.reject(new Error('offline'))));
    await expect(getPiUsd()).rejects.toMatchObject({ status: 503, code: 'RATE_UNAVAILABLE' });
  });

  it.each(['0', '-1', 'abc', undefined, '5.6'])('ignores a wrong price (%s)', async (last) => {
    saved = { rate: 0.056, at: hoursAgo(1) };
    setRateFetch(okx(last));
    expect((await getPiUsd()).rate).toBe(0.056);
    expect(upsert).not.toHaveBeenCalled();
  });
});
