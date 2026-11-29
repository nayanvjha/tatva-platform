import { describe, expect, it } from 'vitest';
import { quoteStaleMessage } from './plan-quotes';

/** W0.02 (I16, register 5): the stale-quote refusal shows both version numbers in words. */
describe('quoteStaleMessage', () => {
  it('QUOTE_STALE renders both version numbers', () => {
    expect(
      quoteStaleMessage({
        ok: false,
        code: 'QUOTE_STALE',
        details: { quote_version: 2, current_version: 5 },
      }),
    ).toBe('This quote is for version 2; the plan is now at version 5. Ask for a new quote.');
  });

  it('is null for any other answer, a success, or missing numbers', () => {
    expect(quoteStaleMessage({ ok: false, code: 'PLAN_QUOTE_STATE', details: {} })).toBeNull();
    expect(quoteStaleMessage({ ok: true })).toBeNull();
    expect(
      quoteStaleMessage({ ok: false, code: 'QUOTE_STALE', details: { quote_version: 2 } }),
    ).toBeNull();
  });
});
