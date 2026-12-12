import { describe, expect, it } from 'vitest';
import { GeometryJobInput, type PartSpecParams } from '@tatva/contracts';
import { furnitureRule } from '../../../furniture-spec';
import { canonicalJson } from '../../generate-v2/rng';
import { inspectionFor } from '../__fixtures__/broken-assemblies';
import { drivesProblems } from '../__fixtures__/drives-probe';
import { overlappingParts } from '../__fixtures__/part-overlap';
import { inspectionFindings } from '../checks';
import { buildPartSpec, PART_FAMILIES } from '../commands';
import { compilePart } from '../compile';
import { PartSpecError } from '../errors';
import { nameMap } from '../name-map';
import { specHash } from '../spec-hash';
import { CHAIR_PARAMS, chairFamily } from './chair';

// AHS-P04.1 `chair@1` (geometry only): ranges, layer 2, drives, determinism and the golden.

const rule = (params: PartSpecParams): string => {
  try {
    buildPartSpec('chair', params);
  } catch (e) {
    expect(e).toBeInstanceOf(PartSpecError);
    return (e as PartSpecError).rule;
  }
  return 'ok';
};
const compiles = (params: PartSpecParams) => {
  const r = compilePart({ kind: 'family', family: 'chair', params }, 'manifold');
  expect(r.findings.filter((f) => f.severity === 'error')).toEqual([]);
  const ts = compilePart({ kind: 'family', family: 'chair', params }, 'ts-box');
  expect(GeometryJobInput.safeParse(ts.job).success).toBe(true);
  const { spec } = buildPartSpec('chair', params);
  expect(overlappingParts(spec)).toEqual([]);
  expect(inspectionFindings('chair_1', spec, inspectionFor(spec))).toEqual([]);
  return r.job!;
};

describe('chair@1', () => {
  it('is registered; seat ranges come from FUR-CHR-01 to 03 (A), the rest are TBS estimates', () => {
    expect(PART_FAMILIES.get('chair')?.version).toBe(chairFamily.version); // AHS-P05.6: wrapped by withPartOps
    for (const [key, id] of [
      ['seat_height', 'FUR-CHR-01'],
      ['seat_depth', 'FUR-CHR-02'],
      ['seat_width', 'FUR-CHR-03'],
    ] as const) {
      const d = CHAIR_PARAMS.find((x) => x.key === key)!;
      const r = furnitureRule('chair', key)!;
      expect(d.basis).toBe('A');
      expect(d.advised).toEqual({ min: r.min, max: r.max, rule: id });
      expect(d.source).toContain(id);
    }
    for (const d of CHAIR_PARAMS) expect(d.label, d.key).toBe('estimate');
    // No back angle: it has no sourced range and boxes stand upright.
    expect(chairFamily.keys).not.toContain('back_angle');
  });

  it('the default chair is 460 x 420 x 850 with 8 parts and passes PS-01 to PS-08 and layer 2', () => {
    const { spec, warnings } = buildPartSpec('chair', {});
    expect(spec.envelope).toEqual([460, 420, 850]);
    expect(spec.parts.map((p) => p.id)).toEqual([
      'seat',
      'leg_bl',
      'leg_br',
      'leg_fl',
      'leg_fr',
      'post_l',
      'post_r',
      'back_rail',
    ]);
    expect(warnings).toEqual([]);
    compiles({});
  });

  it('every boundary value compiles; one past each is refused PS-03', () => {
    for (const d of CHAIR_PARAMS) {
      for (const v of [d.min!, d.max!]) {
        expect(rule({ [d.key]: v }), `${d.key} ${v}`).toBe('ok');
        compiles({ [d.key]: v });
      }
      expect(rule({ [d.key]: d.min! - 1 }), `${d.key} below`).toBe('PS-03');
      expect(rule({ [d.key]: d.max! + 1 }), `${d.key} above`).toBe('PS-03');
    }
    expect(rule({ seat_height: '45cm' })).toBe('PS-01');
    expect(rule({ back_angle: 100 })).toBe('PS-01');
  });

  it('outside the FUR-CHR assumptions only warns, citing the rule, never "safe"', () => {
    const { warnings } = buildPartSpec('chair', {
      seat_height: 500,
      seat_depth: 380,
      seat_width: 400,
    });
    expect(warnings.map((w) => [w.rule, w.severity])).toEqual([
      ['PS-12', 'warning'],
      ['PS-12', 'warning'],
      ['PS-12', 'warning'],
    ]);
    expect(warnings.map((w) => /FUR-CHR-0\d/.exec(w.message)![0])).toEqual([
      'FUR-CHR-01',
      'FUR-CHR-02',
      'FUR-CHR-03',
    ]);
    for (const w of warnings) expect(w.message).not.toMatch(/safe/i);
  });

  it('front swing is 0 with the pull-back finding (not sourced)', () => {
    const s = chairFamily.frontSwing!(chairFamily.resolve({}).params!);
    expect(s.mm).toBe(0);
    expect(s.findings.map((f) => f.rule)).toEqual(['PS-12']);
  });

  it('gives identical canonical JSON and hash on repeated generation', async () => {
    const a = buildPartSpec('chair', { seat_width: 500 }).spec;
    const b = buildPartSpec('chair', { seat_width: 500 }).spec;
    expect(canonicalJson(a)).toBe(canonicalJson(b));
    expect(await specHash(a)).toBe(await specHash(b));
  });

  it('declares drives that match the generator both ways', () => {
    expect(
      drivesProblems(
        chairFamily,
        {},
        {
          seat_height: [10, 17],
          seat_depth: [10, 17],
          seat_width: [10, 17],
          back_height: [10, 17],
          seat_thickness: [1, 5],
          leg_section: [1, 5],
        },
      ),
    ).toEqual([]);
  });

  it('golden: the default chair compiles to the frozen program, 100 times the same', async () => {
    const j = compiles({});
    const prog = JSON.parse(j.program) as { parts: { name: string }[] };
    expect(prog.parts.map((p) => p.name).sort()).toEqual(
      Object.values(nameMap(Object.keys(j.expected))).sort(),
    );
    for (let i = 0; i < 99; i++) expect(compiles({}).program).toBe(j.program);
    await expect(j.program).toMatchFileSnapshot(
      '../__golden__/chair_460x420x450_back_400.solid-ops.json',
    );
  });

  it('generates in under a millisecond median over 1,000 runs (loose CI bound 25 ms)', () => {
    const times: number[] = [];
    for (let i = 0; i < 1000; i++) {
      const t0 = performance.now();
      buildPartSpec('chair', {});
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    expect(times[500]!).toBeLessThan(25);
  });
});
