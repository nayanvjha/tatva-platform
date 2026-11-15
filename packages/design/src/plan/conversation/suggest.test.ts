import { describe, expect, it } from 'vitest';
import { buildRoomHouse } from '../__fixtures__/room-plans';
import { interpretEdit } from './interpret-edit';
import { beginnerEditExamples, suggestEdits } from './suggest';

/** BF-072 section 15: two or three chips for unknown words, in the person's units. */

describe('suggestion chips', () => {
  it('gives two or three chips for words it cannot read', () => {
    expect(suggestEdits('blue sky', 'imperial')).toHaveLength(3);
    expect(suggestEdits('blue sky', 'imperial', 2)).toHaveLength(2);
  });

  it('picks chips that share words with what was typed', () => {
    expect(suggestEdits('something about the bathroom', 'imperial')[0]).toBe(
      'Add one more bathroom',
    );
    expect(suggestEdits('pooja', 'imperial')[0]).toBe('Keep the pooja room');
  });

  it('uses the person units', () => {
    expect(suggestEdits('bigger living room', 'imperial')[0]).toBe(
      'Make the living room 2 ft bigger',
    );
    expect(suggestEdits('bigger living room', 'metric')[0]).toBe(
      'Make the living room 600 mm bigger',
    );
    expect(beginnerEditExamples('metric').join(' ')).not.toMatch(/\bft\b/);
    expect(beginnerEditExamples('imperial').join(' ')).not.toMatch(/\bmm\b/);
  });

  it('every example is one the reader understands', () => {
    const plan = buildRoomHouse();
    for (const units of ['imperial', 'metric'] as const)
      for (const s of beginnerEditExamples(units)) {
        const r = interpretEdit(s, { plan, units });
        expect(r.kind, s).not.toBe('not_understood');
      }
  });
});
