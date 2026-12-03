import { describe, expect, it } from 'vitest';
import type { CabinetPart, PlanCabinetRun } from '@tatva/contracts';
import { cutListCsv, hardwareCsv } from './cutlist';
import { cabinetHardware } from './hardware';
import { moduleParts, sheetCounts } from './parts';

/**
 * AC-07: five module types checked by hand against the construction rules in `parts.ts`
 * (18 mm BWP carcass, 6 mm back, 18 mm shutters, 3 mm gaps). Each row: name, length, width,
 * quantity, banded edges (l1 l2 w1 w2 as 1 or 0).
 */
const run = (tier: PlanCabinetRun['tier']): PlanCabinetRun => ({
  id: 'r',
  level_id: 'l',
  wall_id: 'w',
  side: 'left',
  tier,
  start_mm: 0,
  length_mm: 3_000,
  modules: [],
  carcass: 'bwp_ply',
  board_mm: 18,
  shutter_finish: 'Merino 21041 SF',
  hardware: 'soft_close',
});

const brief = (parts: CabinetPart[]) =>
  parts.map(
    (p) =>
      `${p.name} ${p.length_mm}x${p.width_mm}x${p.quantity} ${[p.edges.l1, p.edges.l2, p.edges.w1, p.edges.w2].map(Number).join('')}`,
  );

describe('W3.03 parts (AC-07, hand-checked)', () => {
  it('base unit 600: carcass 720 by 560, inner width 564', () => {
    expect(brief(moduleParts(run('base'), { id: 'm', kind: 'base', width_mm: 600 }))).toEqual([
      'Side 720x560x2 1000',
      'Bottom 564x560x1 1000',
      'Front rail 564x100x1 1000',
      'Back rail 564x100x1 0000',
      'Back 720x600x1 0000',
      'Shelf 564x540x1 1000',
      'Shutter 717x297x2 1111',
    ]);
  });

  it('sink unit 900: no back, no shelf, two shutters of 447', () => {
    expect(brief(moduleParts(run('base'), { id: 'm', kind: 'sink_base', width_mm: 900 }))).toEqual([
      'Side 720x560x2 1000',
      'Bottom 864x560x1 1000',
      'Front rail 864x100x1 1000',
      'Back rail 864x100x1 0000',
      'Shutter 717x447x2 1111',
    ]);
  });

  it('drawer unit 450: three fronts of 447 by 237', () => {
    expect(
      brief(moduleParts(run('base'), { id: 'm', kind: 'drawer_base', width_mm: 450 })),
    ).toEqual([
      'Side 720x560x2 1000',
      'Bottom 414x560x1 1000',
      'Front rail 414x100x1 1000',
      'Back rail 414x100x1 0000',
      'Back 720x450x1 0000',
      'Drawer front 237x447x3 1111',
    ]);
  });

  it('wall unit 600: 300 deep, full top, one shelf', () => {
    expect(brief(moduleParts(run('wall'), { id: 'm', kind: 'wall', width_mm: 600 }))).toEqual([
      'Side 720x300x2 1000',
      'Bottom 564x300x1 1000',
      'Top 564x300x1 1000',
      'Back 720x600x1 0000',
      'Shelf 564x280x1 1000',
      'Shutter 717x297x2 1111',
    ]);
  });

  it('tall unit 600: 2,070 high, four shelves, lower and upper shutters', () => {
    expect(brief(moduleParts(run('base'), { id: 'm', kind: 'tall', width_mm: 600 }))).toEqual([
      'Side 2070x560x2 1000',
      'Bottom 564x560x1 1000',
      'Top 564x560x1 1000',
      'Back 2070x600x1 0000',
      'Shelf 564x540x4 1000',
      'Lower shutter 1377x297x2 1111',
      'Upper shutter 687x297x2 1111',
    ]);
  });

  it('every size is a whole millimetre', () => {
    for (const kind of ['base', 'sink_base', 'drawer_base', 'tall', 'appliance_housing'] as const)
      for (const p of moduleParts(run('base'), { id: 'm', kind, width_mm: 750 })) {
        expect(Number.isInteger(p.length_mm)).toBe(true);
        expect(Number.isInteger(p.width_mm)).toBe(true);
      }
  });

  it('hardware: soft-close hinges by shutter height, drawer channels, handles, legs and hangers', () => {
    const base = {
      ...run('base'),
      modules: [
        { id: 'a', kind: 'tall' as const, width_mm: 600 },
        { id: 'b', kind: 'drawer_base' as const, width_mm: 900 },
      ],
    };
    const wall = {
      ...run('wall'),
      id: 'w',
      modules: [{ id: 'c', kind: 'wall' as const, width_mm: 600 }],
    };
    const lines = Object.fromEntries(
      cabinetHardware([base, wall]).map((l) => [l.description, l.quantity]),
    );
    expect(lines).toEqual({
      Handle: 2 + 2 + 3 + 2,
      'Soft-close concealed hinge, 35 mm cup': 3 * 2 + 2 * 2 + 2 * 2,
      'Soft-close drawer channel pair, 500 mm': 3,
      'Adjustable leg, 100 mm': 4 + 6,
      'Wall-unit hanger': 2,
    });
  });
});

describe('W3.03 cut list CSV (AC-08)', () => {
  const r = { ...run('base'), modules: [{ id: 'm1', kind: 'base' as const, width_mm: 600 }] };
  const parts = moduleParts(r, r.modules[0]!);

  it('lists every part with material, thickness, length, width, quantity, grain and edge bands', () => {
    expect(cutListCsv(parts)).toBe(
      [
        'run,module,part,material,thickness_mm,length_mm,width_mm,quantity,grain,edge_l1,edge_l2,edge_w1,edge_w2',
        'r,m1,Side,BWP plywood 18 mm,18,720,560,2,length,yes,no,no,no',
        'r,m1,Bottom,BWP plywood 18 mm,18,564,560,1,none,yes,no,no,no',
        'r,m1,Front rail,BWP plywood 18 mm,18,564,100,1,none,yes,no,no,no',
        'r,m1,Back rail,BWP plywood 18 mm,18,564,100,1,none,no,no,no,no',
        'r,m1,Back,Back panel 6 mm,6,720,600,1,none,no,no,no,no',
        'r,m1,Shelf,BWP plywood 18 mm,18,564,540,1,none,yes,no,no,no',
        'r,m1,Shutter,"Shutter board 18 mm, Merino 21041 SF",18,717,297,2,length,yes,yes,yes,yes',
        '',
      ].join('\r\n'),
    );
  });

  it('carries no machine code and escapes a formula in a finish', () => {
    const evil = { ...r, shutter_finish: '=HYPERLINK("x")' };
    const csv = cutListCsv(moduleParts(evil, evil.modules[0]!));
    expect(csv).not.toMatch(/\bG0?[0-3]\b|\bM0?6\b/);
    expect(csv).toContain(`"Shutter board 18 mm, =HYPERLINK(""x"")"`);
    expect(hardwareCsv(cabinetHardware([r])).split('\r\n')[0]).toBe(
      'item,description,quantity,maker_sku',
    );
  });

  it('counts sheets per board type as a labelled estimate', () => {
    const s = sheetCounts(parts);
    expect(s.map((x) => [x.material, x.sheets])).toEqual([
      ['BWP plywood 18 mm', 1],
      ['Back panel 6 mm', 1],
      ['Shutter board 18 mm, Merino 21041 SF', 1],
    ]);
    expect(s[0]!.basis).toMatch(/^Estimate/);
  });
});
