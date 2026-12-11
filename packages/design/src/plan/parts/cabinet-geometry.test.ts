import { describe, expect, it } from 'vitest';
import {
  PlanScene,
  partBoxMm,
  partSpecUnionMm,
  type CabinetModuleKind,
  type GeometryBBoxMm,
  type InspectionReport,
  type PartSpecPart,
  type PlanCabinetRun,
} from '@tatva/contracts';
import { runsFromCandidate } from '../../modules/from-candidate';
import { placeModules } from '../../modules/geometry';
import { MODULE_LIBRARY } from '../../modules/library';
import { moduleParts } from '../../modules/parts';
import { analysePlan } from '../analyse';
import { blank, rect } from '../fixtures/wet-plans';
import { kitchenLayoutCandidates } from '../kitchen';
import { kitchenModuleGrid } from '../kitchen-modules';
import { moduleSolidParts } from './cabinet';
import {
  CABINET_JOINS,
  CABINET_VISUAL_FIGURES,
  cabinetModuleGeometry,
  cabinetRunGeometry,
} from './cabinet-geometry';
import { inspectionFindings } from './checks';
import { buildPartSpec } from './commands';
import { compilePart } from './compile';
import { declaredJoins, floatingParts, nearPairs, partPairKey } from './contacts';
import { FREE_CABINET_RANGES } from './families/free-cabinet';
import type { PartJoin } from './families/types';

/** AHS-P04.2: the cabinet geometry layer over W3.03 modules (doc 19 RT-9, doc 21 section 3.4). */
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

const KINDS = Object.keys(MODULE_LIBRARY) as CabinetModuleKind[];
const oneModule = (kind: CabinetModuleKind): PlanCabinetRun => {
  const width = MODULE_LIBRARY[kind].widths_mm[0] ?? 600;
  return run({
    tier: kind === 'wardrobe' ? 'base' : MODULE_LIBRARY[kind].tier,
    ...(kind === 'wardrobe' ? { family: 'wardrobe' as const } : {}),
    length_mm: width,
    modules: [{ id: 'm1', kind, width_mm: width }],
  });
};

const base600 = () => run({ length_mm: 600, modules: [{ id: 'm1', kind: 'base', width_mm: 600 }] });

const box = (p: PartSpecPart): GeometryBBoxMm => {
  const b = partBoxMm(p)!;
  return [b.min, b.max];
};
const sorted = (v: number[]) => [...v].sort((a, b) => a - b);
const extents = (p: PartSpecPart) => {
  const [lo, hi] = box(p);
  return sorted([0, 1, 2].map((i) => hi[i]! - lo[i]!));
};

/** G-06 (no shared volume), G-07 (declared contacts share a face) and G-08 on plain boxes. */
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
  const hung = new Set(['door', 'front', 'drawer_box']);
  const fixed = parts.filter((p) => !hung.has(p.role)).map((p) => p.id);
  const edges = pairs.filter((p) => p.meeting.face_contact);
  if (fixed.length) for (const id of floatingParts(fixed, fixed[0]!, edges)) out.push(`G-08 ${id}`);
  return out;
}

describe('AHS-P04.2 module geometry: one placed panel per cut-list piece', () => {
  it.each(KINDS)('%s at its default width: same panels, same sizes, visual on', (kind) => {
    const r = oneModule(kind);
    const g = cabinetModuleGeometry(r, 'm1');
    const cut = moduleParts(r, r.modules[0]!);
    if (!g.parts) {
      expect(cut).toEqual([]);
      return;
    }
    // Acceptance 1: every CabinetPart once, with identical length, width and thickness.
    const want = cut.flatMap((p) =>
      Array.from({ length: p.quantity }, () =>
        sorted([p.length_mm, p.width_mm, p.thickness_mm]).join('x'),
      ),
    );
    const panels = g.parts.filter((p) => p.role !== 'drawer_box');
    expect(panels.map((p) => extents(p).join('x')).sort()).toEqual(want.sort());
    // The visual items never move or resize a panel: the boxes equal the plain placement.
    const plain = moduleSolidParts(r, 'm1').parts!;
    expect(panels.map((p) => [p.id, box(p)])).toEqual(plain.map((p) => [p.id, box(p)]));
    // RT-9 on the spec boxes: the cut-list area equals the panel face area (two largest extents).
    const area = cut.reduce((t, p) => t + p.length_mm * p.width_mm * p.quantity, 0);
    const faces = panels.reduce((t, p) => t + extents(p)[1]! * extents(p)[2]!, 0);
    expect(Math.abs(faces - area) / area).toBeLessThan(1e-4);
    // Declared contacts hold, nothing overlaps, no fixed panel floats.
    expect(contactProblems(g.parts, CABINET_JOINS)).toEqual([]);
  });

  it('wardrobe sections with a loft and drawers: contacts hold too', () => {
    for (const inside of ['long_hanging', 'double_hanging', 'shelves', 'drawers'] as const) {
      const r = run({
        family: 'wardrobe',
        modules: [{ id: 'm1', kind: 'wardrobe', width_mm: 800, inside, loft_mm: 450 }],
      });
      const g = cabinetModuleGeometry(r, 'm1');
      expect(contactProblems(g.parts!, CABINET_JOINS), inside).toEqual([]);
    }
  });

  it('the doc 22 section 8a base module 600: the hand table matches the code output', () => {
    const r = base600();
    const rows = moduleParts(r, r.modules[0]!).map((p) => [
      p.name,
      p.length_mm,
      p.width_mm,
      p.thickness_mm,
      p.quantity,
    ]);
    // The hand table's two "top rails" are the code's front and back rail; every size agrees.
    expect(rows).toEqual([
      ['Side', 720, 560, 18, 2],
      ['Bottom', 564, 560, 18, 1],
      ['Front rail', 564, 100, 18, 1],
      ['Back rail', 564, 100, 18, 1],
      ['Back', 720, 600, 6, 1],
      ['Shelf', 564, 540, 18, 1],
      ['Shutter', 717, 297, 18, 2],
    ]);
    const g = cabinetModuleGeometry(r, 'm1');
    const area = (id: string) => {
      const e = extents(g.parts!.find((p) => p.id === id)!);
      return e[1]! * e[2]!;
    };
    // Q-BOARD-AREA in doc 22: carcass 1.5396 m2, back 0.4320, shutters 0.4259 (two leaves).
    const carcass = ['side_l', 'side_r', 'bottom', 'rail_front', 'rail_back', 'shelf_1'];
    expect(carcass.reduce((t, id) => t + area(id), 0) / 1e6).toBeCloseTo(1.5396, 4);
    expect(area('back') / 1e6).toBeCloseTo(0.432, 4);
    expect((area('door_1') + area('door_2')) / 1e6).toBeCloseTo(0.4259, 4);
  });

  it('visual items: bevel and handle recess on fronts, a drawer shell per drawer front', () => {
    const base = cabinetModuleGeometry(base600(), 'm1').parts!;
    const door = base.find((p) => p.id === 'door_1')!;
    expect(door.ops).toEqual([
      { op: 'box', size: [297, 18, 717] },
      { op: 'bevel', edges: 'vertical', r: CABINET_VISUAL_FIGURES.shutter_bevel_mm.value },
      // Along the top edge of a floor unit's shutter, overshooting the faces it opens by 1 mm.
      { op: 'cut_box', at: [-1, 12, 687], size: [299, 7, 31] },
    ]);
    const wall = cabinetModuleGeometry(oneModule('wall'), 'm1').parts!;
    expect(wall.find((p) => p.id === 'door_1')!.ops[2]).toMatchObject({ at: [-1, 12, -1] });
    const drawers = cabinetModuleGeometry(oneModule('drawer_base'), 'm1').parts!;
    const shells = drawers.filter((p) => p.role === 'drawer_box');
    expect(shells.map((p) => [p.id, p.parent])).toEqual([
      ['drawer_front_1_box', 'drawer_front_1'],
      ['drawer_front_2_box', 'drawer_front_2'],
      ['drawer_front_3_box', 'drawer_front_3'],
    ]);
    expect(shells.every((p) => p.ops[1]?.op === 'cut_box')).toBe(true);
    // Bevel 0 draws none; over 3 mm is refused.
    const flat = cabinetModuleGeometry(oneModule('base'), 'm1', { bevel_mm: 0 }).parts!;
    expect(flat.find((p) => p.id === 'door_1')!.ops.map((o) => o.op)).toEqual(['box', 'cut_box']);
    expect(() => cabinetModuleGeometry(oneModule('base'), 'm1', { bevel_mm: 4 })).toThrow(
      RangeError,
    );
    // Visual off: exactly the plain placement.
    expect(cabinetModuleGeometry(oneModule('drawer_base'), 'm1', { visual: false })).toEqual(
      moduleSolidParts(oneModule('drawer_base'), 'm1'),
    );
  });

  it('every visual item is labelled an estimate', () => {
    for (const f of Object.values(CABINET_VISUAL_FIGURES)) expect(f.basis).toBe('estimate');
  });
});

/** `from-candidate.ts`' own map from a grid unit to the cabinet it fixes in the floor run. */
const FLOOR_KIND: Record<string, CabinetModuleKind | undefined> = {
  sink_base: 'sink_base',
  hob_base: 'hob_base',
  fridge_tall: 'appliance_housing',
  corner_blind: 'corner_base',
};

/** The L-shaped kitchen of `modules/checks.test.ts`, filled from its module grid. */
function kitchen() {
  const p = rect(blank(), 0, 0, 3_600, 2_400, 'Kitchen', 'kitchen');
  const an = analysePlan(p);
  const cand = kitchenLayoutCandidates(p, an, p.rooms[0]!.id).candidates.find(
    (c) => c.kind === 'l_shape' && c.fits,
  )!;
  const made = runsFromCandidate(cand, an, p.levels[0]!.id, 'k');
  return { p, cand, runs: made.runs };
}

describe('AHS-P04.2 run geometry', () => {
  it('module positions along a run equal the kitchenModuleGrid output to 0 mm', () => {
    const { cand, runs } = kitchen();
    const grid = kitchenModuleGrid(cand);
    expect(grid.reason).toBeFalsy();
    let matched = 0;
    for (const r of runs) {
      const g = cabinetRunGeometry(r);
      if (!g.parts) throw new Error('run refused');
      // Module count and starts: the sums of the widths, in run order.
      expect(g.modules.length).toBe(r.modules.length);
      let t = 0;
      g.modules.forEach((m, i) => {
        expect(m.start_mm).toBe(t);
        expect(m.width_mm).toBe(r.modules[i]!.width_mm);
        t += m.width_mm;
        // Each module's side stands at its start (when it has one).
        const side = g.parts.find((p) => p.id === `${m.prefix}side_l`);
        if (side) expect(box(side)[0][0]).toBe(m.start_mm);
      });
      if (r.tier !== 'base') continue;
      // The grid's fixed floor units (sink, hob, fridge, blind corner): same kind, start and
      // width in the run's geometry. A run laid against its wall the other way is mirrored.
      const index = Number(/-b(\d+)$/.exec(r.id)![1]) - 1;
      let orientation: boolean | undefined;
      for (const gm of grid.modules.filter((x) => x.run === index)) {
        const kind = FLOOR_KIND[gm.kind];
        if (!kind) continue;
        const at = (flip: boolean) =>
          flip ? r.length_mm - gm.start_mm - gm.width_mm : gm.start_mm;
        const hits = [false, true].map((flip) =>
          g.modules.some(
            (m, i) =>
              r.modules[i]!.kind === kind && m.start_mm === at(flip) && m.width_mm === gm.width_mm,
          ),
        );
        // One orientation per run: the first grid unit decides it, every other unit must agree.
        orientation ??= hits[0] ? false : true;
        expect(hits[orientation ? 1 : 0], `${gm.kind} at ${gm.start_mm} in ${r.id}`).toBe(true);
        matched++;
      }
    }
    expect(matched).toBeGreaterThan(0);
  });

  it('a filled kitchen: nothing overlaps and every declared contact holds, plinth and counter too', () => {
    const { runs } = kitchen();
    for (const r of runs) {
      const g = cabinetRunGeometry(r);
      if (!g.parts) throw new Error('run refused');
      const problems = contactProblems(g.parts, g.joins).filter((x) => !x.startsWith('G-08'));
      expect(problems, r.id).toEqual([]);
      if (r.tier === 'base') {
        expect(g.parts.some((p) => p.role === 'plinth')).toBe(true);
        expect(g.parts.some((p) => p.id.startsWith('counter_'))).toBe(true);
      } else
        expect(g.parts.some((p) => p.role === 'plinth' || p.id.startsWith('counter_'))).toBe(false);
      // Raw module ids never become part ids.
      for (const m of r.modules) expect(g.parts.some((p) => p.id.includes(m.id))).toBe(false);
    }
  });

  const sinkRun = () =>
    run({
      length_mm: 2400,
      modules: [
        { id: 'a', kind: 'base', width_mm: 600 },
        { id: 'b', kind: 'sink_base', width_mm: 900 },
        { id: 'c', kind: 'hob_base', width_mm: 900 },
      ],
    });

  it('a sink or hob without a product template: "size needed", and no cut-out', () => {
    const g = cabinetRunGeometry(sinkRun());
    if (!g.parts) throw new Error('run refused');
    expect(g.findings.map((f) => [f.rule, f.severity])).toEqual([
      ['PS-11', 'warning'],
      ['PS-11', 'warning'],
    ]);
    expect(g.findings[0]!.message).toMatch(/^Size needed: the sink cut-out/);
    expect(g.findings[1]!.message).toMatch(/^Size needed: the hob cut-out/);
    const counter = g.parts.find((p) => p.id === 'counter_1')!;
    expect(counter.ops.map((o) => o.op)).toEqual(['box']);
  });

  it('with a template: one exact cut-out through the slab, overshooting top and bottom', () => {
    const g = cabinetRunGeometry(sinkRun(), {
      cutouts: [{ module_id: 'b', width_mm: 760, depth_mm: 460 }],
    });
    if (!g.parts) throw new Error('run refused');
    const counter = g.parts.find((p) => p.id === 'counter_1')!;
    expect(counter.ops[1]).toEqual({
      op: 'cut_box',
      at: [600 + 70, 75, -1],
      size: [760, 460, CABINET_VISUAL_FIGURES.counter_slab_mm.value + 2],
    });
    expect(g.findings.map((f) => f.message)).toEqual([
      expect.stringMatching(/^Size needed: the hob/),
    ]);
    // A template wider than its module is not cut.
    const wide = cabinetRunGeometry(sinkRun(), {
      cutouts: [{ module_id: 'b', width_mm: 900, depth_mm: 460 }],
    });
    expect(wide.findings[0]!.message).toMatch(/does not fit module 2/);
  });

  it('compiles through both back ends; visual off is the modules side by side', () => {
    const { p, runs } = kitchen();
    const scene = PlanScene.parse({ ...p, cabinet_runs: runs });
    for (const r of runs) {
      for (const be of ['manifold', 'ts-box'] as const) {
        const c = compilePart({ kind: 'cabinet_run', scene, run_id: r.id }, be);
        expect(c.job, `${r.id} ${be} ${JSON.stringify(c.findings)}`).not.toBeNull();
        expect(c.findings.filter((f) => f.severity === 'error')).toEqual([]);
      }
      const plain = cabinetRunGeometry(r, { visual: false });
      if (!plain.parts) throw new Error('run refused');
      const placed = placeModules(r, null);
      const want = plain.modules.flatMap((m, i) =>
        (moduleSolidParts(r, m.module_id).parts ?? []).map((x) => {
          const [lo, hi] = box(x);
          const shift = [m.start_mm, 0, placed[i]!.bottom_mm];
          return [
            m.prefix + x.id,
            lo.map((v, k) => v + shift[k]!),
            hi.map((v, k) => v + shift[k]!),
          ];
        }),
      );
      expect(plain.parts.map((x) => [x.id, ...box(x)])).toEqual(want);
    }
  });

  it('refuses a run with more parts than one frame draws (PS-01), never cuts it short', () => {
    const modules = Array.from({ length: 14 }, (_, i) => ({
      id: `d${i}`,
      kind: 'drawer_base' as const,
      width_mm: 400,
    }));
    const g = cabinetRunGeometry(run({ length_mm: 5600, modules }));
    expect(g.parts).toBeNull();
    expect(g.findings[0]!.rule).toBe('PS-01');
  });

  it('counters are numbered by id: a housing in the run takes no counter number', () => {
    const g = cabinetRunGeometry(
      run({
        length_mm: 2400,
        modules: [
          { id: 'a', kind: 'base', width_mm: 600 },
          { id: 'h', kind: 'appliance_housing', width_mm: 600 },
          { id: 'b', kind: 'base', width_mm: 600 },
          { id: 't', kind: 'tall', width_mm: 600 },
        ],
      }),
    );
    if (!g.parts) throw new Error('run refused');
    expect(g.parts.filter((p) => p.id.startsWith('counter_')).map((p) => p.id)).toEqual([
      'counter_1',
      'counter_2',
    ]);
    expect(contactProblems(g.parts, g.joins).filter((x) => !x.startsWith('G-08'))).toEqual([]);
  });

  it('a template size that is not a positive whole number is "size needed", never cut', () => {
    for (const bad of [0, -10, 760.5, Number.NaN])
      for (const key of ['width_mm', 'depth_mm'] as const) {
        const tpl = { module_id: 'b', width_mm: 760, depth_mm: 460, [key]: bad };
        const g = cabinetRunGeometry(sinkRun(), { cutouts: [tpl] });
        if (!g.parts) throw new Error('run refused');
        expect(g.parts.find((p) => p.id === 'counter_1')!.ops.map((o) => o.op)).toEqual(['box']);
        expect(g.findings[0]!.message).toMatch(/^Size needed: the sink cut-out size does not fit/);
      }
  });

  it('every kind at every allowed width, board 12 and 25: compiles clean, contacts hold', () => {
    let n = 0;
    for (const kind of KINDS.filter((k) => k !== 'wardrobe' && k !== 'open'))
      for (const width_mm of kind === 'filler' ? [25, 150] : MODULE_LIBRARY[kind].widths_mm)
        for (const board_mm of [12, 25]) {
          const r = run({
            tier: MODULE_LIBRARY[kind].tier,
            board_mm,
            length_mm: width_mm,
            modules: [{ id: 'm1', kind, width_mm }],
          });
          const g = cabinetRunGeometry(r);
          if (!g.parts) throw new Error(`${kind} ${width_mm} refused`);
          const label = `${kind} ${width_mm} board ${board_mm}`;
          expect(
            contactProblems(g.parts, g.joins).filter((x) => !x.startsWith('G-08')),
            label,
          ).toEqual([]);
          // A wall run starts 1,450 mm up; a spec frame starts at 0, so move the parts down.
          const lo = partSpecUnionMm(g.parts)!.min;
          const parts = g.parts.map((x) => ({
            ...x,
            frame: {
              ...x.frame,
              at: x.frame.at.map((v, i) => v - lo[i]!) as [number, number, number],
            },
          }));
          const spec = {
            schema: 'part-spec-1',
            family: 'free_cabinet',
            family_version: 'free_cabinet@1',
            params: {},
            parts,
            envelope: partSpecUnionMm(parts)!.max,
          };
          // Compile-time checks (PS-06 cut faces, PS-07 bevel radius) on the parts themselves.
          const c = compilePart({ kind: 'spec', spec }, 'manifold');
          expect(c.job, `${label} ${JSON.stringify(c.findings.slice(0, 2))}`).not.toBeNull();
          expect(
            c.findings.filter((f) => f.severity === 'error'),
            label,
          ).toEqual([]);
          n++;
        }
    expect(n).toBeGreaterThan(50);
  });

  it('a 10-module run builds in under 5 ms median (asserted loosely at 25 ms)', () => {
    const modules = Array.from({ length: 10 }, (_, i) => ({
      id: `u${i}`,
      kind: (['base', 'drawer_base', 'sink_base', 'hob_base'] as const)[i % 4]!,
      width_mm: 600,
    }));
    const r = run({ length_mm: 6000, modules });
    const times: number[] = [];
    for (let i = 0; i < 101; i++) {
      const t0 = performance.now();
      cabinetRunGeometry(r);
      times.push(performance.now() - t0);
    }
    const median = sorted(times)[50]!;
    // eslint-disable-next-line no-console -- the measured figure goes into the record
    console.info(`cabinetRunGeometry 10 modules median ${median.toFixed(3)} ms`);
    expect(median).toBeLessThan(25);
  });
});

describe('AHS-P04.2 free_cabinet declares the run cabinet contacts (closes the AHS-P02.8 gap)', () => {
  const corners = (k: keyof typeof FREE_CABINET_RANGES) => [
    FREE_CABINET_RANGES[k].min,
    FREE_CABINET_RANGES[k].max,
  ];
  it('G-06, G-07 and G-08 are clean on the promised boxes at every range corner', () => {
    let n = 0;
    for (const overall_width of corners('overall_width'))
      for (const overall_depth of corners('overall_depth'))
        for (const overall_height of corners('overall_height'))
          for (const board_thickness of corners('board_thickness')) {
            const params = { overall_width, overall_depth, overall_height, board_thickness };
            const { spec } = buildPartSpec('free_cabinet', params);
            const inspection: InspectionReport = {
              executor_id: 'ts-box',
              executor_version: 'test',
              parts: spec.parts.map((p) => ({
                part_id: p.id,
                bbox_mm: box(p),
                volume_mm3: 0,
                faces: 12,
                watertight: true,
                non_manifold_edges: 0,
                boundary_edges: 0,
              })),
              contacts: [],
              envelope_mm: [[0, 0, 0], spec.envelope],
            } as unknown as InspectionReport;
            const f = inspectionFindings('fc', spec, inspection).filter((x) =>
              ['G-06', 'G-07', 'G-08'].includes(x.rule_id),
            );
            expect(f, JSON.stringify(params)).toEqual([]);
            n++;
          }
    expect(n).toBe(16);
  });
});

describe('AHS-P04.2 golden', () => {
  it('a 2,400 mm base run (base, drawer, sink, hob) compiles to the frozen program', async () => {
    const { p, runs } = kitchen();
    const host = runs.find((r) => r.tier === 'base')!;
    const golden: PlanCabinetRun = {
      ...host,
      id: 'golden',
      length_mm: 2400,
      modules: [
        { id: 'g1', kind: 'base', width_mm: 600 },
        { id: 'g2', kind: 'drawer_base', width_mm: 600 },
        { id: 'g3', kind: 'sink_base', width_mm: 600 },
        { id: 'g4', kind: 'hob_base', width_mm: 600 },
      ],
    };
    const scene = PlanScene.parse({ ...p, cabinet_runs: [golden] });
    const c = compilePart({ kind: 'cabinet_run', scene, run_id: 'golden' }, 'manifold');
    expect(c.job, JSON.stringify(c.findings)).not.toBeNull();
    // Only the two "size needed" warnings (sink, hob): no error, no stock-board or bevel note.
    expect([...new Set(c.findings.map((f) => `${f.rule} ${f.severity}`))].sort()).toEqual([
      'PS-11 warning',
    ]);
    for (let i = 0; i < 20; i++)
      expect(
        compilePart({ kind: 'cabinet_run', scene, run_id: 'golden' }, 'manifold').job!.program,
      ).toBe(c.job!.program);
    await expect(c.job!.program).toMatchFileSnapshot(
      './__golden__/cabinet_run_base_2400.solid-ops.json',
    );
  });
});
