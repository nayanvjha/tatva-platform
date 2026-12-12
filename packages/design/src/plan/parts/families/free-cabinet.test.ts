import { describe, expect, it } from 'vitest';
import {
  GeometryJobInput,
  partBoxMm,
  type PartSpecParams,
  type PlanCabinetRun,
} from '@tatva/contracts';
import { canonicalJson } from '../../generate-v2/rng';
import { MODULE_LIBRARY } from '../../../modules/library';
import { moduleParts } from '../../../modules/parts';
import { drivesProblems } from '../__fixtures__/drives-probe';
import { overlappingParts } from '../__fixtures__/part-overlap';
import { moduleSolidParts } from '../cabinet';
import { buildPartSpec, PART_FAMILIES } from '../commands';
import { compilePart } from '../compile';
import { PartSpecError } from '../errors';
import { specHash } from '../spec-hash';
import {
  FREE_CABINET_RANGES,
  freeCabinetFamily,
  freeCabinetRun,
  freeCabinetSize,
  type FreeCabinetParams,
} from './free-cabinet';

// AHS-P04.4 `free_cabinet@1`: a base module's parts with typed sizes (acceptance 3).

const rule = (params: PartSpecParams): string => {
  try {
    buildPartSpec('free_cabinet', params);
  } catch (e) {
    expect(e).toBeInstanceOf(PartSpecError);
    return (e as PartSpecError).rule;
  }
  return 'ok';
};
const compiles = (params: PartSpecParams) => {
  const r = compilePart({ kind: 'family', family: 'free_cabinet', params }, 'manifold');
  expect(r.findings.filter((f) => f.severity === 'error')).toEqual([]);
  // Both back ends compile it, and no two part boxes share volume.
  const ts = compilePart({ kind: 'family', family: 'free_cabinet', params }, 'ts-box');
  expect(GeometryJobInput.safeParse(ts.job).success).toBe(true);
  expect(overlappingParts(buildPartSpec('free_cabinet', params).spec)).toEqual([]);
  return r.job!;
};
const sizes = (dims: number[]) => [...dims].sort((a, b) => a - b).join('x');
const kitchen: PlanCabinetRun = {
  id: 'r1',
  level_id: 'l1',
  wall_id: 'w1',
  side: 'left',
  tier: 'base',
  start_mm: 0,
  length_mm: 3000,
  modules: [{ id: 'm1', kind: 'base', width_mm: 600 }],
  carcass: 'bwp_ply',
  board_mm: 18,
  shutter_finish: null,
  hardware: 'standard',
};
const strip = (parts: { id: string; parent?: string | null }[]) =>
  parts.map(({ parent: _p, ...rest }) => rest).sort((a, b) => a.id.localeCompare(b.id));

describe('free_cabinet@1', () => {
  it('is registered; every range and default is labelled an estimate', () => {
    expect(PART_FAMILIES.get('free_cabinet')?.version).toBe(freeCabinetFamily.version); // AHS-P05.6: wrapped by withPartOps
    for (const [k, r] of Object.entries(FREE_CABINET_RANGES)) expect(r.basis, k).toBe('estimate');
  });

  it('defaults are a library base module 600 wide: the same panels as a kitchen run base module', () => {
    const { spec } = buildPartSpec('free_cabinet', {});
    const run = moduleSolidParts(kitchen, 'm1');
    expect(run.parts).not.toBeNull();
    expect(strip(spec.parts)).toEqual(strip(run.parts!));
    expect(MODULE_LIBRARY.base.height_mm).toBe(spec.envelope[2]);
  });

  it('at typed sizes its panels are exactly the moduleParts cut list for that size', () => {
    for (const p of [
      { overall_width: 400, overall_depth: 350, overall_height: 900, board_thickness: 16 },
      { overall_width: 1000, overall_depth: 600, overall_height: 2000, board_thickness: 25 },
      { overall_width: 300, overall_depth: 250, overall_height: 150, board_thickness: 12 },
    ]) {
      const { spec } = buildPartSpec('free_cabinet', p);
      const c = freeCabinetFamily.resolve(p).params as FreeCabinetParams;
      const run = freeCabinetRun(c);
      const cut = moduleParts(run, run.modules[0]!, freeCabinetSize(c));
      const want = cut.flatMap((x) =>
        Array.from({ length: x.quantity }, () => sizes([x.thickness_mm, x.length_mm, x.width_mm])),
      );
      const got = spec.parts.map((x) => {
        const b = partBoxMm(x)!;
        return sizes([0, 1, 2].map((k) => b.max[k]! - b.min[k]!));
      });
      expect(got.sort()).toEqual(want.sort());
      expect(spec.envelope).toEqual([p.overall_width, p.overall_depth, p.overall_height]);
    }
  });

  it('every boundary value passes PS-01 to PS-08; one past each is refused PS-03', () => {
    for (const [k, r] of Object.entries(FREE_CABINET_RANGES)) {
      for (const v of [r.min, r.max]) {
        expect(rule({ [k]: v }), `${k} ${v}`).toBe('ok');
        compiles({ [k]: v });
      }
      expect(rule({ [k]: r.min - 1 }), `${k} below`).toBe('PS-03');
      expect(rule({ [k]: r.max + 1 }), `${k} above`).toBe('PS-03');
    }
    expect(rule({ shelves: 2 })).toBe('PS-01');
  });

  it('a 900 mm cabinet gets the span review warning only', () => {
    const { warnings } = buildPartSpec('free_cabinet', { overall_width: 900 });
    expect(warnings.map((w) => [w.rule, w.severity])).toEqual([['PS-03', 'warning']]);
    expect(warnings[0]!.message).toMatch(/shelf_span_review_mm, a Tatva assumption/);
    expect(warnings[0]!.message).not.toMatch(/safe/i);
  });

  it('gives identical canonical JSON and hash on repeated generation', async () => {
    const a = buildPartSpec('free_cabinet', { overall_width: 800 }).spec;
    const b = buildPartSpec('free_cabinet', { overall_width: 800 }).spec;
    expect(canonicalJson(a)).toBe(canonicalJson(b));
    expect(await specHash(a)).toBe(await specHash(b));
  });

  it('declares drives that match the generator both ways', () => {
    expect(
      drivesProblems(
        freeCabinetFamily,
        {},
        {
          overall_width: [10, 37],
          overall_depth: [-10, -37],
          overall_height: [10, 37],
          board_thickness: [1, 4, 7, -3, -6],
        },
      ),
    ).toEqual([]);
  });

  it('golden: the default base module compiles to the frozen program, 100 times the same', async () => {
    const j = compiles({});
    for (let i = 0; i < 99; i++) expect(compiles({}).program).toBe(j.program);
    await expect(j.program).toMatchFileSnapshot(
      '../__golden__/free_cabinet_600x584x720.solid-ops.json',
    );
  });
});
