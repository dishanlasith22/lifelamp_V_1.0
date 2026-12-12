import { describe, it, expect } from 'vitest';
import { onboardingState } from '../src/services/userService.js';

const complete = {
  adult_confirmed_at: '2026-01-01',
  terms_accepted_at: '2026-01-01',
  age_group_id: 'band-1',
  life_situation: 'working',
  gender: 'female',
  country: 'LK',
};

describe('onboardingState', () => {
  it('is complete when every required field is set on an active band', () => {
    expect(onboardingState(complete, new Set(['band-1']))).toEqual({
      onboardingRequired: false,
      ageBandRepick: false,
    });
  });

  it('requires onboarding for a new user', () => {
    expect(onboardingState({}, new Set(['band-1'])).onboardingRequired).toBe(true);
  });

  it('forces a re-pick when the user is on a deactivated band', () => {
    expect(onboardingState(complete, new Set(['band-2']))).toEqual({
      onboardingRequired: true,
      ageBandRepick: true,
    });
  });

  it('requires the 18+ confirmation', () => {
    expect(
      onboardingState({ ...complete, adult_confirmed_at: null }, new Set(['band-1'])).onboardingRequired,
    ).toBe(true);
  });
});
