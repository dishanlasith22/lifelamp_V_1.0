import { describe, it, expect } from 'vitest';
import { useTestConfig } from './helpers/testConfig.js';
import { decodeTraitQr, encodeTraitQr } from '../src/services/traitQrCodec.js';

const input = {
  shareId: '3f1c2a4b-5d6e-4f70-8a9b-0c1d2e3f4a5b',
  birthDate: { year: 1994, month: 7, day: 21 },
  rulesVersion: 2,
  traits: Array.from({ length: 36 }, (_, i) => [i + 1, (i % 5) + 1]),
};

describe('trait QR codec', () => {
  it('round-trips, and the text is short enough for a QR', () => {
    useTestConfig();
    const code = encodeTraitQr(input);
    expect(code).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(code.length).toBeLessThan(300);
    expect(decodeTraitQr(code)).toEqual(input);
  });

  it('shows nothing readable: no date, id or trait numbers in plain text, and differs every time', () => {
    useTestConfig();
    const a = encodeTraitQr(input);
    const b = encodeTraitQr(input);
    expect(a).not.toBe(b); // random IV
    const raw = Buffer.from(a, 'base64url').toString('latin1');
    expect(raw).not.toContain('1994');
    expect(Buffer.from(a, 'base64url').toString('hex')).not.toContain('3f1c2a4b');
  });

  it('a changed character, other text or another key gives null', () => {
    useTestConfig();
    const code = encodeTraitQr(input);
    const i = 40;
    const flipped = code.slice(0, i) + (code[i] === 'A' ? 'B' : 'A') + code.slice(i + 1);
    expect(decodeTraitQr(flipped)).toBeNull();
    expect(decodeTraitQr('https://example.com/hello')).toBeNull();
    expect(decodeTraitQr('A'.repeat(200))).toBeNull();
    expect(decodeTraitQr(null)).toBeNull();
    useTestConfig({ TRAIT_QR_KEY: Buffer.alloc(32, 7).toString('base64') });
    expect(decodeTraitQr(code)).toBeNull();
    const own = encodeTraitQr(input);
    expect(decodeTraitQr(own)).toEqual(input);
    useTestConfig();
  });
});
