import { ApiError } from '@/lib/api/client';
import { aiStateForError, runErrorText } from './copy';

/** MVP-T46: every Tatva AI capability turns a failure into the same AI-11 state, from one table. */
describe('aiStateForError', () => {
  const err = (code: string, status: number, details: Record<string, unknown> = {}) =>
    new ApiError(code as never, status, 'req', details);

  it('cap reached keeps the reset date', () => {
    expect(
      aiStateForError(err('AI_LIMIT_REACHED', 429, { reset_at: '2027-01-01T00:00:00Z' })),
    ).toEqual({
      state: 'limit_reached',
      resetAt: '2027-01-01T00:00:00Z',
    });
  });

  it('the spend cap or kill switch is paused, not "not set up"', () => {
    expect(aiStateForError(err('AI_DISABLED', 503, { reason: 'paused' }))?.state).toBe(
      'service_paused',
    );
    expect(aiStateForError(err('AI_DISABLED', 503, { reason: 'not_set_up' }))?.state).toBe(
      'not_set_up',
    );
  });

  it('refused and provider down', () => {
    expect(aiStateForError(err('AI_POLICY_BLOCKED', 422))?.state).toBe('content_policy');
    expect(
      aiStateForError(err('AI_DISABLED', 503, { reason: 'provider_unavailable' }))?.state,
    ).toBe('provider_down');
  });

  it('negative: other errors and non-errors keep the screen words', () => {
    expect(aiStateForError(err('VALIDATION_FAILED', 422))).toBeNull();
    expect(aiStateForError(new Error('boom'))).toBeNull();
    expect(aiStateForError(null)).toBeNull();
  });
});

describe('runErrorText for finished runs', () => {
  it('provider down and timed out have their own words', () => {
    expect(runErrorText('PROVIDER_UNAVAILABLE')).toBe(
      "Tatva AI can't be reached right now. Your choices are kept. Try again in a few minutes.",
    );
    expect(runErrorText('PROVIDER_RATE_LIMITED')).toBe(runErrorText('PROVIDER_UNAVAILABLE'));
    expect(runErrorText('TIMED_OUT')).toMatch(/^No response from Tatva AI/);
    expect(runErrorText('INTERNAL')).toBeNull();
  });
});
