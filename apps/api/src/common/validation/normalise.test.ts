import { describe, expect, it } from 'vitest';
import { normaliseInput, normaliseString } from './normalise';

describe('normalise (08 §1.10 V-2)', () => {
  it('applies NFC, trims and strips control characters but keeps newlines', () => {
    expect(normaliseString('  é\u0000x\u001b ')).toBe('éx');
    expect(normaliseString('line 1\nline 2')).toBe('line 1\nline 2');
  });

  it('walks nested objects and arrays, leaving other types alone', () => {
    expect(normaliseInput({ a: [' x ', 1, null], b: { c: '\ty' } })).toEqual({
      a: ['x', 1, null],
      b: { c: 'y' },
    });
  });
});
