import { describe, expect, it } from 'vitest';
import { summariseInstruction, withMeta } from './version-meta';

describe('summariseInstruction (G-12 history line)', () => {
  it('keeps short words, collapsing whitespace', () => {
    expect(summariseInstruction('  Warm   and calm,\n more plants ')).toBe(
      'Warm and calm, more plants',
    );
  });

  it('is null for nothing written', () => {
    expect(summariseInstruction('')).toBeNull();
    expect(summariseInstruction('   \n ')).toBeNull();
    expect(summariseInstruction(null)).toBeNull();
    expect(summariseInstruction(42)).toBeNull();
  });

  it('cuts a long line at a word near 80 characters with an ellipsis, never an em dash', () => {
    const long =
      'Make the sofa a deep teal velvet, add brass floor lamps on both sides and a jute rug under the table';
    const out = summariseInstruction(long)!;
    expect(out.length).toBeLessThanOrEqual(81);
    expect(out.endsWith('…')).toBe(true);
    expect(out).not.toContain('—');
    expect(long.startsWith(out.slice(0, -1))).toBe(true);
    expect(out.slice(0, -1).endsWith(' ')).toBe(false);
  });

  it('cuts one very long word at the limit', () => {
    const out = summariseInstruction('x'.repeat(200))!;
    expect(out).toBe(`${'x'.repeat(80)}…`);
  });
});

describe('withMeta', () => {
  it('adds the fields to versions it knows and leaves others as they are', () => {
    const v = { id: 'a' } as never;
    const w = { id: 'b' } as never;
    const out = withMeta([v, w], new Map([['a', { instruction_summary: 'Hi', model: null }]]));
    expect(out[0]).toEqual({ id: 'a', instruction_summary: 'Hi', model: null });
    expect(out[1]).toEqual({ id: 'b' });
  });
});
