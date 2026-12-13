import { describe, it, expect } from 'vitest';
import { loadConfig } from '../src/config.js';
import { baseEnv } from './helpers/testConfig.js';

describe('config', () => {
  it('fails fast with a clear message when a required var is missing', () => {
    const { SUPABASE_URL: _drop, ...env } = baseEnv;
    expect(() => loadConfig(env)).toThrow(/SUPABASE_URL/);
  });

  it('rejects a short JWT secret', () => {
    expect(() => loadConfig({ ...baseEnv, JWT_SECRET: 'short' })).toThrow(/JWT_SECRET/);
  });

  it('requires Gemini + Pi keys and non-sandbox in production', () => {
    expect(() => loadConfig({ ...baseEnv, NODE_ENV: 'production', PI_SANDBOX: 'true' })).toThrow(
      /GEMINI_API_KEY[\s\S]*PI_API_KEY[\s\S]*PI_SANDBOX[\s\S]*PI_NETWORK/,
    );
  });

  it('enables dev login only in development + sandbox', () => {
    expect(loadConfig({ ...baseEnv, NODE_ENV: 'development', PI_SANDBOX: 'true' }).devLoginEnabled).toBe(
      true,
    );
    expect(loadConfig({ ...baseEnv, NODE_ENV: 'development', PI_SANDBOX: 'false' }).devLoginEnabled).toBe(
      false,
    );
    expect(loadConfig({ ...baseEnv, NODE_ENV: 'test', PI_SANDBOX: 'true' }).devLoginEnabled).toBe(false);
    const prod = loadConfig({
      ...baseEnv,
      NODE_ENV: 'production',
      PI_SANDBOX: 'false',
      GEMINI_API_KEY: 'k',
      GEMINI_MODEL_CHAT: 'm',
      GEMINI_MODEL_ARTICLE: 'm',
      PI_API_KEY: 'k',
      PI_NETWORK: 'testnet',
    });
    expect(prod.devLoginEnabled).toBe(false);
    expect(prod.piNetwork).toBe('testnet');
    expect(loadConfig(baseEnv).piNetwork).toBe('testnet');
  });
});
