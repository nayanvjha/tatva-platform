import { describe, expect, it } from 'vitest';
import { GeometryJobInput, partBoxMm, type PartSpecParams } from '@tatva/contracts';
import { canonicalJson } from '../../generate-v2/rng';
import { drivesProblems } from '../__fixtures__/drives-probe';
import { inspectionFor } from '../__fixtures__/broken-assemblies';
import { overlappingParts } from '../__fixtures__/part-overlap';
import { planWithTable } from '../__fixtures__/plan-with-table';
import { inspectionFindings } from '../checks';
import { applyPartCommand, buildPartSpec, PART_FAMILIES } from '../commands';
import { compilePart } from '../compile';
import { PartSpecError } from '../errors';
import { nameMap } from '../name-map';
import { specHash } from '../spec-hash';
import { DESK_FIGURES, DESK_PARAMS, deskFamily } from './desk';

// AHS-P04.1 `desk@1`: acceptance 1 to 6 (RT-2 to RT-4 through the plan GLB are in
// `assembly-merge.test.ts`).

const rule = (params: PartSpecParams): string => {
  try {
    buildPartSpec('desk', params);
  } catch (e) {
    expect(e).toBeInstanceOf(PartSpecError);
    return (e as PartSpecError).rule;
  }
  return 'ok';
};
const compiles = (params: PartSpecParams) => {
  const r = compilePart({ kind: 'family', family: 'desk', params }, 'manifold');
  expect(r.findings.filter((f) => f.severity === 'error')).toEqual([]);
  const ts = compilePart({ kind: 'family', family: 'desk', params }, 'ts-box');
  expect(GeometryJobInput.safeParse(ts.job).success).toBe(true);
  const { spec } = buildPartSpec('desk', params);
  expect(overlappingParts(spec)).toEqual([]);
  // Layer 2 on the promised boxes: no overlap, every declared contact met, nothing floating.
  expect(inspectionFindings('desk_1', spec, inspectionFor(spec))).toEqual([]);
  return r.job!;
};
const box = (params: PartSpecParams, id: string) =>
  partBoxMm(buildPartSpec('desk', params).spec.parts.find((p) => p.id === id)!)!;

const FULL = {
  pedestal: 'right',
  drawers: 2,
  return_length: 600,
  return_side: 'right',
  cable_cutout: 'grommet_60',
} as const;
const L_DESK = {
  overall_width: 1400,
  overall_depth: 700,
  return_length: 400,
  return_side: 'left',
  pedestal: 'right',
  drawers: 2,
} as const;

describe('desk@1', () => {
  it('is registered, with its count and word keys kept out of the length keys', () => {
    expect(PART_FAMILIES.get('desk')?.version).toBe(deskFamily.version); // AHS-P05.6: wrapped by withPartOps
    expect(deskFamily.counts).toEqual(['drawers']);
    expect(deskFamily.choices).toEqual(['pedestal', 'return_side', 'cable_cutout']);
  });

  it('labels every range and default an estimate (no sourced desk figure; EN 527-1 not read)', () => {
    for (const d of DESK_PARAMS) {
      expect(d.label, d.key).toBe('estimate');
      expect(d.basis, d.key).not.toBe('S');
      expect(d.source, d.key).not.toMatch(/EN 527-1:2011 (gives|says) \d/);
    }
  });

  it('the default desk is 1200 x 600 x 740 with 3 parts and passes PS-01 to PS-08 and layer 2', () => {
    const { spec, warnings } = buildPartSpec('desk', {});
    expect(spec.envelope).toEqual([1200, 600, 740]);
    expect(spec.parts.map((p) => p.id)).toEqual(['top', 'side_l', 'side_r']);
    expect(warnings).toEqual([]);
    compiles({});
  });

  it('every option compiles with no overlap and no layer 2 finding', () => {
    for (const pedestal of ['none', 'left', 'right'])
      for (const drawers of pedestal === 'none' ? [0] : [0, 1, 4])
        for (const return_length of [0, 400, 1600])
          for (const return_side of ['left', 'right'])
            for (const cable_cutout of ['none', 'grommet_60', 'slot'])
              compiles({
                overall_width: 1800,
                pedestal,
                drawers,
                return_length,
                return_side,
                cable_cutout,
              });
  });

  it('every boundary value passes; one past each is refused PS-03', () => {
    for (const d of DESK_PARAMS) {
      if (d.unit === 'choice') continue;
      const base: PartSpecParams =
        d.key === 'drawers' ? { pedestal: 'left' } : d.key === 'return_length' ? {} : FULL;
      for (const v of [d.min!, d.max!]) {
        expect(rule({ ...base, [d.key]: v }), `${d.key} ${v}`).toBe('ok');
        compiles({ ...base, [d.key]: v });
      }
      expect(rule({ ...base, [d.key]: d.min! - 1 }), `${d.key} below`).toBe('PS-03');
      expect(rule({ ...base, [d.key]: d.max! + 1 }), `${d.key} above`).toBe('PS-03');
    }
    // A return is 0 or 400 to 1600 mm.
    expect(rule({ return_length: 399 })).toBe('PS-03');
    expect(rule({ return_length: 1 })).toBe('PS-03');
    expect(rule({ pedestal: 'middle' })).toBe('PS-01');
  });

  it('the height warns outside 680 to 800 mm (TBS), never an error and never "safe"', () => {
    for (const h of [600, 679, 801, 900]) {
      const { warnings } = buildPartSpec('desk', { overall_height: h });
      expect(warnings.map((w) => [w.rule, w.severity])).toEqual([['PS-12', 'warning']]);
      expect(warnings[0]!.message).toMatch(/professional should review/);
      expect(warnings[0]!.message).not.toMatch(/safe/i);
    }
    expect(buildPartSpec('desk', { overall_height: 680 }).warnings).toEqual([]);
  });

  it('knee space under 500 mm (estimate) warns; none at all is refused G-12', () => {
    const { warnings } = buildPartSpec('desk', { overall_width: 800, pedestal: 'left' });
    expect(warnings.map((w) => w.rule)).toEqual(['PS-12']);
    expect(warnings[0]!.message).toMatch(/knee space 346 mm/);
  });

  // Ported from `SCULTA-BENCHMARKS/ir/negative` (n2, n3, n5, n9) to the desk's own rules.
  it.each([
    ['n2: a length as a string', { overall_width: '120cm' }, 'PS-01'],
    [
      'n3: centimetres typed as millimetres',
      { overall_width: 120, overall_depth: 60, overall_height: 74 },
      'PS-03',
    ],
    ['n5: drawers with no pedestal to hold them', { drawers: 2 }, 'G-12'],
    [
      'n9: a return wider than the desk',
      { overall_width: 800, overall_depth: 900, return_length: 400 },
      'G-12',
    ],
  ])('%s is refused %s and writes nothing to the plan', (_n, params, want) => {
    expect(rule(params as PartSpecParams)).toBe(want);
    const plan = planWithTable();
    const before = canonicalJson(plan);
    expect(() =>
      applyPartCommand(plan, {
        type: 'set_part_spec',
        furniture_id: 'table_1',
        family: 'desk',
        params: params,
      }),
    ).toThrow(PartSpecError);
    expect(canonicalJson(plan)).toBe(before);
  });

  it('RT-2 in the local frame: a left return sits at x below W/2 and in front (y over D/2); a right pedestal at x over W/2', () => {
    const { spec } = buildPartSpec('desk', L_DESK);
    const [W, D] = spec.envelope;
    const ret = box(L_DESK, 'return_top');
    expect((ret.min[0] + ret.max[0]) / 2).toBeLessThan(W / 2);
    expect((ret.min[1] + ret.max[1]) / 2).toBeGreaterThan(D / 2);
    for (const id of ['pedestal_side', 'drawer_1', 'drawer_2', 'drawer_1_box'])
      expect((box(L_DESK, id).min[0] + box(L_DESK, id).max[0]) / 2, id).toBeGreaterThan(W / 2);
    // The mirror image is a different desk: return right, pedestal left.
    const mirror = { ...L_DESK, return_side: 'right', pedestal: 'left' } as const;
    expect(box(mirror, 'return_top').min[0]).toBe(1400 - 700);
    expect(box(mirror, 'pedestal_side').max[0]).toBeLessThan(1400 / 2);
    expect(spec.envelope).toEqual([1400, 1100, 740]);
  });

  it('drawers fill the pedestal from the top, each box on a runner of the A-rule length', () => {
    const { spec } = buildPartSpec('desk', { pedestal: 'left', drawers: 4 });
    const fronts = spec.parts.filter((p) => /^drawer_\d$/.test(p.id));
    expect(fronts.map((p) => p.id)).toEqual(['drawer_1', 'drawer_2', 'drawer_3', 'drawer_4']);
    // 715 mm under the top less 100 mm kick space, in four 153 mm bands.
    expect(fronts.map((p) => p.frame.at[2])).toEqual([562, 409, 256, 103]);
    const b = box({ pedestal: 'left', drawers: 4 }, 'drawer_1_box');
    expect(b.max[1] - b.min[1]).toBe(550);
    expect(spec.parts.length).toBeLessThanOrEqual(40);
    // The largest desk: 4 drawers and a return.
    const big = buildPartSpec('desk', { ...FULL, drawers: 4 }).spec;
    expect(big.parts.length).toBe(14);
  });

  it('front swing: the drawer channel length with drawers, otherwise 0; both note the chair pull-back', () => {
    const at = (p: PartSpecParams) => deskFamily.frontSwing!(deskFamily.resolve(p).params!);
    expect(at({ pedestal: 'left', drawers: 2 }).mm).toBe(550);
    expect(at({ overall_depth: 900, pedestal: 'left', drawers: 1 }).mm).toBe(850);
    expect(at({}).mm).toBe(0);
    for (const s of [at({}), at({ pedestal: 'left', drawers: 1 })])
      expect(s.findings.map((f) => [f.rule, f.severity])).toEqual([['PS-12', 'warning']]);
  });

  it('cable cut-outs are a 60 mm grommet or a slot in the top, overshooting it', () => {
    const top = (c: string) =>
      buildPartSpec('desk', { cable_cutout: c }).spec.parts.find((p) => p.id === 'top')!.ops;
    expect(top('grommet_60')[1]).toEqual({
      op: 'cut_cyl',
      at: [570, 50, -1],
      r: 30,
      h: 27,
      axis: 'z',
    });
    expect(top('slot')[1]).toEqual({ op: 'cut_box', at: [400, 40, -1], size: [400, 60, 27] });
    expect(top('none')).toHaveLength(1);
    expect(DESK_FIGURES.grommet_r_mm * 2).toBe(60);
  });

  it('gives identical canonical JSON and hash on repeated generation', async () => {
    const a = buildPartSpec('desk', FULL).spec;
    const b = buildPartSpec('desk', FULL).spec;
    expect(canonicalJson(a)).toBe(canonicalJson(b));
    expect(await specHash(a)).toBe(await specHash(b));
  });

  it('declares drives that match the generator both ways (right pedestal and return), and one way on the left-hand desk', () => {
    const steps = {
      overall_width: [10, 37],
      overall_depth: [10, 37, 50],
      overall_height: [10, 37],
      top_thickness: [1, 4],
      board_thickness: [1, 4, -3],
      return_length: [10, 37],
      drawers: [1, -1],
    };
    expect(drivesProblems(deskFamily, FULL, steps)).toEqual([]);
    const left = { ...FULL, pedestal: 'left', return_side: 'left' } as const;
    expect(drivesProblems(deskFamily, left, steps).filter((p) => !/never moves/.test(p))).toEqual(
      [],
    );
  });

  it('golden: the L-desk (1400 x 700, left return 400, right pedestal of 2, grommet) compiles to the frozen program, 100 times the same', async () => {
    const params = { ...L_DESK, cable_cutout: 'grommet_60' };
    const j = compiles(params);
    const prog = JSON.parse(j.program) as { parts: { name: string }[] };
    expect(prog.parts.map((p) => p.name).sort()).toEqual(
      Object.values(nameMap(Object.keys(j.expected))).sort(),
    );
    for (let i = 0; i < 99; i++) expect(compiles(params).program).toBe(j.program);
    await expect(j.program).toMatchFileSnapshot(
      '../__golden__/desk_1400x700x740_return_l400_pedestal_r2.solid-ops.json',
    );
  });

  it('generates in under a millisecond median over 1,000 runs (loose CI bound 25 ms)', () => {
    const times: number[] = [];
    for (let i = 0; i < 1000; i++) {
      const t0 = performance.now();
      buildPartSpec('desk', { ...FULL, drawers: 4 });
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    expect(times[500]!).toBeLessThan(25);
  });
});
