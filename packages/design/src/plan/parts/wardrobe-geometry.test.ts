import { describe, expect, it } from 'vitest';
import {
  PlanScene,
  partBoxMm,
  type GeometryBBoxMm,
  type PartSpecPart,
  type PlanCabinetModule,
  type PlanCabinetRun,
  type WardrobeInside,
} from '@tatva/contracts';
import { drawerRunnerLengthMm } from '../../modules/hardware';
import { CABINET_FIGURES as F } from '../../modules/library';
import { moduleParts } from '../../modules/parts';
import { wardrobeInner } from '../../modules/wardrobe';
import { blank, rect, wallAt } from '../fixtures/wet-plans';
import { N10, N6 } from './__fixtures__/ir-negative';
import { moduleSolidParts } from './cabinet';
import { cabinetModuleGeometry } from './cabinet-geometry';
import { compilePart, type CompileInput } from './compile';
import { declaredJoins, floatingParts, nearPairs, partPairKey } from './contacts';
import type { PartJoin } from './families/types';
import {
  WARDROBE_JOINS,
  WARDROBE_VISUAL_FIGURES,
  wardrobeFamilyFindings,
  wardrobeFrontSwing,
  wardrobeModuleGeometry,
  wardrobeRunGeometry,
} from './wardrobe-geometry';

/** AHS-P04.3: the wardrobe layer over the AHS-P04.2 cabinet geometry (doc 21 section 3.5). */
const INSIDES: readonly WardrobeInside[] = ['long_hanging', 'double_hanging', 'shelves', 'drawers'];
const SHUTTERS = ['hinged', 'sliding'] as const;

const run = (over: Partial<PlanCabinetRun>): PlanCabinetRun => ({
  id: 'wr',
  level_id: 'l1',
  wall_id: 'w1',
  side: 'right',
  tier: 'base',
  start_mm: 0,
  length_mm: 800,
  modules: [],
  carcass: 'bwp_ply',
  board_mm: 18,
  shutter_finish: null,
  hardware: 'standard',
  family: 'wardrobe',
  shutter: 'hinged',
  ...over,
});
const section = (inside: WardrobeInside, loft = 0, width = 800, id = 'm1'): PlanCabinetModule => ({
  id,
  kind: 'wardrobe',
  width_mm: width,
  inside,
  ...(loft ? { loft_mm: loft } : {}),
});
const one = (inside: WardrobeInside, over: Partial<PlanCabinetRun> = {}, loft = 0, width = 800) =>
  run({ length_mm: width, modules: [section(inside, loft, width)], ...over });

/** A 3,600 by 3,000 mm bedroom with the run on its top wall, as a compile input scene. */
function scene(r: PlanCabinetRun, wall = 3_600): PlanScene {
  const p = rect(blank(), 0, 0, wall, 3_000, 'Bedroom', 'bedroom');
  const w = wallAt(p, wall / 2, 0);
  return PlanScene.parse({
    ...p,
    cabinet_runs: [{ ...r, level_id: p.levels[0]!.id, wall_id: w.id }],
  });
}
const input = (r: PlanCabinetRun, visual?: boolean): CompileInput => ({
  kind: 'wardrobe_run',
  scene: scene(r),
  run_id: r.id,
  ...(visual === undefined ? {} : { visual }),
});

const box = (p: PartSpecPart): GeometryBBoxMm => {
  const b = partBoxMm(p)!;
  return [b.min, b.max];
};
const sorted = (v: number[]) => [...v].sort((a, b) => a - b);
const extents = (p: PartSpecPart) => {
  const [lo, hi] = box(p);
  return sorted([0, 1, 2].map((i) => hi[i]! - lo[i]!));
};
const VISUAL = new Set(['drawer_box', 'hanging_rod']);
const panelsOf = (parts: readonly PartSpecPart[]) => parts.filter((p) => !VISUAL.has(p.role));

/** G-06 (no shared volume), G-07 (declared contacts share a face) and G-08 on the part boxes. */
function contactProblems(parts: readonly PartSpecPart[], joins: readonly PartJoin[]) {
  const boxes = parts.map((p) => [p.id, box(p)] as const);
  const pairs = nearPairs(boxes, 0.5, 0.5);
  const meet = new Map(pairs.map((p) => [partPairKey(p.a, p.b), p.meeting]));
  const out: string[] = [];
  for (const p of pairs) if (p.meeting.intersection_mm3 > 0) out.push(`G-06 ${p.a} ${p.b}`);
  for (const j of declaredJoins(
    joins,
    parts.map((p) => p.id),
  ))
    if (!meet.get(partPairKey(j.a, j.b))?.face_contact) out.push(`G-07 ${j.a} ${j.b}`);
  const hung = new Set(['door', 'front', 'drawer_box', 'hanging_rod']);
  const fixed = parts.filter((p) => !hung.has(p.role)).map((p) => p.id);
  const edges = pairs.filter((p) => p.meeting.face_contact);
  if (fixed.length) for (const id of floatingParts(fixed, fixed[0]!, edges)) out.push(`G-08 ${id}`);
  return out;
}

/** The clear height under each shelf of a section, measured on the boxes (shelf id to mm). */
function clearUnder(parts: readonly PartSpecPart[], id: string): number {
  const p = parts.find((x) => x.id === id)!;
  const [lo] = box(p);
  const below = parts
    .filter((x) => /^(bottom|shelf_\d+)$/.test(x.id) && x.id !== id)
    .map((x) => box(x)[1][2])
    .filter((top) => top <= lo[2]);
  return lo[2] - Math.max(...below);
}

describe('AHS-P04.3 every section kind, hinged and sliding, with and without a loft', () => {
  const cases = SHUTTERS.flatMap((shutter) =>
    INSIDES.flatMap((inside) => [0, 450].map((loft) => [shutter, inside, loft] as const)),
  );
  it.each(cases)('%s %s, loft %i: same panels, same sizes, RT-9, contacts', (s, inside, loft) => {
    const r = one(inside, { shutter: s }, loft);
    const g = wardrobeModuleGeometry(r, 'm1');
    expect(g.parts, JSON.stringify(g.findings)).not.toBeNull();
    const parts = g.parts!;
    const cut = moduleParts(r, r.modules[0]!);
    // Acceptance 1: every wardrobeParts panel once, with identical length, width and thickness.
    const want = cut.flatMap((p) =>
      Array.from({ length: p.quantity }, () =>
        sorted([p.length_mm, p.width_mm, p.thickness_mm]).join('x'),
      ),
    );
    const panels = panelsOf(parts);
    expect(panels.map((p) => extents(p).join('x')).sort()).toEqual(want.sort());
    // Placement only: the same ids and sizes as the plain placement.
    const plain = moduleSolidParts(r, 'm1').parts!;
    expect(panels.map((p) => [p.id, extents(p)])).toEqual(plain.map((p) => [p.id, extents(p)]));
    // Acceptance 2, RT-9 on the spec boxes: the cut-list area equals the panel face area.
    const area = cut.reduce((t, p) => t + p.length_mm * p.width_mm * p.quantity, 0);
    const faces = panels.reduce((t, p) => t + extents(p)[1]! * extents(p)[2]!, 0);
    expect(Math.abs(faces - area) / area).toBeLessThan(1e-4);
    // The loft is its own section on the carcass top: its rows and its panels agree too.
    if (loft) {
      const rows = cut.filter((p) => p.name.startsWith('Loft'));
      const lp = panels.filter((p) => p.id.startsWith('loft_'));
      const la = rows.reduce((t, p) => t + p.length_mm * p.width_mm * p.quantity, 0);
      const lf = lp.reduce((t, p) => t + extents(p)[1]! * extents(p)[2]!, 0);
      expect(Math.abs(lf - la) / la).toBeLessThan(1e-4);
      for (const p of lp) expect(box(p)[0][2]).toBeGreaterThanOrEqual(F.wardrobe_height_mm.value);
    }
    // G-06 to G-08 on the boxes, and the family rules, are clean.
    expect(contactProblems(parts, WARDROBE_JOINS)).toEqual([]);
    expect(g.findings ?? []).toEqual([]);
  });
});

describe('AHS-P04.3 the inside', () => {
  it('long hanging: the shelf tops the hanging zone; its clear equals the wardrobe rule value', () => {
    for (const s of SHUTTERS) {
      const r = one('long_hanging', { shutter: s });
      const parts = wardrobeModuleGeometry(r, 'm1').parts!;
      const inner = wardrobeInner(r, r.modules[0]!);
      const clear = clearUnder(parts, 'shelf_1');
      // Acceptance 3: the clear in geometry is the `wardrobeInner` value (1,714 at the defaults).
      expect(clear).toBe(inner.hanging);
      expect(clear).toBe(F.wardrobe_height_mm.value - 2 * 18 - F.hanging_top_zone_mm.value);
      expect(clear).toBeGreaterThanOrEqual(F.long_hanging_min_mm.value);
      // The plain placement put the one shelf mid-height, through the hanging zone.
      const plain = moduleSolidParts(r, 'm1').parts!;
      expect(clearUnder(plain, 'shelf_1')).toBeLessThan(inner.hanging!);
    }
  });

  it('double hanging: two zones, the lower one the rule value, the upper one at least that', () => {
    const r = one('double_hanging');
    const parts = wardrobeModuleGeometry(r, 'm1').parts!;
    const h = wardrobeInner(r, r.modules[0]!).hanging!;
    expect(clearUnder(parts, 'shelf_1')).toBe(h);
    expect(clearUnder(parts, 'shelf_2')).toBeGreaterThanOrEqual(h);
    expect(clearUnder(parts, 'shelf_2') - h).toBeLessThanOrEqual(1);
    // At the defaults each rail hangs 848 mm, 2 mm under the 850 guide: the existing W3.04 CAB-18
    // warning says so, and this layer draws the rule value as it is, never stretched.
    expect(h).toBe(848);
    expect(h).toBeLessThan(F.double_hanging_min_mm.value);
  });

  it('acceptance 3: every rail lies inside its hanging zone, across the inside width', () => {
    for (const s of SHUTTERS)
      for (const inside of ['long_hanging', 'double_hanging'] as const) {
        const r = one(inside, { shutter: s }, 450);
        const parts = wardrobeModuleGeometry(r, 'm1').parts!;
        const rails = parts.filter((p) => p.role === 'hanging_rod');
        expect(rails.map((p) => p.id)).toEqual(
          inside === 'long_hanging' ? ['hanging_rail_1'] : ['hanging_rail_1', 'hanging_rail_2'],
        );
        const inner = wardrobeInner(r, r.modules[0]!);
        const shelfOver = ['shelf_1', 'shelf_2'];
        rails.forEach((rail, k) => {
          const [lo, hi] = box(rail);
          const over = box(
            parts.find((p) => p.id === (inside === 'long_hanging' ? 'shelf_1' : shelfOver[k]))!,
          );
          expect(hi[2] + WARDROBE_VISUAL_FIGURES.rail_drop_mm.value).toBe(over[0][2]);
          expect(
            lo[2] - (k === 0 ? 18 : box(parts.find((p) => p.id === 'shelf_1')!)[1][2]),
          ).toBeGreaterThan(0);
          // Side to side: the rail is the hardware list's rail length, `wardrobeInner` width.
          expect(hi[0] - lo[0]).toBe(inner.width);
          expect(rail.ops[0]).toMatchObject({ op: 'cyl', axis: 'x', segments: 32 });
          // Inside the hanging depth (the sliding track's 100 mm in front is left clear).
          expect(lo[1]).toBeGreaterThanOrEqual(F.back_mm.value);
          expect(hi[1]).toBeLessThanOrEqual(F.back_mm.value + inner.depth);
        });
      }
  });

  it('drawers: a box behind each inner drawer front, runner deep, inside the carcass; shelves above', () => {
    for (const depth of [300, 600, 800]) {
      const r = one('drawers', { depth_mm: depth });
      const parts = wardrobeModuleGeometry(r, 'm1').parts!;
      const boxes = parts.filter((p) => p.role === 'drawer_box');
      expect(boxes.map((p) => [p.id, p.parent])).toEqual([
        ['inner_drawer_1_box', 'inner_drawer_1'],
        ['inner_drawer_2_box', 'inner_drawer_2'],
        ['inner_drawer_3_box', 'inner_drawer_3'],
      ]);
      for (const b of boxes) {
        const [lo, hi] = box(b);
        const front = box(parts.find((p) => p.id === b.parent)!);
        expect(hi[1] - lo[1]).toBe(drawerRunnerLengthMm(depth));
        expect(hi[1]).toBe(front[0][1]);
        expect(lo[1]).toBeGreaterThanOrEqual(F.back_mm.value);
        expect([lo[0], hi[0]]).toEqual([front[0][0], front[1][0]]);
      }
      const stack = Math.max(...boxes.map((b) => box(b)[1][2]));
      for (const id of ['shelf_1', 'shelf_2'])
        expect(box(parts.find((p) => p.id === id)!)[0][2]).toBeGreaterThan(stack);
    }
  });

  it('a shelves section keeps its five evenly spaced shelves where they were', () => {
    const r = one('shelves');
    const parts = wardrobeModuleGeometry(r, 'm1').parts!;
    const plain = moduleSolidParts(r, 'm1').parts!;
    expect(panelsOf(parts).map(box)).toEqual(plain.map(box));
  });
});

describe('AHS-P04.3 shutters', () => {
  it('sliding: alternate sections on the front track, no shutter overlap drawn, PS-11 says why', () => {
    const r = run({
      shutter: 'sliding',
      length_mm: 2_400,
      modules: INSIDES.map((inside, i) => section(inside, 0, 600, `s${i + 1}`)),
    });
    const g = wardrobeRunGeometry(r);
    expect(g.parts).not.toBeNull();
    const doors = g.parts!.filter((p) => p.role === 'door');
    const front = F.back_mm.value + F.wardrobe_depth_mm.value;
    expect(doors.map((p) => [p.id, box(p)[0][1]])).toEqual([
      ['m1_door_1', front],
      ['m2_door_1', front + F.shutter_mm.value + F.shutter_gap_mm.value],
      ['m3_door_1', front],
      ['m4_door_1', front + F.shutter_mm.value + F.shutter_gap_mm.value],
    ]);
    // Edge to edge along the run: no two shutters share any width (no invented overlap).
    for (let k = 1; k < doors.length; k++)
      expect(box(doors[k]!)[0][0]).toBeGreaterThan(box(doors[k - 1]!)[1][0]);
    expect(g.findings.filter((f) => f.rule === 'PS-11')).toEqual([
      expect.objectContaining({
        severity: 'warning',
        message: expect.stringMatching(/^Size needed: .*overlap/),
      }),
    ]);
    expect(g.findings.some((f) => /\d+ mm overlap/.test(f.message))).toBe(false);
    expect(contactProblems(g.parts!, 'joins' in g ? g.joins : [])).toEqual([]);
  });

  it('hinged: shutters stay where the cabinet layer put them; no PS-11', () => {
    const r = run({
      length_mm: 1_600,
      modules: [section('long_hanging', 450, 800, 'a'), section('drawers', 0, 800, 'b')],
    });
    const g = wardrobeRunGeometry(r);
    const doors = g.parts!.filter((p) => p.role === 'door' && !p.id.includes('loft'));
    expect(doors.length).toBe(4);
    for (const d of doors) expect(box(d)[0][1]).toBe(F.back_mm.value + F.wardrobe_depth_mm.value);
    expect(g.findings.map((f) => f.rule)).toEqual(['PS-12']);
    expect(g.findings[0]!.message).toMatch(/estimates/);
  });

  it('front swing: hinged leaf width, inner drawer runner length, sliding none', () => {
    expect(wardrobeFrontSwing(one('shelves'), 'm1').mm).toBe(400 - F.shutter_gap_mm.value);
    expect(wardrobeFrontSwing(one('shelves', {}, 0, 450), 'm1').mm).toBe(450 - 3);
    expect(wardrobeFrontSwing(one('drawers', { shutter: 'sliding' }), 'm1').mm).toBe(
      drawerRunnerLengthMm(600),
    );
    expect(wardrobeFrontSwing(one('long_hanging', { shutter: 'sliding' }), 'm1').mm).toBe(0);
    expect(wardrobeFrontSwing(one('drawers', { depth_mm: 800 }, 0, 1000), 'm1').mm).toBe(750);
    const all = INSIDES.map((i) => wardrobeFrontSwing(one(i), 'm1'));
    for (const f of all)
      expect(`${f.basis} ${f.findings.map((x) => x.message).join(' ')}`).not.toMatch(/safe/i);
  });
});

describe('AHS-P04.3 run limits, both back ends', () => {
  it('heights 1,200 and 3,000, depths 300 and 800, widths 450 and 1,000, board 12 and 25, loft 0 and 1,200', () => {
    let n = 0;
    for (const height_mm of [1_200, 3_000])
      for (const depth_mm of [300, 800])
        for (const board_mm of [12, 25])
          for (const s of SHUTTERS)
            for (const loft of [0, 1_200]) {
              const modules = INSIDES.map((inside, i) =>
                section(inside, i % 2 ? loft : 0, i % 2 ? 1_000 : 450, `s${i + 1}`),
              );
              const r = run({
                height_mm,
                depth_mm,
                board_mm,
                shutter: s,
                length_mm: 2 * 1_000 + 2 * 450,
                modules,
              });
              const g = wardrobeRunGeometry(r);
              const tag = JSON.stringify({ height_mm, depth_mm, board_mm, s, loft });
              expect(g.parts, `${tag} ${JSON.stringify(g.findings)}`).not.toBeNull();
              expect(
                g.findings.filter((f) => f.severity === 'error'),
                tag,
              ).toEqual([]);
              expect(contactProblems(g.parts!, (g as { joins: PartJoin[] }).joins), tag).toEqual(
                [],
              );
              for (const be of ['manifold', 'ts-box'] as const) {
                const c = compilePart(
                  { kind: 'wardrobe_run', scene: scene(r, 4_000), run_id: 'wr' },
                  be,
                );
                expect(c.job, `${tag} ${be} ${JSON.stringify(c.findings)}`).not.toBeNull();
                expect(c.findings.filter((f) => f.severity === 'error')).toEqual([]);
              }
              n++;
            }
    expect(n).toBe(32);
  });

  it('a run over the part cap is refused whole (PS-01), never cut short', () => {
    const modules = Array.from({ length: 6 }, (_, i) => section('drawers', 450, 1_000, `s${i}`));
    const g = wardrobeRunGeometry(run({ length_mm: 6_000, modules }));
    expect(g.parts).toBeNull();
    expect(g.findings.map((f) => f.rule)).toEqual(['PS-01']);
  });

  it('a kitchen run is not a wardrobe run (PS-01)', () => {
    const r = run({
      family: 'kitchen',
      shutter: undefined,
      length_mm: 600,
      modules: [{ id: 'k1', kind: 'base', width_mm: 600 }],
    });
    expect(wardrobeRunGeometry(r)).toEqual({
      parts: null,
      findings: [expect.objectContaining({ rule: 'PS-01', severity: 'error' })],
    });
    const c = compilePart(input(r), 'manifold');
    expect(c.job).toBeNull();
  });

  it('visual off: panels only, no rails, drawer boxes or bevels', () => {
    const r = one('drawers', {}, 450);
    const g = wardrobeRunGeometry(r, { visual: false });
    expect(g.parts!.some((p) => VISUAL.has(p.role))).toBe(false);
    expect(g.parts!.every((p) => p.ops.length === 1 && p.ops[0]!.op === 'box')).toBe(true);
    // Visual on, the shutters carry the AHS-P04.2 wardrobe bevel and no handle groove.
    const on = wardrobeRunGeometry(r).parts!.find((p) => p.id === 'm1_door_1')!;
    expect(on.ops.map((o) => o.op)).toEqual(['box', 'bevel']);
  });

  it('a 2,400 mm wardrobe with 4 sections builds in under 5 ms median (asserted loosely at 25 ms)', () => {
    const r = run({
      length_mm: 2_400,
      modules: INSIDES.map((inside, i) => section(inside, 450, 600, `s${i}`)),
    });
    const times: number[] = [];
    for (let i = 0; i < 101; i++) {
      const t0 = performance.now();
      wardrobeRunGeometry(r);
      times.push(performance.now() - t0);
    }
    const median = sorted(times)[50]!;
    // eslint-disable-next-line no-console -- the measured figure goes into the record
    console.info(`wardrobeRunGeometry 4 sections median ${median.toFixed(3)} ms`);
    expect(median).toBeLessThan(25);
  });
});

describe('AHS-P04.3 family rules (G-12 errors)', () => {
  const r = one('drawers', {}, 0);
  const good = wardrobeModuleGeometry(r, 'm1').parts!;
  const move = (id: string, d: [number, number, number]) =>
    good.map((p) =>
      p.id === id
        ? {
            ...p,
            frame: {
              ...p.frame,
              at: p.frame.at.map((v, i) => v + d[i]!) as [number, number, number],
            },
          }
        : p,
    );
  it('a drawer box deeper than the carcass', () => {
    const f = wardrobeFamilyFindings(r, move('inner_drawer_1_box', [0, -30, 0]), []);
    expect(f).toEqual([
      expect.objectContaining({ rule: 'G-12', severity: 'error', part_id: 'inner_drawer_1_box' }),
    ]);
    expect(f[0]!.message).toMatch(/deeper than the carcass/);
  });
  it('a shelf above the carcass top', () => {
    const f = wardrobeFamilyFindings(r, move('shelf_2', [0, 0, 2_000]), []);
    expect(f.map((x) => [x.rule, x.part_id])).toEqual([['G-12', 'shelf_2']]);
    expect(f[0]!.message).toMatch(/above the carcass top/);
  });
  it('a rail outside its hanging zone', () => {
    const h = one('long_hanging');
    const g = wardrobeModuleGeometry(h, 'm1').parts!;
    const zone = {
      rail_id: 'hanging_rail_1',
      bottom: 18,
      top: 18 + wardrobeInner(h, h.modules[0]!).hanging!,
    };
    expect(wardrobeFamilyFindings(h, g, [zone])).toEqual([]);
    const up = g.map((p) =>
      p.id === 'hanging_rail_1'
        ? {
            ...p,
            frame: {
              ...p.frame,
              at: [p.frame.at[0], p.frame.at[1], zone.top] as [number, number, number],
            },
          }
        : p,
    );
    const f = wardrobeFamilyFindings(h, up, [zone]);
    expect(f.map((x) => [x.rule, x.part_id])).toEqual([['G-12', 'hanging_rail_1']]);
    expect(wardrobeFamilyFindings(h, g, [])).toHaveLength(1);
  });
});

describe('AHS-P04.3 negative cases ported from the research prototype (acceptance 4)', () => {
  it('n6_wardrobe_wider_than_wall: refused by checkCabinets (CAB-06), nothing written', () => {
    const r = run({
      length_mm: N6.run_mm,
      board_mm: N6.board_mm,
      modules: Array.from({ length: N6.modules }, (_, i) =>
        section('shelves', 0, N6.run_mm / N6.modules, `m${i + 1}`),
      ),
    });
    const c = compilePart(
      { kind: 'wardrobe_run', scene: scene(r, N6.wall_mm), run_id: 'wr' },
      'manifold',
    );
    expect(c.job).toBeNull();
    expect(c.findings).toEqual([
      expect.objectContaining({
        rule: 'CAB-06',
        message: expect.stringMatching(/past the end of its wall/),
      }),
    ]);
  });

  it('n10_too_many_drawers: a drawer count is not part of a W3.04 section; the strict schema refuses it', () => {
    const modules = [0, 1, 2].map((i) =>
      i + 1 === N10.section
        ? { ...section('drawers', 0, 800, `m${i + 1}`), drawer_count: N10.count }
        : section('shelves', 0, 800, `m${i + 1}`),
    );
    const s = scene(run({ length_mm: 2_400 }));
    const c = compilePart(
      {
        kind: 'wardrobe_run',
        scene: {
          ...s,
          cabinet_runs: [{ ...s.cabinet_runs![0]!, length_mm: 2_400, modules }],
        },
        run_id: 'wr',
      },
      'manifold',
    );
    expect(c.job).toBeNull();
    expect(c.findings.some((f) => f.rule === 'PS-01' && /drawer_count/.test(f.message))).toBe(true);
  });
});

describe('AHS-P04.3 the cabinet layer is unchanged for wardrobes', () => {
  it('cabinetModuleGeometry and the plain placement read no wardrobe layer', () => {
    const r = one('long_hanging', { shutter: 'sliding' }, 450);
    const plain = moduleSolidParts(r, 'm1').parts!;
    expect(cabinetModuleGeometry(r, 'm1', { visual: false }).parts).toEqual(plain);
    expect(cabinetModuleGeometry(r, 'm1').parts!.map(box)).toEqual(plain.map(box));
  });
});

describe('AHS-P04.3 golden', () => {
  it('a 2,400 mm sliding wardrobe, four insides, two lofts, compiles to the frozen program', async () => {
    const r = run({
      shutter: 'sliding',
      length_mm: 2_400,
      modules: INSIDES.map((inside, i) => section(inside, i % 2 === 0 ? 450 : 0, 600, `g${i + 1}`)),
    });
    const c = compilePart(input(r), 'manifold');
    expect(c.job, JSON.stringify(c.findings)).not.toBeNull();
    expect(c.findings.map((f) => `${f.rule} ${f.severity}`).sort()).toEqual([
      'PS-11 warning',
      'PS-12 warning',
    ]);
    for (let i = 0; i < 20; i++)
      expect(compilePart(input(r), 'manifold').job!.program).toBe(c.job!.program);
    await expect(c.job!.program).toMatchFileSnapshot(
      './__golden__/wardrobe_run_2400_sliding.solid-ops.json',
    );
  });
});
