import { describe, expect, it } from 'vitest';
import { partBoxMm, type CabinetModuleKind, type PlanCabinetRun } from '@tatva/contracts';
import { MODULE_LIBRARY } from '../../modules/library';
import { moduleSolidParts } from './cabinet';

/** AHS-P02.3: every placed cabinet part keeps its cut-list size, for every module kind. */
const run = (over: Partial<PlanCabinetRun>): PlanCabinetRun => ({
  id: 'r1',
  level_id: 'l1',
  wall_id: 'w1',
  side: 'left',
  tier: 'base',
  start_mm: 0,
  length_mm: 3000,
  modules: [],
  carcass: 'bwp_ply',
  board_mm: 18,
  shutter_finish: null,
  hardware: 'standard',
  ...over,
});

const sizes = (dims: number[]) => [...dims].sort((a, b) => a - b).join('x');

function check(r: PlanCabinetRun, id: string) {
  const placed = moduleSolidParts(r, id);
  if (!placed.parts) return null;
  const want = placed.cut.flatMap((p) =>
    Array.from({ length: p.quantity }, () => sizes([p.thickness_mm, p.length_mm, p.width_mm])),
  );
  const got = placed.parts.map((p) => {
    const b = partBoxMm(p)!;
    return sizes([0, 1, 2].map((k) => b.max[k]! - b.min[k]!));
  });
  expect(got.sort()).toEqual(want.sort());
  expect(new Set(placed.parts.map((p) => p.id)).size).toBe(placed.parts.length);
  const boxes = placed.parts.map((p) => partBoxMm(p)!);
  for (const b of boxes) expect(b.min.every((v) => v >= 0)).toBe(true);
  // No two solid parts share volume (touching faces are fine).
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]!;
      const c = boxes[j]!;
      const inside = [0, 1, 2].every(
        (k) => Math.min(a.max[k]!, c.max[k]!) - Math.max(a.min[k]!, c.min[k]!) > 0,
      );
      expect(inside, `${placed.parts[i]!.id} overlaps ${placed.parts[j]!.id}`).toBe(false);
    }
  return placed.parts;
}

describe('AHS-P02.3 cabinet placement from the cut list', () => {
  const kitchen = (Object.keys(MODULE_LIBRARY) as CabinetModuleKind[]).filter(
    (k) => k !== 'wardrobe',
  );
  it.each(kitchen)('%s: one placed box per cut-list piece, same sizes', (kind) => {
    const width = MODULE_LIBRARY[kind].widths_mm[0] ?? 600;
    const tier = MODULE_LIBRARY[kind].tier;
    check(run({ tier, modules: [{ id: 'm1', kind, width_mm: width }] }), 'm1');
  });

  it.each(['long_hanging', 'double_hanging', 'shelves', 'drawers'] as const)(
    'wardrobe %s with and without a loft, hinged and sliding',
    (inside) => {
      for (const shutter of ['hinged', 'sliding'] as const)
        for (const loft_mm of [0, 450])
          check(
            run({
              family: 'wardrobe',
              shutter,
              modules: [{ id: 'm1', kind: 'wardrobe', width_mm: 800, inside, loft_mm }],
            }),
            'm1',
          );
    },
  );

  it('refuses a module that is not in the run (nl-trial n7: module 4 of 3)', () => {
    const r = run({
      family: 'wardrobe',
      modules: [1, 2, 3].map((i) => ({ id: `m${i}`, kind: 'wardrobe' as const, width_mm: 800 })),
    });
    const out = moduleSolidParts(r, 'm4');
    expect(out.parts).toBeNull();
  });
});
