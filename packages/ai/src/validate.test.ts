import { describe, expect, it } from 'vitest';
import { checkBusinessRules } from './validate';

/** MVP-T9: an id that happens to hold a run of digits is not a phone number. */
describe('checkBusinessRules and identifiers', () => {
  const idWithDigitRun = '3f2b8c1e-4a5d-4e6f-9a7b-987654321012';

  it('reads the id as a phone number on its own terms (the rule itself is unchanged)', () => {
    expect(/(?:\+91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b/.test(idWithDigitRun)).toBe(true);
  });

  it('skips a string that is exactly a UUID', () => {
    expect(
      checkBusinessRules({ items: [{ text: 'Warm modern', source_ids: [idWithDigitRun] }] }),
    ).toEqual([]);
  });

  it('still refuses a phone number in words, even next to an id', () => {
    expect(
      checkBusinessRules({ items: [{ text: `Call 9876543210 about ${idWithDigitRun}` }] }),
    ).toEqual([{ path: '$.items[0].text', rule: 'phone' }]);
  });

  it('still refuses a phone number dressed with id characters around it', () => {
    expect(checkBusinessRules({ id: `x-${idWithDigitRun}` })).toEqual([
      { path: '$.id', rule: 'phone' },
    ]);
  });
});
