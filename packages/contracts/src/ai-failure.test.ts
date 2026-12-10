import { describe, expect, it } from 'vitest';
import {
  AI_FAILURE_KINDS,
  AI_PAUSED_TEXT,
  PROVIDER_DOWN_TEXT,
  PROVIDER_DOWN_TITLE,
  aiFailureOfError,
  aiFailureOfRun,
} from './ai-failure';

/**
 * MVP-T46: one table from server answers to the four honest Tatva AI failure messages (cap reached,
 * refused, timed out, provider down), plus paused and not set up, the same on phone and web.
 */
describe('aiFailureOfError (an HTTP error answer)', () => {
  it('cap reached: the member limit, with the reset date when the server sends one', () => {
    expect(
      aiFailureOfError({
        status: 429,
        code: 'AI_LIMIT_REACHED',
        details: { reset_at: '2027-01-01T00:00:00Z' },
      }),
    ).toEqual({ kind: 'limit_reached', resetAt: '2027-01-01T00:00:00Z' });
    expect(aiFailureOfError({ status: 429, code: 'AI_LIMIT_REACHED' })).toEqual({
      kind: 'limit_reached',
      resetAt: null,
    });
    // A non-string reset date is ignored, never shown.
    expect(aiFailureOfError({ code: 'AI_LIMIT_REACHED', details: { reset_at: 5 } })).toEqual({
      kind: 'limit_reached',
      resetAt: null,
    });
  });

  it('the monthly spend cap and the kill switch both answer AI_DISABLED paused: paused', () => {
    expect(
      aiFailureOfError({ status: 503, code: 'AI_DISABLED', details: { reason: 'paused' } })?.kind,
    ).toBe('paused');
    expect(
      aiFailureOfError({
        status: 503,
        code: 'AI_DISABLED',
        details: { reason: 'capability_paused' },
      })?.kind,
    ).toBe('paused');
    // The gateway's master switch off sends no reason.
    expect(aiFailureOfError({ status: 503, code: 'AI_DISABLED' })?.kind).toBe('paused');
  });

  it('refused: a policy block', () => {
    expect(aiFailureOfError({ status: 422, code: 'AI_POLICY_BLOCKED' })?.kind).toBe('refused');
  });

  it('provider down: the provider could not be reached', () => {
    expect(
      aiFailureOfError({ code: 'AI_DISABLED', details: { reason: 'provider_unavailable' } })?.kind,
    ).toBe('provider_down');
    expect(
      aiFailureOfError({ code: 'AI_DISABLED', details: { reason: 'unavailable' } })?.kind,
    ).toBe('provider_down');
  });

  it('not set up: no adapter, no route, or the capability is off', () => {
    for (const reason of ['not_set_up', 'no_adapter', 'capability_off'])
      expect(aiFailureOfError({ code: 'AI_DISABLED', details: { reason } })?.kind).toBe(
        'not_set_up',
      );
  });

  it('negative: an answer that is not a Tatva AI failure is left to the screen', () => {
    expect(aiFailureOfError({ status: 422, code: 'VALIDATION_FAILED' })).toBeNull();
    expect(aiFailureOfError({ status: 403, code: 'AI_CONSENT_REQUIRED' })).toBeNull();
    expect(aiFailureOfError({ status: 0, code: 'NETWORK' })).toBeNull();
    expect(aiFailureOfError({ status: 500, code: 'INTERNAL' })).toBeNull();
    // A general rate limit is not the monthly cap.
    expect(aiFailureOfError({ status: 429, code: 'RATE_LIMITED' })).toBeNull();
  });
});

describe('aiFailureOfRun (a finished run error_code)', () => {
  it('maps the run codes to the same kinds', () => {
    expect(aiFailureOfRun('TIMED_OUT')).toBe('timed_out');
    expect(aiFailureOfRun('STALE_RUN')).toBe('timed_out');
    expect(aiFailureOfRun('POLICY_BLOCKED')).toBe('refused');
    expect(aiFailureOfRun('PROVIDER_UNAVAILABLE')).toBe('provider_down');
    expect(aiFailureOfRun('PROVIDER_RATE_LIMITED')).toBe('provider_down');
    expect(aiFailureOfRun('NO_ADAPTER')).toBe('not_set_up');
  });

  it('negative: other codes keep their own words or the general failure', () => {
    for (const code of [
      'INTERNAL',
      'EMPTY_OUTPUT',
      'CANCELLED',
      'CHECK_FAILED',
      null,
      undefined,
      'NEW',
    ])
      expect(aiFailureOfRun(code)).toBeNull();
  });
});

describe('the shared words', () => {
  it('lists every kind once', () => {
    expect(AI_FAILURE_KINDS).toEqual([
      'limit_reached',
      'paused',
      'refused',
      'timed_out',
      'provider_down',
      'not_set_up',
    ]);
  });

  it('says "Tatva AI", never a bare AI, and never blames a problem for a paused cap', () => {
    for (const s of [PROVIDER_DOWN_TITLE, PROVIDER_DOWN_TEXT, AI_PAUSED_TEXT])
      expect(s.replace(/Tatva AI/g, '')).not.toMatch(/\bAI\b/);
    expect(PROVIDER_DOWN_TITLE).toBe("Tatva AI can't be reached right now");
    expect(PROVIDER_DOWN_TEXT).toBe('Your choices are kept. Try again in a few minutes.');
    expect(AI_PAUSED_TEXT).not.toMatch(/fix a problem/);
  });
});
