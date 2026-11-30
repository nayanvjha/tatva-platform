import { describe, expect, it } from 'vitest';
import { revisionLetter } from './drawing-issues';

describe('revision letters (W1.09)', () => {
  it('runs A to H, skips I, then J (AC-02), and skips O', () => {
    expect([1, 2, 8, 9].map(revisionLetter)).toEqual(['A', 'B', 'H', 'J']);
    expect(revisionLetter(14)).toBe('P');
    expect(Array.from({ length: 24 }, (_, i) => revisionLetter(i + 1)).join('')).toBe(
      'ABCDEFGHJKLMNPQRSTUVWXYZ',
    );
  });

  it('continues with AA, AB after Z', () => {
    expect([24, 25, 26].map(revisionLetter)).toEqual(['Z', 'AA', 'AB']);
    expect(revisionLetter(24 + 24 * 24)).toBe('ZZ');
    expect(revisionLetter(24 + 24 * 24 + 1)).toBe('AAA');
  });
});
