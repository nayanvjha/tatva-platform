import { describe, expect, it } from 'vitest';
import { composeSearchText, stripPersonal } from './search-text';

describe('search text (MB-4)', () => {
  it('joins the parts, lower-cased, with spaces collapsed', () => {
    expect(
      composeSearchText(['Warm  Kitchen', null, 'Carpenters', 'Oak', undefined, 'Kitchen']),
    ).toBe('warm kitchen carpenters oak kitchen');
  });

  it('removes phone numbers, long digit runs and anything with an @', () => {
    const out = stripPersonal(
      'Call 98123 45678 or +91 99887 76655, mail a@b.co, ref 1234567, built 2024',
    );
    expect(out).not.toMatch(/98123|45678|99887|76655|a@b|1234567/);
    expect(out).toContain('2024');
  });
});
