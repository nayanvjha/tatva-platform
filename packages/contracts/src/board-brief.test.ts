import { describe, expect, it } from 'vitest';
import { sanitiseBoardBrief } from './board-brief';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const GONE = '33333333-3333-4333-8333-333333333333';

describe('sanitiseBoardBrief (W2.02)', () => {
  it('AC-02: a field citing only items not on the board is removed; unknown ids are dropped', () => {
    const r = sanitiseBoardBrief(
      {
        items: [
          { kind: 'style', text: 'Warm modern', source_ids: [A, GONE] },
          { kind: 'material', text: 'Cane', source_ids: [GONE] },
        ],
      },
      new Set([A, B]),
    );
    expect(r.fields).toEqual([
      { id: 'f1', kind: 'style', text: 'Warm modern', source_ids: [A], kept: true },
    ]);
    expect(r.dropped).toBe(1);
  });

  it('AC-03: sizes and dimensions are cut from the words', () => {
    const r = sanitiseBoardBrief(
      {
        items: [
          { kind: 'furniture', text: 'A low sofa 2100 mm wide in boucle', source_ids: [A] },
          { kind: 'room', text: 'A 3 x 4 m reading nook, about 7 ft high', source_ids: [B] },
          { kind: 'material', text: '2100mm', source_ids: [A] },
        ],
      },
      new Set([A, B]),
    );
    expect(r.fields.map((f) => f.text)).toEqual([
      'A low sofa wide in boucle',
      'A reading nook, about high',
    ]);
    for (const f of r.fields) expect(f.text).not.toMatch(/\d/);
  });
});
