import { describe, expect, it } from 'vitest';
import { comparePlanPieces } from './compare';
import { planWithTable } from './parts/__fixtures__/plan-with-table';

/** AHS-P05.8: the pieces that differ between two plans, with before and after sizes in whole mm. */
describe('comparePlanPieces', () => {
  it('lists nothing for the same plan', () => {
    const p = planWithTable();
    expect(comparePlanPieces(p, structuredClone(p))).toEqual([]);
  });

  it('lists a resize and a move with whole mm sizes', () => {
    const a = planWithTable();
    const b = structuredClone(a);
    const t = b.furniture.find((f) => f.id === 'table_1')!;
    const before = a.furniture.find((f) => f.id === 'table_1')!;
    t.size = { ...t.size, width_mm: before.size.width_mm + 200.4 };
    t.x_mm += 300;
    t.y_mm += 400;
    const [row, ...rest] = comparePlanPieces(a, b);
    expect(rest).toEqual([]);
    expect(row).toMatchObject({
      object_id: 'table_1',
      change: 'changed',
      changes: ['size', 'place'],
      moved_mm: 500,
      size_before: { width_mm: Math.round(before.size.width_mm) },
      size_after: { width_mm: Math.round(before.size.width_mm + 200.4) },
    });
  });

  it('lists added and removed pieces', () => {
    const a = planWithTable();
    const b = structuredClone(a);
    b.furniture = [];
    expect(comparePlanPieces(a, b).map((r) => r.change)).toEqual(['removed']);
    expect(comparePlanPieces(b, a).map((r) => [r.change, r.size_before])).toEqual([
      ['added', null],
    ]);
  });
});
