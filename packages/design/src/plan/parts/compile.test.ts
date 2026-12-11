import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { GeometryJobInput, type PartSpec, PartSpec as PartSpecSchema } from '@tatva/contracts';
import { blank, rect, wallAt } from '../fixtures/wet-plans';
import { NL_TRIAL_L } from './__fixtures__/nl-trial';
import { ARC_SEGS, RAIL_SEGS, SOLID_OPS_FORMAT, emitPart } from './backends/manifold';
import { TS_BOX_FORMAT } from './backends/ts-box';
import { buildPartSpec } from './commands';
import { compilePart, type CompileInput } from './compile';
import { decodeNameMap, engineName, nameMap } from './name-map';
import { COMPILER_VERSION } from './spec-hash';

/**
 * AHS-P02.3 acceptance 1: goldens, determinism, whitelist, chiral, name map round trip. The goldens
 * check program text and promised boxes; no engine runs here (Manifold arrives in AHS-P02.4).
 */
const STEP1 = {
  overall_width: 1200,
  overall_depth: 600,
  table_height: 450,
  top_thickness: 25,
  leg_section: 50,
  leg_centre_offset: 50,
};
const DRAWER = { drawer_width: 500, drawer_depth: 500, drawer_height: 100, drawer_wall: 12 };
const STEPS: Record<string, Record<string, number>> = {
  '1': STEP1,
  '2': { ...STEP1, ...DRAWER },
  '3': { ...STEP1, ...DRAWER, corner_radius: 30 },
  '4': { ...STEP1, ...DRAWER, corner_radius: 30, table_height: 500 },
  '5': { ...STEP1, ...DRAWER, corner_radius: 30, table_height: 500, leg_section: 35 },
};
const C_TABLE = { ...STEP1, table_height: 750 };

const table = (params: Record<string, number>): CompileInput => ({
  kind: 'family',
  family: 'table',
  params,
});
const job = (input: CompileInput, back: 'manifold' | 'ts-box' = 'manifold') => {
  const r = compilePart(input, back);
  expect(r.findings.filter((f) => f.severity === 'error')).toEqual([]);
  return r.job!;
};
type Prog = {
  materials: { name: string; rgb: number[] }[];
  parts: {
    name: string;
    material: string;
    ops: { op: string; min?: number[]; max?: number[] }[];
  }[];
};

describe('AHS-P02.3 goldens (Manifold back end, frame S)', () => {
  it('fixture c: table 1200 x 600 x 750 matches the research observation per part after M_LS', async () => {
    const j = job(table(C_TABLE));
    const prog = JSON.parse(j.program) as Prog;
    // R/BENCHMARK-OUTPUTS/sculta/c_table_1200x600x750.observation.json, frame S centred on the
    // envelope; leg1 leg_br, leg2 leg_bl, leg3 leg_fr, leg4 leg_fl (nl-trial fixture header).
    const observed: Record<string, [number[], number[]]> = {
      top: [
        [-600, -300, 725],
        [600, 300, 750],
      ],
      leg_br: [
        [525, 225, 0],
        [575, 275, 725],
      ],
      leg_bl: [
        [-575, 225, 0],
        [-525, 275, 725],
      ],
      leg_fr: [
        [525, -275, 0],
        [575, -225, 725],
      ],
      leg_fl: [
        [-575, -275, 0],
        [-525, -225, 725],
      ],
    };
    for (const [id, [min, max]] of Object.entries(observed)) {
      const op = prog.parts.find((p) => p.name === engineName(id))!.ops[0]!;
      // Our S keeps L's origin; the research file centres x and y on the envelope.
      const centre = (v: number[]) => [v[0]! - 600, v[1]! + 300, v[2]!];
      centre(op.min!).forEach((v, k) => expect(Math.abs(v - min[k]!)).toBeLessThanOrEqual(0.01));
      centre(op.max!).forEach((v, k) => expect(Math.abs(v - max[k]!)).toBeLessThanOrEqual(0.01));
    }
    await expect(j.program).toMatchFileSnapshot('./__golden__/table_1200x600x750.solid-ops.json');
  });

  it('nl-trial steps 1 to 4 give the frozen boxes exactly, step 5 within 0.5 mm (legInset rounds 32.5)', async () => {
    for (const step of ['1', '2', '3', '4', '5']) {
      const j = job(table(STEPS[step]!));
      const want = NL_TRIAL_L[step]!;
      expect(Object.keys(j.expected).sort()).toEqual(Object.keys(want).sort());
      for (const [id, [min, max]] of Object.entries(want)) {
        const tol = step === '5' ? 0.5 : 0.01;
        j.expected[id]![0].forEach((v, k) =>
          expect(Math.abs(v - min[k]!)).toBeLessThanOrEqual(tol),
        );
        j.expected[id]![1].forEach((v, k) =>
          expect(Math.abs(v - max[k]!)).toBeLessThanOrEqual(tol),
        );
      }
      await expect(j.program).toMatchFileSnapshot(
        `./__golden__/nl_trial_step${step}.solid-ops.json`,
      );
    }
  });

  it('the program box of every part is the expected box with y negated (M_LS)', () => {
    const j = job(table(STEPS['2']!));
    const prog = JSON.parse(j.program) as Prog;
    for (const p of prog.parts) {
      const id = decodeNameMap(p.name)!;
      const [min, max] = j.expected[id]!;
      const solid = p.ops[0]!;
      expect(solid.min).toEqual([min[0], 0 - max[1] || 0, min[2]]);
      expect(solid.max).toEqual([max[0], 0 - min[1] || 0, max[2]]);
    }
  });

  it('a rounded top is a rounded_box with the fixed arc count; the drawer is a box minus a box', () => {
    const prog = JSON.parse(job(table(STEPS['3']!)).program) as Prog;
    const top = prog.parts.find((p) => p.name === 'p_top')!;
    expect(top.ops).toEqual([
      { op: 'rounded_box', min: [0, -600, 425], max: [1200, 0, 450], r: 30, arc_segs: ARC_SEGS },
    ]);
    const drawer = prog.parts.find((p) => p.name === 'p_drawer')!;
    expect(drawer.ops.map((o) => o.op)).toEqual(['box', 'cut_box']);
    // The cutter overshoots the open top by the wall (PS-06).
    expect(drawer.ops[1]!.max![2]).toBe(drawer.ops[0]!.max![2]! + 12);
  });

  it('colours come from the finish table under compiler-made names; finish text never appears', () => {
    const { spec } = buildPartSpec(
      'table',
      STEPS['2']!,
      undefined,
      new Map([['drawer', 'oak-natural']]),
    );
    const withUnknown = {
      ...spec,
      parts: spec.parts.map((p) => (p.id === 'top' ? { ...p, finish_id: 'Merino 21041 SF' } : p)),
    };
    const r = compilePart({ kind: 'spec', spec: withUnknown }, 'manifold');
    expect(r.findings.map((f) => f.rule)).toContain('PS-09');
    expect(r.job!.program).not.toContain('Merino');
    expect(r.job!.program).not.toContain('oak');
    const prog = JSON.parse(r.job!.program) as Prog;
    expect(prog.materials.map((m) => m.name)).toEqual(prog.materials.map((_, i) => `m${i + 1}`));
  });

  it('the ts-box back end lists the same boxes in frame L', () => {
    const j = job(table(STEPS['2']!), 'ts-box');
    const prog = JSON.parse(j.program) as {
      format: string;
      parts: { name: string; box: unknown }[];
    };
    expect(prog.format).toBe(TS_BOX_FORMAT);
    for (const p of prog.parts) expect(p.box).toEqual(j.expected[decodeNameMap(p.name)!]);
  });

  it('a W3.04 wardrobe run (3 sections of 800, 18 mm boards) compiles from wardrobeParts', async () => {
    let plan = rect(blank(), 0, 0, 3_600, 3_000, 'Bedroom', 'bedroom');
    const w = wallAt(plan, 1_800, 0);
    const insides = ['long_hanging', 'drawers', 'long_hanging'] as const;
    plan = {
      ...plan,
      cabinet_runs: [
        {
          id: 'wardrobe_1',
          level_id: plan.levels[0]!.id,
          wall_id: w.id,
          side: 'right',
          tier: 'base',
          start_mm: 600,
          length_mm: 2_400,
          modules: insides.map((inside, i) => ({
            id: `m${i + 1}`,
            kind: 'wardrobe' as const,
            width_mm: 800,
            inside,
          })),
          carcass: 'bwp_ply',
          board_mm: 18,
          shutter_finish: null,
          hardware: 'standard',
          family: 'wardrobe',
          shutter: 'hinged',
        },
      ],
    };
    for (const [i, id] of ['m1', 'm2', 'm3'].entries()) {
      const j = job({ kind: 'cabinet', scene: plan, run_id: 'wardrobe_1', module_id: id });
      // Recorded difference from the research wardrobe: Tatva draws real panels (sides, top,
      // bottom, back, shelves, shutters) where the prototype drew one hollow box per module, and
      // a W3.04 drawers section has three 180 mm inner fronts, not the prototype's three trays.
      expect(j.expected.side_l).toEqual([
        [0, 6, 0],
        [18, 606, 2100],
      ]);
      expect(j.expected.back).toEqual([
        [0, 0, 0],
        [800, 6, 2100],
      ]);
      if (insides[i] === 'drawers')
        expect(Object.keys(j.expected).filter((k) => k.startsWith('inner_drawer'))).toHaveLength(3);
      await expect(j.program).toMatchFileSnapshot(
        `./__golden__/wardrobe_800_${insides[i]}_${i + 1}.solid-ops.json`,
      );
    }
  });
});

describe('AHS-P02.3 determinism, whitelist and safety', () => {
  const KEYS = new Set([
    'format',
    'compiler',
    'units',
    'frame',
    'segments',
    'arc',
    'rail',
    'materials',
    'name',
    'rgb',
    'parts',
    'material',
    'ops',
    'op',
    'min',
    'max',
    'r',
    'arc_segs',
    'axis',
    'segs',
    'path',
    'edges',
  ]);
  const WORDS = new Set([
    SOLID_OPS_FORMAT,
    COMPILER_VERSION,
    'mm',
    'S',
    'box',
    'cut_box',
    'rounded_box',
    'cylinder',
    'cut_cylinder',
    'tube',
    'bevel_visual',
    'x',
    'y',
    'z',
    'top_rim',
    'vertical',
    'all',
  ]);

  /** Every key and string in the program is whitelisted; every number is an integer. */
  function assertWhitelisted(program: string, names: readonly string[]) {
    const allowedNames = new Set(names);
    const walk = (v: unknown): void => {
      if (typeof v === 'string') {
        const ok = WORDS.has(v) || allowedNames.has(v) || /^m\d{1,3}$/.test(v);
        expect(ok, `unexpected string ${v}`).toBe(true);
      } else if (typeof v === 'number') expect(Number.isInteger(v), `non-integer ${v}`).toBe(true);
      else if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object')
        for (const [k, x] of Object.entries(v)) {
          expect(KEYS.has(k), `unexpected key ${k}`).toBe(true);
          walk(x);
        }
    };
    walk(JSON.parse(program));
  }

  it('compiles each golden 100 times to one byte string (RT-7)', () => {
    for (const params of [C_TABLE, ...Object.values(STEPS)]) {
      const first = job(table(params)).program;
      for (let i = 0; i < 99; i++) expect(job(table(params)).program).toBe(first);
    }
  });

  it('golden programs hold only whitelisted keys, words, compiler names and integers', () => {
    for (const params of [C_TABLE, ...Object.values(STEPS)]) {
      const j = job(table(params));
      assertWhitelisted(j.program, Object.values(nameMap(Object.keys(j.expected))));
    }
  });

  it('500 seeded random valid tables: whitelist only, names only from the name map, integers only', () => {
    let compiled = 0;
    fc.assert(
      fc.property(
        fc.record({
          overall_width: fc.integer({ min: 300, max: 3000 }),
          overall_depth: fc.integer({ min: 300, max: 1500 }),
          table_height: fc.integer({ min: 250, max: 1100 }),
          top_thickness: fc.integer({ min: 12, max: 60 }),
          leg_section: fc.integer({ min: 20, max: 150 }),
          leg_centre_offset: fc.integer({ min: 10, max: 300 }),
          corner_radius: fc.integer({ min: 0, max: 50 }),
        }),
        (params) => {
          const r = compilePart(table(params), 'manifold');
          if (!r.job) return;
          compiled++;
          assertWhitelisted(r.job.program, Object.values(nameMap(Object.keys(r.job.expected))));
          expect(GeometryJobInput.safeParse(r.job).success).toBe(true);
        },
      ),
      { numRuns: 500, seed: 20261211 },
    );
    expect(compiled).toBeGreaterThan(50);
  });

  it('accepts only a typed input: a string is a programmer error, never compiled', () => {
    expect(() => compilePart('box(1,1,1)' as never, 'manifold')).toThrow(TypeError);
    expect(() => compilePart({ kind: 'script', text: 'x' } as never, 'manifold')).toThrow(
      TypeError,
    );
  });

  it('name map: p_ plus doubled underscores, injective, decodes back (RT-6)', () => {
    const ids = ['top', 'leg_bl', 'leg__x', 'a_b_c', 'shelf_1', 'shelf_11'];
    const m = nameMap(ids);
    expect(m.leg_bl).toBe('p_leg__bl');
    expect(new Set(Object.values(m)).size).toBe(ids.length);
    for (const id of ids) expect(decodeNameMap(m[id]!)).toBe(id);
    expect(decodeNameMap('p___x')).toBeNull();
    expect(decodeNameMap('top')).toBeNull();
    expect(decodeNameMap('p_a_b')).toBeNull();
  });

  it('emitPart is stable per part and changes only for the part that changed', () => {
    const a = buildPartSpec('table', STEPS['2']!).spec;
    const b = buildPartSpec('table', STEPS['3']!).spec;
    const by = (s: PartSpec) => new Map(s.parts.map((p) => [p.id, emitPart(p)]));
    const [x, y] = [by(a), by(b)];
    expect(x.get('leg_bl')).toBe(y.get('leg_bl'));
    expect(x.get('top')).not.toBe(y.get('top'));
  });

  it('a 120-part spec compiles in under 5 ms median (loose bound for CI: 25 ms)', () => {
    const parts = Array.from({ length: 120 }, (_, i) => ({
      id: `shelf_${i + 1}`,
      role: 'shelf' as const,
      frame: { at: [0, 0, i * 20] as [number, number, number], rot_z_deg: 0 as const },
      ops: [{ op: 'box' as const, size: [600, 300, 18] as [number, number, number] }],
      finish_id: null,
      board_mm: 18,
      grain: 'none' as const,
    }));
    const spec = PartSpecSchema.parse({
      schema: 'part-spec-1',
      family: 'shelf_unit',
      family_version: 'shelf_unit@1',
      params: {},
      parts,
      envelope: [600, 300, 119 * 20 + 18],
    });
    const times: number[] = [];
    for (let i = 0; i < 21; i++) {
      const t0 = performance.now();
      compilePart({ kind: 'spec', spec }, 'manifold');
      times.push(performance.now() - t0);
    }
    times.sort((p, q) => p - q);
    expect(times[10]!).toBeLessThan(25);
  });
});

describe('AHS-P02.3 chiral fixture RT-2', () => {
  it('a desk with a left return keeps the return on the left and in front (no mirror)', () => {
    const spec = PartSpecSchema.parse({
      schema: 'part-spec-1',
      family: 'desk',
      family_version: 'desk@1',
      params: {},
      parts: [
        {
          id: 'top',
          role: 'top',
          frame: { at: [0, 0, 725], rot_z_deg: 0 },
          ops: [{ op: 'box', size: [1600, 700, 25] }],
          finish_id: null,
          board_mm: 25,
          grain: 'length',
        },
        {
          id: 'return',
          role: 'top',
          frame: { at: [0, 700, 725], rot_z_deg: 0 },
          ops: [{ op: 'box', size: [500, 600, 25] }],
          finish_id: null,
          board_mm: 25,
          grain: 'length',
        },
        {
          id: 'leg',
          role: 'leg',
          frame: { at: [0, 1250, 0], rot_z_deg: 0 },
          ops: [{ op: 'box', size: [50, 50, 725] }],
          finish_id: null,
          board_mm: null,
          grain: 'length',
        },
      ],
      envelope: [1600, 1300, 750],
    });
    const j = job({ kind: 'spec', spec });
    const ret = j.expected.return!;
    // Local: the return is left of centre (x < W/2) and in front of the top (y beyond its depth).
    expect(ret[1][0]).toBeLessThanOrEqual(800);
    expect(ret[0][1]).toBeGreaterThanOrEqual(700);
    const prog = JSON.parse(j.program) as Prog;
    const s = prog.parts.find((p) => p.name === 'p_return')!.ops[0]!;
    // Frame S: x unchanged (left stays left), front is -y (the return lies at y <= -700).
    expect(s.max![0]).toBeLessThanOrEqual(800);
    expect(s.max![1]).toBeLessThanOrEqual(-700);
  });

  it('a quarter turn swaps width and depth and the cylinder axis', () => {
    const spec = PartSpecSchema.parse({
      schema: 'part-spec-1',
      family: 'storage',
      family_version: 'storage@1',
      params: {},
      parts: [
        {
          id: 'rod',
          role: 'hanging_rod',
          frame: { at: [0, 0, 0], rot_z_deg: 90 },
          ops: [{ op: 'cyl', r: 12, h: 800, axis: 'x', segments: RAIL_SEGS }],
          finish_id: null,
          board_mm: null,
          grain: 'none',
        },
      ],
      envelope: [24, 800, 24],
    });
    const prog = JSON.parse(job({ kind: 'spec', spec }).program) as {
      parts: { ops: { axis: string; min: number[]; max: number[] }[] }[];
    };
    expect(prog.parts[0]!.ops[0]).toMatchObject({ axis: 'y', min: [0, -800, 0], max: [24, 0, 24] });
  });
});
