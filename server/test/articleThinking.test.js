import { describe, it, expect } from 'vitest';
import { useTestConfig } from './helpers/testConfig.js';

useTestConfig();
const { buildClaudeParams } = await import('../src/services/claudeClient.js');
const base = { systemPrompt: 's', contents: [{ role: 'user', parts: [{ text: 't' }] }] };

describe('Claude thinking for articles', () => {
  it('is off for Haiku articles only', () => {
    const p = (model, noThinking) => buildClaudeParams({ ...base, model, noThinking }).thinking;
    expect(p('claude-haiku-5-5', true)).toEqual({ type: 'disabled' });
    expect(p('claude-haiku-5-5', false)).toBeUndefined();
    expect(p('claude-sonnet-5-5', true)).toBeUndefined();
  });
});
