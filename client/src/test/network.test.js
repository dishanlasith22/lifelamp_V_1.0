import { describe, it, expect } from 'vitest';
import { networkForHost } from '../pi/network.js';

describe('networkForHost', () => {
  it.each([
    ['lifelamp.pro', 'mainnet', 'mainnet'],
    ['www.lifelamp.pro', 'mainnet', 'mainnet'],
    ['test.lifelamp.pro', 'mainnet', 'testnet'],
    ['lifelamp.pro', undefined, 'testnet'],
    ['testing.example.com', 'mainnet', 'mainnet'],
  ])('%s with VITE_PI_NETWORK=%s → %s', (host, env, expected) => {
    expect(networkForHost(host, env ?? 'testnet')).toBe(expected);
  });
});
