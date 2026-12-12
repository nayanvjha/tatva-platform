import { describe, expect, it } from 'vitest';
import {
  PART_PROFILES,
  PART_PROFILE_MAX_POINTS,
  PartSpec as PartSpecSchema,
  partBoxMm,
  profileArea2,
  profileExtent,
  profileIsConvex,
  type PartOp,
} from '@tatva/contracts';
import {
  CORNICE,
  LEG,
  PILASTER,
  POST,
  PROFILE_SAMPLER,
  PROFILE_SAMPLER_PARTS,
  RAIL,
  TAPER,
  profilePart,
  profileSpecOf,
} from './__fixtures__/profile-sampler';
import { lowerPart } from './backends/manifold';
import { buildPartSpec } from './commands';
import { PROFILE_NOT_SHOWN, compilePart, type CompileInput } from './compile';
import { createFakeExecutor } from './executors/fake';
import { MANIFOLD_CAPABILITIES } from './executors/manifold-version';
import { createTsBoxExecutor } from './executors/ts-box';
import { analyticVolume } from './checks';
import { Q_PROFILE_LEN, profileLengths, revolveVolumeMm3, sweepVolumeMm3 } from './profiles';

/**
 * AHS-P09.4: profile ops (`sweep`, `loft`, `revolve`). The library, the contract rules (PS-17),
 * the capability gate (PS-16) and its fallback, the compiler golden, determinism, chirality and
 * `Q-PROFILE-LEN@1`. The engine runs are in the worker (`manifold.test.ts`).
 */

const part = profilePart;
const specOf = profileSpecOf;
const SAMPLER_PARTS = PROFILE_SAMPLER_PARTS;
const SAMPLER = PROFILE_SAMPLER;

describe('profiles@1 library', () => {
  it('every profile is closed, simple, counter-clockwise, whole mm and small', () => {
    for (const p of PART_PROFILES) {
      expect(p.points.length).toBeGreaterThanOrEqual(3);
      expect(p.points.length).toBeLessThanOrEqual(PART_PROFILE_MAX_POINTS);
      expect(p.points.flat().every(Number.isInteger)).toBe(true);
      expect(profileArea2(p.points)).toBeGreaterThan(0);
      expect(p.source).toMatch(/estimate/);
      // Simple: no two non-neighbouring edges cross or touch.
      const n = p.points.length;
      const seg = (i: number) => [p.points[i]!, p.points[(i + 1) % n]!] as const;
      const orient = (a: readonly number[], b: readonly number[], c: readonly number[]) =>
        Math.sign((b[0]! - a[0]!) * (c[1]! - a[1]!) - (b[1]! - a[1]!) * (c[0]! - a[0]!));
      for (let i = 0; i < n; i++)
        for (let j = i + 2; j < n; j++) {
          if (i === 0 && j === n - 1) continue;
          const [a, b] = seg(i);
          const [c, d] = seg(j);
          const crosses =
            orient(a, b, c) * orient(a, b, d) <= 0 && orient(c, d, a) * orient(c, d, b) <= 0;
          expect(crosses, `${p.id}: edges ${i} and ${j} meet`).toBe(false);
        }
    }
  });

  it('edge profiles start at 0, 0; sections are convex and centred; turnings stand on the axis', () => {
    for (const p of PART_PROFILES) {
      const [u0, v0, u1, v1] = profileExtent(p);
      if (p.kind === 'edge') expect([u0, v0]).toEqual([0, 0]);
      if (p.kind === 'section') {
        expect(profileIsConvex(p.points)).toBe(true);
        expect(u0 + u1).toBe(0);
        expect(v0 + v1).toBe(0);
      }
      if (p.kind === 'turning') {
        expect(u0).toBe(0);
        expect(v0).toBe(0);
      }
    }
  });

  it('has asymmetric edge profiles, so a mirror would show', () => {
    for (const id of ['round_over_18', 'cove_24', 'ogee_30']) {
      const p = PART_PROFILES.find((x) => x.id === id)!;
      const [, , u1] = profileExtent(p);
      const mirrored = new Set(p.points.map(([u, v]) => `${u1 - u},${v}`));
      expect(p.points.every(([u, v]) => mirrored.has(`${u},${v}`))).toBe(false);
    }
  });
});

describe('contract rules (PS-17) and boxes', () => {
  const parse = (ops: PartOp[]) => PartSpecSchema.safeParse(specOf([part('p', [0, 0, 0], ops)]));
  const messages = (ops: PartOp[]) => {
    const r = parse(ops);
    return r.success ? [] : r.error.issues.map((i) => i.message);
  };

  it('accepts the sampler and boxes each op exactly in whole mm', () => {
    expect(PartSpecSchema.safeParse(SAMPLER).success).toBe(true);
    const box = (ops: PartOp[]) => partBoxMm(part('p', [0, 0, 0], ops));
    // Ogee 30 outward on three legs of 400, 600, 400: 660 wide, 430 deep, 30 tall.
    expect(box([CORNICE])).toEqual({ min: [0, 0, 0], max: [660, 430, 30] });
    expect(box([LEG])).toEqual({ min: [0, 0, 0], max: [50, 50, 700] });
    expect(box([TAPER])).toEqual({ min: [0, 0, 0], max: [40, 40, 700] });
    expect(box([PILASTER])).toEqual({ min: [0, 0, 0], max: [12, 12, 600] });
    expect(box([RAIL])).toEqual({ min: [0, 0, 0], max: [500, 24, 24] });
  });

  it('refuses a profile of the wrong kind for the op', () => {
    expect(messages([{ ...RAIL, profile_id: 'sq_40' }])).toContain(
      'PS-17 sweep needs an edge profile, not sq_40',
    );
    expect(messages([{ ...LEG, profile_id: 'ogee_30' }])).toContain(
      'PS-17 revolve needs a turning profile, not ogee_30',
    );
    expect(messages([{ ...TAPER, profile_ids: ['sq_40', 'cove_24'] }])).toContain(
      'PS-17 loft needs section profiles, not cove_24',
    );
  });

  it('refuses sweep paths the executor cannot box exactly', () => {
    const sweep = (path: [number, number, number][]): PartOp => ({
      op: 'sweep',
      profile_id: 'cove_24',
      path,
    });
    const first = (path: [number, number, number][]) =>
      messages([sweep(path)]).find((m) => m.startsWith('PS-17'));
    expect(
      first([
        [0, 0, 0],
        [300, 200, 0],
      ]),
    ).toMatch(/does not run along x, y or z/);
    expect(
      first([
        [0, 0, 0],
        [40, 0, 0],
      ]),
    ).toMatch(/not longer than twice the profile's 24 mm reach/);
    expect(
      first([
        [0, 0, 0],
        [300, 0, 0],
        [300, 0, 300],
      ]),
    ).toMatch(/one horizontal plane/);
    expect(
      first([
        [0, 0, 0],
        [300, 0, 0],
        [100, 0, 0],
      ]),
    ).toMatch(/turns back/);
    expect(
      first([
        [0, 0, 0],
        [300, 0, 0],
        [300, 300, 0],
        [0, 300, 0],
        [0, 0, 0],
      ]),
    ).toMatch(/closed path/);
    // A path back through itself: the union would count the overlap once (G-05 would fail).
    expect(
      first([
        [0, 0, 0],
        [200, 0, 0],
        [200, 100, 0],
        [100, 100, 0],
        [100, -100, 0],
      ]),
    ).toMatch(/leg 4 runs through leg 1/);
    // A U turn whose middle leg is longer than twice the reach is fine.
    expect(
      first([
        [0, 0, 0],
        [200, 0, 0],
        [200, 49, 0],
        [0, 49, 0],
      ]),
    ).toBeUndefined();
  });

  it('refuses loft stations that do not start at 0, rise and match the profiles', () => {
    expect(messages([{ ...TAPER, stations_mm: [10, 700] }])).toContain(
      'PS-17 loft stations start at 0',
    );
    expect(messages([{ ...POST, stations_mm: [0, 400, 100] }])).toContain(
      'PS-17 loft stations must rise',
    );
    expect(messages([{ ...TAPER, stations_mm: [0, 300, 700] }])).toContain(
      'PS-17 loft needs one station per profile',
    );
  });

  it('caps points, sections and segments in the schema (P10.4)', () => {
    const long = Array.from({ length: 65 }, (_, i) => [i * 100, 0, 0] as [number, number, number]);
    expect(parse([{ ...RAIL, path: long }]).success).toBe(false);
    expect(
      parse([
        {
          op: 'loft',
          profile_ids: ['sq_40', 'sq_32', 'sq_24', 'sq_32', 'sq_40'],
          stations_mm: [0, 1, 2, 3, 4],
        },
      ]).success,
    ).toBe(false);
    expect(parse([{ ...LEG, segments: 128 } as unknown as PartOp]).success).toBe(false);
    expect(parse([{ ...LEG, profile_id: 'not_a_profile' } as unknown as PartOp]).success).toBe(
      false,
    );
    expect(parse([{ ...LEG, axis: 'x' } as unknown as PartOp]).success).toBe(false);
    expect(
      parse([
        {
          ...RAIL,
          points: [
            [0, 0],
            [1, 1],
            [0, 1],
          ],
        } as unknown as PartOp,
      ]).success,
    ).toBe(false);
  });
});

describe('compiler (Manifold back end)', () => {
  const spec: CompileInput = { kind: 'spec', spec: SAMPLER };

  it('golden program: every profile op, frame S', async () => {
    const r = compilePart(spec, 'manifold');
    expect(r.findings).toEqual([]);
    await expect(r.job!.program).toMatchFileSnapshot('./__golden__/profile_sampler.solid-ops.json');
    // The promised boxes are the contract's boxes.
    for (const p of SAMPLER.parts) {
      const b = partBoxMm(p)!;
      expect(r.job!.expected[p.id]).toEqual([b.min, b.max]);
    }
  });

  it('is deterministic: 50 compiles give one byte string', () => {
    const first = compilePart(spec, 'manifold').job!.program;
    for (let i = 0; i < 49; i++) expect(compilePart(spec, 'manifold').job!.program).toBe(first);
  });

  it('no profile id or other text reaches the program; every number is an integer', () => {
    const program = compilePart(spec, 'manifold').job!.program;
    for (const p of PART_PROFILES) expect(program).not.toContain(p.id);
    const walk = (v: unknown): void => {
      if (typeof v === 'number') expect(Number.isInteger(v)).toBe(true);
      else if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') Object.values(v).forEach(walk);
    };
    walk(JSON.parse(program));
  });

  it('chirality: the sweep axes in frame S are the L axes reflected in y', () => {
    // A straight leg along +x in L: u is +y (left of travel), v is +z. Frame S negates y.
    const [rec] = lowerPart(part('rail', [0, 0, 0], [RAIL]));
    expect(rec).toMatchObject({ op: 'sweep', frames: [{ u: [0, -1, 0], v: [0, 0, 1] }] });
    // Turned a quarter: the leg runs along +y in L, u is -x (still left of travel).
    const [turned] = lowerPart({
      ...part('rail', [0, 0, 0], [RAIL]),
      frame: { at: [0, 0, 0], rot_z_deg: 90 },
    });
    expect(turned).toMatchObject({ frames: [{ u: [-1, 0, 0], v: [0, 0, 1] }] });
    // The profile itself is never mirrored by the compiler: the runner reads u and v as given.
    expect((rec as { profile: number[][] }).profile).toEqual(
      PART_PROFILES.find((p) => p.id === 'cove_24')!.points.map((q) => [...q]),
    );
  });

  it('a part with a profile op under an array moves every copy', () => {
    const p = part('rails', [0, 0, 0], [RAIL, { op: 'array', n: 3, step: [0, 100, 0] }]);
    const recs = lowerPart(p) as { op: string; path: number[][] }[];
    expect(recs.map((r) => r.path[0]![1])).toEqual([0, -100, -200]);
    expect(partBoxMm(p)).toEqual({ min: [0, 0, 0], max: [500, 224, 24] });
  });
});

describe('capability gate (PS-16): acceptance 1', () => {
  const none = { sweep: false, loft: false, revolve: false };

  it('Manifold declares all three profile ops; ts-box declares none', () => {
    expect(MANIFOLD_CAPABILITIES).toMatchObject({ sweep: true, loft: true, revolve: true });
    expect(createTsBoxExecutor().capabilities).toMatchObject(none);
  });

  it('on an executor without the ops, every profile op is refused with PS-16 and nothing is built', () => {
    const fake = createFakeExecutor(new Map(), none);
    const table = specOf(SAMPLER_PARTS, 'table');
    const r = compilePart({ kind: 'spec', spec: table }, 'manifold', {
      capabilities: fake.capabilities,
    });
    expect(r.job).toBeNull();
    const ps16 = r.findings.filter((f) => f.rule === 'PS-16');
    expect(ps16).toHaveLength(SAMPLER_PARTS.length);
    expect(ps16.every((f) => f.severity === 'error')).toBe(true);
    expect(ps16.map((f) => f.message)).toContain('the executor does not support sweep (cornice)');
    expect(ps16.map((f) => f.message)).toContain('the executor does not support loft (taper)');
    expect(ps16.map((f) => f.message)).toContain('the executor does not support revolve (leg)');
  });

  it('one missing op refuses only that op', () => {
    const r = compilePart({ kind: 'spec', spec: specOf(SAMPLER_PARTS, 'table') }, 'manifold', {
      capabilities: { sweep: true, loft: false, revolve: true },
    });
    expect(r.job).toBeNull();
    expect(r.findings.map((f) => f.part_id).sort()).toEqual(['post', 'taper']);
  });

  it('ts-box refuses a table with a turned leg (the profile is its shape)', () => {
    const r = compilePart({ kind: 'spec', spec: specOf(SAMPLER_PARTS, 'table') }, 'ts-box');
    expect(r.job).toBeNull();
    expect(r.findings.every((f) => f.rule === 'PS-16' && f.severity === 'error')).toBe(true);
  });

  it('a decorative family draws the op as its box, labelled "profile not shown"', () => {
    const r = compilePart({ kind: 'spec', spec: SAMPLER }, 'manifold', { capabilities: none });
    expect(r.findings.every((f) => f.rule === 'PS-16' && f.severity === 'warning')).toBe(true);
    const job = r.job!;
    expect(job.name_map.cornice).toMatch(new RegExp(`\\(${PROFILE_NOT_SHOWN}\\)$`));
    const prog = JSON.parse(job.program) as { parts: { ops: { op: string }[] }[] };
    expect(prog.parts.flatMap((p) => p.ops.map((o) => o.op))).toEqual(
      SAMPLER.parts.map(() => 'box'),
    );
    // The fallback box is the promised box, so G-03 holds on it.
    expect(job.expected.cornice).toEqual([
      partBoxMm(SAMPLER.parts[0]!)!.min,
      partBoxMm(SAMPLER.parts[0]!)!.max,
    ]);
  });
});

const TABLE = { overall_width: 1_200, overall_depth: 600, table_height: 750 };

describe('acceptance 4: old specs without profile ops are unchanged', () => {
  // The byte goldens of every family stay in compile.test.ts and the family tests; this checks
  // that a spec written before AHS-P09.4 parses to itself and compiles with no profile op.
  it('every family default parses to itself and compiles with no profile op or finding', () => {
    for (const family of [
      'table',
      'desk',
      'chair',
      'shelf_unit',
      'storage',
      'free_cabinet',
    ] as const) {
      const params = family === 'table' ? TABLE : {};
      const { spec } = buildPartSpec(family, params);
      const parsed = PartSpecSchema.parse(JSON.parse(JSON.stringify(spec)));
      expect(parsed).toEqual(spec);
      const r = compilePart({ kind: 'spec', spec }, 'manifold');
      expect(r.findings.filter((f) => f.rule === 'PS-16' || f.rule === 'PS-17')).toEqual([]);
      const prog = JSON.parse(r.job!.program) as { parts: { ops: { op: string }[] }[] };
      const ops = new Set(prog.parts.flatMap((x) => x.ops.map((o) => o.op)));
      for (const k of ['sweep', 'loft', 'revolve']) expect(ops.has(k)).toBe(false);
      // Same bytes whether or not the executor declares the profile ops.
      const without = compilePart({ kind: 'spec', spec }, 'manifold', {
        capabilities: { sweep: false, loft: false, revolve: false },
      });
      expect(without.job!.program).toBe(r.job!.program);
    }
  });
});

describe('volumes and quantities from the spec', () => {
  it('sweep volume: area times length, corrected at each mitre', () => {
    const sq = (path: [number, number, number][]): Extract<PartOp, { op: 'sweep' }> => ({
      op: 'sweep',
      profile_id: 'square_20',
      path,
    });
    // Square 20 straight along 500: 400 * 500.
    expect(
      sweepVolumeMm3(
        sq([
          [0, 0, 0],
          [500, 0, 0],
        ]),
      ),
    ).toBe(200_000);
    // A left turn (towards u): the inside is shortened by u on both legs. Square 20 has a first
    // moment of 4,000 mm³ (area 400 at u = 10), so the turn takes 2 * 4,000.
    expect(
      sweepVolumeMm3(
        sq([
          [0, 0, 0],
          [300, 0, 0],
          [300, 200, 0],
        ]),
      ),
    ).toBe(400 * 500 - 8_000);
    expect(
      sweepVolumeMm3(
        sq([
          [0, 0, 0],
          [300, 0, 0],
          [300, -200, 0],
        ]),
      ),
    ).toBe(400 * 500 + 8_000);
  });

  it('revolve volume is the faceted n-gon value, under the smooth one', () => {
    const v32 = revolveVolumeMm3({ ...LEG, segments: 32 });
    const v64 = revolveVolumeMm3({ ...LEG, segments: 64 });
    expect(v32).toBeLessThan(v64);
    expect(analyticVolume(part('leg', [0, 0, 0], [LEG]))).toBe(v32);
    expect(analyticVolume(part('taper', [0, 0, 0], [TAPER]))).toBeNull();
    expect(
      analyticVolume(part('x', [0, 0, 0], [LEG, { op: 'array', n: 2, step: [100, 0, 0] }])),
    ).toBeNull();
  });

  it('Q-PROFILE-LEN@1 is the path length from the spec, times the array copies, labelled estimate', () => {
    const rows = profileLengths({
      parts: [
        part('cornice', [0, 0, 0], [CORNICE]),
        part('rails', [0, 0, 0], [RAIL, { op: 'array', n: 3, step: [0, 100, 0] }]),
        part('leg', [0, 0, 0], [LEG]),
      ],
    });
    expect(rows).toEqual([
      {
        part_id: 'cornice',
        profile_id: 'ogee_30',
        formula: Q_PROFILE_LEN,
        length_mm: 1400,
        basis: 'estimate',
      },
      {
        part_id: 'rails',
        profile_id: 'cove_24',
        formula: Q_PROFILE_LEN,
        length_mm: 1500,
        basis: 'estimate',
      },
    ]);
    expect(Q_PROFILE_LEN).toBe('Q-PROFILE-LEN@1');
  });
});
