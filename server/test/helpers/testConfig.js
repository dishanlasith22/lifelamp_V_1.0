import { loadConfig, setConfig } from '../../src/config.js';

export const baseEnv = {
  NODE_ENV: 'test',
  APP_BASE_URL: 'http://localhost:5173',
  JWT_SECRET: 'test-secret-test-secret-test-secret-123',
  SUPABASE_URL: 'http://localhost:54321',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-test',
  PI_API_BASE: 'https://pi.test',
};

export function useTestConfig(overrides = {}) {
  const c = loadConfig({ ...baseEnv, ...overrides });
  setConfig(c);
  return c;
}
