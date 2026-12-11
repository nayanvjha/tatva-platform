import { describe, expect, it } from 'vitest';
import {
  type GeometryBBoxMm,
  type InspectionReport,
  type PartFinding,
  PartCheckReport,
  type PartSpec,
  type PlanScene,
} from '@tatva/contracts';
import { blank, rect, wallAt } from '../fixtures/wet-plans';
import {
  brokenAssemblies,
  deskSpec,
  inspectionFor,
  shelfSpec,
  storageSpec,
  withPart,
} from './__fixtures__/broken-assemblies';
import { IR_NEGATIVE_TABLE, N6 } from './__fixtures__/ir-negative';
import { planWithTable } from './__fixtures__/plan-with-table';
import {
  analyticVolume,
  inspectionFindings,
  partChecks,
  planCheckFindings,
  refusalFindings,
  specRuleFindings,
} from './checks';
import { applyPartCommand, buildPartSpec } from './commands';
import { compilePart } from './compile';
import { boxMeeting, declaredJoins, floatingParts } from './contacts';
import { PartSpecError } from './errors';

/**
 * AHS-P02.8 acceptance 1: every layer 2 rule (G-02 to G-09) and the layer 1 and 3 entry points have
 * a pass and a fail case; edge-only contact is flagged by G-07, not by the watertight flag; the
 * doc 20 broken assemblies each give their finding; the nl-trial control cases are refused before
 * any geometry.
 */

const rules = (f: readonly PartFinding[]) => f.map((x) => x.rule_id);
const errors = (f: readonly PartFinding[]) => f.filter((x) => x.severity === 'error');
const l2 = (spec: PartSpec, inspection: InspectionReport) =>
  inspectionFindings('piece_1', spec, inspection);
const edit = (r: InspectionReport, id: string, change: Partial<InspectionReport['parts'][0]>) => ({
  ...r,
  parts: r.parts.map((p) => (p.part_id === id ? { ...p, ...change } : p)),
});
const shift = (b: GeometryBBoxMm, axis: number, by: number): GeometryBBoxMm => {
  const lo = [...b[0]] as [number, number, number];
  const hi = [...b[1]] as [number, number, number];
  lo[axis] = lo[axis]! + by;
  hi[axis] = hi[axis]! + by;
  return [lo, hi];
};

describe('layer 2 on a clean inspection (the pass case of every G rule)', () => {
  it.each([
    ['table with a drawer', deskSpec],
    ['shelf unit', shelfSpec],
    ['storage with a drawer', storageSpec],
    ['free cabinet', () => buildPartSpec('free_cabinet', {}).spec],
    // AHS-P04.1: the desk with every option, and the chair.
    [
      'desk@1 with a pedestal, drawers, a return and a grommet',
      () =>
        buildPartSpec('desk', {
          pedestal: 'left',
          drawers: 4,
          return_length: 800,
          return_side: 'right',
          cable_cutout: 'grommet_60',
        }).spec,
    ],
    ['desk@1 plain', () => buildPartSpec('desk', {}).spec],
    ['chair@1', () => buildPartSpec('chair', {}).spec],
  ])('%s: no layer 2 finding', (_n, make) => {
    const spec = make();
    expect(l2(spec, inspectionFor(spec))).toEqual([]);
  });
});

describe('layer 2 fail cases', () => {
  const spec = deskSpec();
  const clean = inspectionFor(spec);

  it('G-02: an open or non-manifold part is an error', () => {
    const f = l2(spec, edit(clean, 'top', { watertight: false, boundary_edges: 4 }));
    expect(f).toMatchObject([{ rule_id: 'G-02', part_id: 'top', severity: 'error', measured: 4 }]);
  });

  it('G-03: a part box off by more than 0.01 mm, a missing part and an extra part', () => {
    const leg = clean.parts.find((p) => p.part_id === 'leg_fl')!;
    expect(
      rules(l2(spec, edit(clean, 'leg_fl', { bbox_mm: shift(leg.bbox_mm, 0, 0.005) }))),
    ).toEqual([]);
    const off = l2(spec, edit(clean, 'leg_fl', { bbox_mm: shift(leg.bbox_mm, 0, 0.02) }));
    expect(off.find((x) => x.rule_id === 'G-03')).toMatchObject({
      part_id: 'leg_fl',
      allowed: 0.01,
      unit: 'mm',
    });
    const missing = l2(spec, {
      ...clean,
      parts: clean.parts.filter((p) => p.part_id !== 'drawer'),
    });
    expect(missing.find((x) => x.rule_id === 'G-03')?.message).toMatch(/missing/);
    const extra = l2(spec, { ...clean, parts: [...clean.parts, { ...leg, part_id: 'ghost' }] });
    expect(extra.find((x) => x.rule_id === 'G-03')?.part_id).toBe('ghost');
  });

  it('G-04: an outer box off the envelope, and a scale other than 1', () => {
    const env = clean.envelope_mm!;
    const f = l2(spec, { ...clean, envelope_mm: [env[0], [env[1][0] + 2, env[1][1], env[1][2]]] });
    expect(rules(f)).toEqual(['G-04', 'G-04']);
    expect(f[1]).toMatchObject({ unit: 'ratio', allowed: 1 });
    expect(rules(l2(spec, { ...clean, envelope_mm: null }))).toEqual(['G-04']);
  });

  it('G-05: a planar volume off by more than 1e-9 relative; a cut tray uses the analytic volume', () => {
    const drawer = spec.parts.find((p) => p.id === 'drawer')!;
    const v = analyticVolume(drawer)!;
    const [, cut] = drawer.ops;
    expect(cut?.op).toBe('cut_box');
    expect(v).toBeLessThan(500 * 400 * 100);
    const f = l2(spec, edit(clean, 'drawer', { volume_mm3: v * (1 + 1e-6) }));
    expect(f).toMatchObject([{ rule_id: 'G-05', part_id: 'drawer', unit: 'ratio' }]);
    // The ts-box fallback draws plain boxes, so G-05 is not checked on its report.
    expect(
      l2(spec, { ...edit(clean, 'drawer', { volume_mm3: 1 }), executor_id: 'ts-box' }),
    ).toEqual([]);
    // A bevelled top has no planar analytic volume.
    expect(
      analyticVolume({
        ...drawer,
        ops: [
          { op: 'box', size: [10, 10, 10] },
          { op: 'bevel', edges: 'vertical', r: 2 },
        ],
      }),
    ).toBeNull();
  });

  it('G-06: an unintended overlap over 1 mm³ is an error; a declared joint is not', () => {
    const [legs] = brokenAssemblies();
    const f = l2(legs!.spec, legs!.inspection);
    expect(errors(f).find((x) => x.rule_id === 'G-06')).toMatchObject({
      part_id: 'leg_fl',
      other_part_id: 'leg_fr',
      unit: 'mm3',
      allowed: 1,
    });
    // An overlap of 1 mm³ or less is float noise.
    expect(
      boxMeeting(
        [
          [0, 0, 0],
          [10, 10, 10],
        ],
        [
          [9.99, 0, 0],
          [20, 10, 10],
        ],
        0.5,
      ).intersection_mm3,
    ).toBeLessThanOrEqual(1);
    expect(declaredJoins([{ a: '^a$', b: '^b$', kind: 'joint' }], ['a', 'b'])).toEqual([
      { a: 'a', b: 'b', kind: 'joint', load_path: false },
    ]);
  });

  it('G-07: a leg 2 mm under the top is an error (load path); the drawer 2 mm under it is a warning', () => {
    const leg = clean.parts.find((p) => p.part_id === 'leg_bl')!;
    const gap = l2(spec, edit(clean, 'leg_bl', { bbox_mm: shift(leg.bbox_mm, 2, -2) }));
    expect(gap.find((x) => x.rule_id === 'G-07')).toMatchObject({
      severity: 'error',
      part_id: 'leg_bl',
      other_part_id: 'top',
      measured: 2,
      allowed: 0.5,
    });
    // 0.4 mm is within the proposed 0.5 mm tolerance (G-03 still sees the moved box).
    const near = l2(spec, edit(clean, 'leg_bl', { bbox_mm: shift(leg.bbox_mm, 2, -0.4) }));
    expect(rules(near)).not.toContain('G-07');
    const drawer = clean.parts.find((p) => p.part_id === 'drawer')!;
    const d = l2(spec, edit(clean, 'drawer', { bbox_mm: shift(drawer.bbox_mm, 2, -2) }));
    expect(d.find((x) => x.rule_id === 'G-07')?.severity).toBe('warning');
  });

  it('edge-only contact passes the watertight flag but is flagged by G-07, not G-02', () => {
    // The leg slid out to the top's corner: it meets the top only along an edge.
    const top = clean.parts.find((p) => p.part_id === 'top')!;
    const leg = clean.parts.find((p) => p.part_id === 'leg_bl')!;
    const side = leg.bbox_mm[1][0] - leg.bbox_mm[0][0];
    const edgeBox: GeometryBBoxMm = [
      [top.bbox_mm[0][0] - side, leg.bbox_mm[0][1], leg.bbox_mm[0][2]],
      [top.bbox_mm[0][0], leg.bbox_mm[1][1], leg.bbox_mm[1][2]],
    ];
    const r = edit(clean, 'leg_bl', { bbox_mm: edgeBox, watertight: true });
    expect(r.parts.every((p) => p.watertight && p.non_manifold_edges === 0)).toBe(true);
    const f = l2(spec, r);
    expect(rules(f)).not.toContain('G-02');
    expect(f.find((x) => x.rule_id === 'G-07')).toMatchObject({
      severity: 'error',
      message: expect.stringMatching(/only along an edge/),
    });
    expect(boxMeeting(edgeBox, top.bbox_mm, 0.5)).toMatchObject({ gap_mm: 0, face_contact: false });
  });

  it('G-08: a part that reaches nothing is a warning; hung parts (drawers) are not reported', () => {
    const [, floating] = brokenAssemblies();
    const f = l2(floating!.spec, floating!.inspection);
    expect(f.find((x) => x.rule_id === 'G-08')).toMatchObject({
      part_id: 'shelf_1',
      severity: 'warning',
    });
    expect(floatingParts(['a', 'b', 'c'], 'a', [{ a: 'a', b: 'b' }])).toEqual(['c']);
  });

  it('G-09: more than 20,000 faces on a part is an error', () => {
    expect(rules(l2(spec, edit(clean, 'top', { faces: 20_000 })))).toEqual([]);
    expect(l2(spec, edit(clean, 'top', { faces: 20_001 }))).toMatchObject([
      { rule_id: 'G-09', measured: 20_001, allowed: 20_000 },
    ]);
  });
});

describe('doc 20 section 8 broken assemblies (fixtures for AHS-P04.6)', () => {
  it.each(brokenAssemblies().map((b) => [b.name, b] as const))('%s', (_n, b) => {
    const f = l2(b.spec, b.inspection);
    expect(
      f.some((x) => x.rule_id === b.rule && (x.part_id === b.part || x.other_part_id === b.part)),
      JSON.stringify(f.map((x) => x.id)),
    ).toBe(true);
  });
});

describe('layer 1: spec rules, and refusals before any geometry', () => {
  it('a generated spec has no layer 1 error; a tampered spec has one (PS-05, PS-14)', () => {
    const spec = deskSpec();
    expect(errors(specRuleFindings('t', spec))).toEqual([]);
    const shelf = shelfSpec();
    const out = withPart(shelf, 'shelf_1', (p) => ({
      ...p,
      frame: { ...p.frame, at: [p.frame.at[0], p.frame.at[1], 5_000] },
    }));
    // The shelf now sits above the carcass: PS-14 containment (an error, the family marks it).
    expect(errors(specRuleFindings('s', out)).map((x) => x.rule_id)).toContain('PS-14');
  });

  it.each([
    ['n3 cm typed as mm', 'n3_cm_values_out_of_range', 'PS-03'],
    ['n5 drawer too wide', 'n5_drawer_too_wide', 'G-12'],
    ['n9 radius exposing legs', 'n9_radius_exposes_leg', 'G-12'],
  ])('%s: refused with %s and no geometry job', (_n, key, rule) => {
    const params = IR_NEGATIVE_TABLE[key]!.params;
    expect(compilePart({ kind: 'family', family: 'table', params }, 'manifold').job).toBeNull();
    let err: unknown;
    try {
      buildPartSpec('table', params as never);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(PartSpecError);
    const f = refusalFindings('table_1', err as PartSpecError);
    expect(f.some((x) => x.rule_id === rule && x.layer === 1 && x.severity === 'error')).toBe(true);
  });

  it('wardrobe longer than its wall: refused by the cabinet rules (CAB-06) with no job', () => {
    const plan = rect(blank(), 0, 0, N6.wall_mm, 3_000, 'Bedroom', 'bedroom');
    const w = wallAt(plan, N6.wall_mm / 2, 0);
    const scene = {
      ...plan,
      cabinet_runs: [
        {
          id: 'wardrobe_1',
          level_id: plan.levels[0]!.id,
          wall_id: w.id,
          side: 'right',
          tier: 'base',
          start_mm: 0,
          length_mm: N6.run_mm,
          modules: Array.from({ length: N6.modules }, (_, i) => ({
            id: `m${i + 1}`,
            kind: 'wardrobe',
            width_mm: N6.run_mm / N6.modules,
          })),
          carcass: 'bwp_ply',
          board_mm: N6.board_mm,
          shutter_finish: null,
          hardware: 'standard',
          family: 'wardrobe',
          shutter: 'hinged',
        },
      ],
    } as PlanScene;
    const r = compilePart(
      { kind: 'cabinet', scene, run_id: 'wardrobe_1', module_id: 'm1' },
      'manifold',
    );
    expect(r.job).toBeNull();
    expect(r.findings.map((f) => f.rule)).toContain('CAB-06');
  });
});

describe('layer 3 and the whole report', () => {
  const withSpec = () =>
    applyPartCommand(planWithTable(), {
      type: 'set_part_spec',
      furniture_id: 'table_1',
      family: 'table',
      params: { overall_width: 1200, overall_depth: 600, table_height: 750 },
    });

  it('PART-PLAN-01: the plan size must equal the spec envelope', () => {
    const scene = withSpec();
    expect(planCheckFindings(scene, 'table_1').filter((f) => f.rule_id === 'PART-PLAN-01')).toEqual(
      [],
    );
    const off = {
      ...scene,
      furniture: scene.furniture.map((f) => ({ ...f, size: { ...f.size, width_mm: 1_100 } })),
    };
    expect(planCheckFindings(off, 'table_1')).toContainEqual(
      expect.objectContaining({
        rule_id: 'PART-PLAN-01',
        layer: 3,
        severity: 'error',
        measured: 100,
      }),
    );
  });

  it('a piece placed through a wall gets the plan findings that name it, at layer 3', () => {
    const scene = withSpec();
    const moved = {
      ...scene,
      furniture: scene.furniture.map((f) => ({ ...f, x_mm: 4_900 })),
    };
    const f = planCheckFindings(moved, 'table_1');
    expect(f.length).toBeGreaterThan(0);
    expect(f.every((x) => x.layer === 3 && x.object_id === 'table_1')).toBe(true);
  });

  it('is incomplete without an inspection, passes with a clean one, fails with a broken one', () => {
    const scene = withSpec();
    const spec = scene.furniture[0]!.part_spec!;
    const none = partChecks({ scene, objectIds: ['table_1'] });
    expect(PartCheckReport.parse(none)).toEqual(none);
    expect(none).toMatchObject({ status: 'incomplete', pieces: [{ layers: [1, 3] }] });
    const ok = partChecks({
      scene,
      objectIds: ['table_1'],
      inspections: { table_1: inspectionFor(spec) },
    });
    expect(ok.status).toBe('pass');
    expect(ok.pieces[0]!.layers).toEqual([1, 2, 3]);
    const bad = partChecks({
      scene,
      objectIds: ['table_1'],
      inspections: { table_1: edit(inspectionFor(spec), 'top', { faces: 50_000 }) },
    });
    expect(bad.status).toBe('fail');
    // Ids are unique and stable.
    expect(new Set(bad.findings.map((f) => f.id)).size).toBe(bad.findings.length);
    expect(bad.findings.find((f) => f.rule_id === 'G-09')?.id).toBe('G-09:table_1:top');
    // A piece with no spec has layer 3 only; an unknown piece is skipped.
    const plain = partChecks({ scene: planWithTable(), objectIds: ['table_1', 'nope'] });
    expect(plain.pieces).toEqual([{ object_id: 'table_1', status: 'pass', layers: [3] }]);
  });

  it('runs a 30-part piece in a home in well under 50 ms (proposed budget)', () => {
    const big = buildPartSpec('storage', {
      overall_width: 1_200,
      overall_depth: 450,
      overall_height: 2_100,
      drawers: 4,
    }).spec;
    const scene = withSpec();
    const piece = { ...scene.furniture[0]!, part_spec: big };
    const home = {
      ...scene,
      furniture: [
        {
          ...piece,
          size: {
            ...piece.size,
            width_mm: big.envelope[0],
            depth_mm: big.envelope[1],
            height_mm: big.envelope[2],
          },
        },
      ],
    };
    const inspection = inspectionFor(big);
    partChecks({ scene: home, objectIds: ['table_1'], inspections: { table_1: inspection } });
    const t0 = performance.now();
    const r = partChecks({
      scene: home,
      objectIds: ['table_1'],
      inspections: { table_1: inspection },
    });
    const ms = performance.now() - t0;
    expect(big.parts.length).toBeGreaterThanOrEqual(10);
    expect(r.pieces[0]!.layers).toEqual([1, 2, 3]);
    expect(ms).toBeLessThan(50);
  });
});
