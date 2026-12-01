import { describe, expect, it } from 'vitest';
import { boardRoomInstruction, sanitiseBoardBrief, type BoardBriefField } from './board-brief';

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

describe('W2.03 boardRoomInstruction', () => {
  const f = (
    kind: BoardBriefField['kind'],
    text: string,
    kept = true,
    hex: string | null = null,
  ) => ({ kind, text, kept, hex });

  it('states kept fields only, grouped in a fixed order, with no sizes', () => {
    const out = boardRoomInstruction([
      f('material', 'Oak 2100 mm planks'),
      f('style', 'Warm modern'),
      f('furniture', 'Cane chair', false),
      f('palette', 'Sage green', true, '#8A9A5B'),
      f('room', 'Living room facing the garden'),
    ]);
    expect(out).toContain('Room: Living room facing the garden. Style: Warm modern.');
    expect(out).toContain('Colours: Sage green (#8a9a5b).');
    expect(out).toContain('Materials: Oak planks.');
    expect(out).not.toContain('Cane');
    expect(out).not.toMatch(/\d+\s*mm/);
    expect(out.indexOf('Room:')).toBeLessThan(out.indexOf('Materials:'));
  });

  it('is stable: the same fields in any order give the same words', () => {
    const a = [f('style', 'Japandi'), f('material', 'Cane'), f('material', 'Brass')];
    const b = [a[1]!, a[0]!, a[2]!];
    expect(boardRoomInstruction(a)).toBe(boardRoomInstruction(a));
    expect(boardRoomInstruction(b)).toContain('Materials: Cane; Brass.');
    expect(boardRoomInstruction(a)).toContain('Materials: Cane; Brass.');
  });

  it('is empty when nothing is kept', () => {
    expect(boardRoomInstruction([f('style', 'Japandi', false)])).toBe('');
  });
});
