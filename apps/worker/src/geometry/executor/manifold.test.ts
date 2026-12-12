import { createHash } from 'node:crypto';
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DEFAULT_EXECUTOR_LIMITS,
  PART_PROFILES,
  PartSpec,
  partSpecUnionMm,
  PlanScene,
  type PartOp,
  type PartSpecPart,
  type CabinetModuleKind,
  type ExecutorLimits,
  type GeometryJobInput,
  type InspectionReport,
} from '@tatva/contracts';
import {
  applyPlanCommands,
  BENCHMARK_HOME,
  buildPartSpec,
  analyticVolume,
  checkSolid,
  compilePart,
  inspectionFindings,
  createTsBoxExecutor,
  MANIFOLD_EXECUTOR_VERSION,
  MANIFOLD_PACKAGE_VERSION,
  MODULE_LIBRARY,
  moduleParts,
  planToGlb,
  PROFILE_SAMPLER,
  specHash,
  worldMeshNodes,
} from '@tatva/design';
import { afterAll, describe, expect, it } from 'vitest';
import { parseProgram, partIdOf } from '../child/manifold-child.mjs';
import { checkGlb } from '../glb-guard';
import { createManifoldExecutor, manifoldDir, manifoldWasmVerified } from './manifold';

/**
 * AHS-P02.4: the Manifold runner end to end (a real child process each time). The goldens are the
 * AHS-P02.3 compiler's own programs (`packages/design/src/plan/parts/__golden__`). The determinism
 * golden holds quantised numbers (bbox to 0.001 mm, volume to 1 mm3, exact face counts), so it is
 * the same on an arm64 Mac and on x86 Linux CI; the GLB bytes are compared run to run on one machine.
 */
const GOLDEN_DIR = join(__dirname, '../../../../../packages/design/src/plan/parts/__golden__');
const SUMMARY = join(__dirname, '__golden__', 'manifold-runner.summary.json');
const programs = readdirSync(GOLDEN_DIR)
  .filter((f) => f.endsWith('.solid-ops.json'))
  .sort()
  .map((f) => ({
    name: f.replace('.solid-ops.json', ''),
    text: readFileSync(join(GOLDEN_DIR, f), 'utf8').trim(),
  }));

const tmpRoot = realpathSync(mkdtempSync(join(tmpdir(), 'geom-runner-')));
afterAll(() => rmSync(tmpRoot, { recursive: true, force: true }));
const executor = createManifoldExecutor({ tmpRoot });
const left = () => readdirSync(tmpRoot);

function jobOf(program: string, limits: Partial<ExecutorLimits> = {}): GeometryJobInput {
  const parsed = JSON.parse(program) as { parts: { name: string }[] };
  const name_map: Record<string, string> = {};
  for (const p of parsed.parts) {
    const id = partIdOf(p.name);
    if (id) name_map[id] = id;
  }
  return {
    program,
    name_map,
    expected: {},
    // A generous wall clock unless a test is about the wall clock: the full check runs suites in
    // parallel on a loaded machine.
    limits: { ...DEFAULT_EXECUTOR_LIMITS, wall_ms: 15_000, ...limits },
    want: { png: false, step: false },
  };
}

const q = (v: number, step: number) => Math.round(v / step) * step || 0;
function summary(r: InspectionReport) {
  return r.parts.map((p) => ({
    part: p.part_id,
    bbox: p.bbox_mm.map((c) => c.map((v) => Number(q(v, 0.001).toFixed(3)))),
    volume: Math.round(p.volume_mm3),
    faces: p.faces,
  }));
}

/** Signed volume of every triangle in the GLB, in glTF units (m3): positive when wound outward. */
function signedVolume(glb: Uint8Array): number {
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  const jsonLen = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLen))) as {
    meshes: { primitives: { attributes: { POSITION: number }; indices: number }[] }[];
    accessors: { bufferView: number; count: number }[];
    bufferViews: { byteOffset: number; byteLength: number }[];
  };
  const bin = 20 + jsonLen + 8;
  let total = 0;
  for (const m of json.meshes)
    for (const p of m.primitives) {
      const pa = json.accessors[p.attributes.POSITION]!;
      const ia = json.accessors[p.indices]!;
      const pv = json.bufferViews[pa.bufferView]!;
      const iv = json.bufferViews[ia.bufferView]!;
      const pos = new Float32Array(
        glb.buffer.slice(
          glb.byteOffset + bin + pv.byteOffset,
          glb.byteOffset + bin + pv.byteOffset + pv.byteLength,
        ),
      );
      const idx = new Uint32Array(
        glb.buffer.slice(
          glb.byteOffset + bin + iv.byteOffset,
          glb.byteOffset + bin + iv.byteOffset + iv.byteLength,
        ),
      );
      for (let t = 0; t < idx.length; t += 3) {
        const [a, b, c] = [idx[t]!, idx[t + 1]!, idx[t + 2]!].map((i) => [
          pos[3 * i]!,
          pos[3 * i + 1]!,
          pos[3 * i + 2]!,
        ]);
        total +=
          (a![0]! * (b![1]! * c![2]! - b![2]! * c![1]!) -
            a![1]! * (b![0]! * c![2]! - b![2]! * c![0]!) +
            a![2]! * (b![0]! * c![1]! - b![1]! * c![0]!)) /
          6;
      }
    }
  return total;
}

describe('the pinned engine', () => {
  it('is manifold-3d 4.0.0 with the pinned wasm, Apache-2.0', async () => {
    const pkg = JSON.parse(readFileSync(join(manifoldDir(), 'package.json'), 'utf8')) as {
      version: string;
      license: string;
    };
    expect(pkg.version).toBe(MANIFOLD_PACKAGE_VERSION);
    expect(pkg.license).toBe('Apache-2.0');
    expect(await manifoldWasmVerified()).toBe(true);
    expect(executor.version).toBe(MANIFOLD_EXECUTOR_VERSION);
    expect(await executor.health()).toEqual({ ok: true });
  });
});

describe('the runner on the compiler goldens', () => {
  it('builds every golden program, deterministically, with outward winding', async () => {
    const got: Record<string, unknown> = {};
    for (const p of programs) {
      const r = await executor.evaluate(jobOf(p.text));
      expect(r.ok, `${p.name}: ${r.error_code} ${r.error_message}`).toBe(true);
      const glb = r.outputs.glb!;
      const facts = checkGlb(glb);
      expect(facts.node_names.sort()).toEqual(Object.keys(jobOf(p.text).name_map).sort());
      const volume = r.inspection!.parts.reduce((t, x) => t + x.volume_mm3, 0);
      // GLB in metres: mm3 / 1e9, positive (outward). Float32 positions: within 0.1 per cent.
      expect(signedVolume(glb) * 1e9).toBeCloseTo(volume, -Math.log10(volume * 1e-3));
      expect(r.metrics.cpu_ms).not.toBeNull();
      expect(r.metrics.peak_rss_kb).not.toBeNull();
      got[p.name] = summary(r.inspection!);
      const again = await executor.evaluate(jobOf(p.text));
      expect(createHash('sha256').update(again.outputs.glb!).digest('hex')).toBe(
        createHash('sha256').update(glb).digest('hex'),
      );
    }
    if (process.env.UPDATE_GOLDEN === '1')
      writeFileSync(SUMMARY, `${JSON.stringify(got, null, 1)}\n`);
    // Faces and part names exactly; coordinates within 0.002 mm and volumes within one part in a
    // million, so a last-digit float difference between machines never fails the golden.
    type Row = ReturnType<typeof summary>[number];
    const want = JSON.parse(readFileSync(SUMMARY, 'utf8')) as Record<string, Row[]>;
    expect(Object.keys(got).sort()).toEqual(Object.keys(want).sort());
    for (const [name, rows] of Object.entries(got as Record<string, Row[]>)) {
      const exp = want[name]!;
      expect(rows.map((r) => [r.part, r.faces])).toEqual(exp.map((r) => [r.part, r.faces]));
      rows.forEach((r, i) => {
        r.bbox
          .flat()
          .forEach((v, j) => expect(Math.abs(v - exp[i]!.bbox.flat()[j]!)).toBeLessThan(0.002));
        expect(Math.abs(r.volume - exp[i]!.volume)).toBeLessThanOrEqual(
          Math.max(1, exp[i]!.volume * 1e-6),
        );
      });
    }
    expect(left()).toEqual([]);
  }, 120_000);

  it('agrees with ts-box on a cut-free piece: same boxes and volumes, in frame L', async () => {
    const params = { overall_width: 1200, overall_depth: 600, table_height: 750 };
    const m = compilePart({ kind: 'family', family: 'table', params }, 'manifold').job!;
    const t = compilePart({ kind: 'family', family: 'table', params }, 'ts-box').job!;
    const a = await executor.evaluate(m);
    const b = await createTsBoxExecutor().evaluate(t);
    expect(a.ok && b.ok).toBe(true);
    const byId = (r: InspectionReport) => Object.fromEntries(r.parts.map((p) => [p.part_id, p]));
    const am = byId(a.inspection!);
    const bm = byId(b.inspection!);
    expect(Object.keys(am).sort()).toEqual(Object.keys(bm).sort());
    for (const id of Object.keys(am)) {
      am[id]!.bbox_mm.flat().forEach((v, i) =>
        expect(v).toBeCloseTo(bm[id]!.bbox_mm.flat()[i]!, 6),
      );
      expect(am[id]!.volume_mm3).toBeCloseTo(bm[id]!.volume_mm3, 3);
      // The promised box of the spec (frame L, integer mm) is what was built.
      expect(am[id]!.bbox_mm.flat().map((v) => Math.round(v))).toEqual(m.expected[id]!.flat());
    }
  });
});

describe('the runner output merged into the plan GLB (AHS-P03.4)', () => {
  it('merges at scale 1, every part wound outward with its measured volume', async () => {
    const scene = applyPlanCommands(BENCHMARK_HOME, [
      {
        type: 'set_part_spec',
        furniture_id: 'bm_tv_unit',
        family: 'table',
        params: { overall_width: 1200, overall_depth: 600, table_height: 750 },
      },
    ]);
    const spec = scene.furniture.find((f) => f.id === 'bm_tv_unit')!.part_spec!;
    const r = await executor.evaluate(compilePart({ kind: 'spec', spec }, 'manifold').job!);
    expect(r.ok, `${r.error_code} ${r.error_message}`).toBe(true);
    const assembly = { spec_hash: await specHash(spec), bytes: r.outputs.glb!, reason: null };
    const { glb } = planToGlb(scene, new Map(), new Map([['bm_tv_unit', assembly]]));
    const parts = worldMeshNodes(glb).filter((n) => typeof n.extras.tatva_part === 'string');
    // Merged, not refused: the real Manifold bounds equal the envelope, so the scale is 1.
    expect(parts.map((n) => n.extras.tatva_part).sort()).toEqual(
      spec.parts.map((p) => p.id).sort(),
    );
    const volume = new Map(r.inspection!.parts.map((p) => [p.part_id, p.volume_mm3 / 1e9]));
    for (const n of parts) {
      const c = checkSolid(n.tris);
      const want = volume.get(n.extras.tatva_part as string)!;
      expect(c.unpaired, n.name).toBe(0);
      // Positive and equal to Manifold's own volume (float32 positions: within 1e-5).
      expect(Math.abs(c.volume / want - 1), n.name).toBeLessThan(1e-5);
    }
  });
});

/** A 2000 x 1000 x 18 plate with a 10 x 10 grid of 30 mm holes (AHS-P01.3 `f_repeat_100_cuts`). */
function hundredCuts(): string {
  const ops: unknown[] = [{ op: 'box', min: [0, -1000, 0], max: [2000, 0, 18] }];
  for (let i = 0; i < 10; i++)
    for (let j = 0; j < 10; j++) {
      const x = 100 + 200 * i;
      const y = -50 - 100 * j;
      ops.push({
        op: 'cut_cylinder',
        axis: 'z',
        min: [x - 15, y - 15, -11],
        max: [x + 15, y + 15, 29],
        segs: 32,
      });
    }
  return JSON.stringify({
    compiler: 'parts-compiler@1',
    format: 'tatva-solid-ops@1',
    frame: 'S',
    materials: [{ name: 'm1', rgb: [189, 181, 166] }],
    parts: [{ material: 'm1', name: 'p_plate', ops }],
    segments: { arc: 8, rail: 32 },
    units: 'mm',
  });
}

describe('AHS-P04.2 RT-9: cabinet panels measured on the built geometry', () => {
  // Doc 19 RT-9: the cut list's panel area equals the panel face area of the built parts within
  // 0.01 per cent. Measured here as each part's built volume over its built thickness (the
  // smallest side of its measured box), on the plain panels: the visual bevel and handle recess
  // are left out because they change a front's volume by design.
  const kinds = (Object.keys(MODULE_LIBRARY) as CabinetModuleKind[]).filter(
    (k) => k !== 'wardrobe' && k !== 'open',
  );
  type Case = {
    kind: CabinetModuleKind;
    inside?: 'long_hanging' | 'double_hanging' | 'shelves' | 'drawers';
  };
  const cases: [string, Case][] = [
    ...kinds.map((kind): [string, Case] => [kind, { kind }]),
    ...(['long_hanging', 'double_hanging', 'shelves', 'drawers'] as const).map(
      (inside): [string, Case] => [`wardrobe ${inside} with a loft`, { kind: 'wardrobe', inside }],
    ),
  ];
  it.each(cases)('%s at its default width', async (_name, { kind, inside }) => {
    const width = kind === 'wardrobe' ? 800 : (MODULE_LIBRARY[kind].widths_mm[0] ?? 600);
    const run = {
      ...(inside ? { family: 'wardrobe' as const } : {}),
      id: 'rt9',
      level_id: BENCHMARK_HOME.levels[0]!.id,
      wall_id: 'no-wall',
      side: 'left' as const,
      tier: inside ? ('base' as const) : MODULE_LIBRARY[kind].tier,
      start_mm: 0,
      length_mm: width,
      modules: [{ id: 'm1', kind, width_mm: width, ...(inside ? { inside, loft_mm: 450 } : {}) }],
      carcass: 'bwp_ply' as const,
      board_mm: 18,
      shutter_finish: null,
      hardware: 'standard' as const,
    };
    const scene = PlanScene.parse({ ...BENCHMARK_HOME, cabinet_runs: [run] });
    const c = compilePart({ kind: 'cabinet_run', scene, run_id: 'rt9', visual: false }, 'manifold');
    expect(c.job, JSON.stringify(c.findings)).not.toBeNull();
    const r = await executor.evaluate({ ...c.job!, limits: { ...c.job!.limits, wall_ms: 15_000 } });
    expect(r.ok, `${r.error_code} ${r.error_message}`).toBe(true);
    const area = moduleParts(run, run.modules[0]!).reduce(
      (t, p) => t + p.length_mm * p.width_mm * p.quantity,
      0,
    );
    const measured = r.inspection!.parts.reduce((t, p) => {
      const thick = Math.min(...[0, 1, 2].map((i) => p.bbox_mm[1][i]! - p.bbox_mm[0][i]!));
      return t + p.volume_mm3 / thick;
    }, 0);
    expect(Math.abs(measured - area) / area).toBeLessThan(1e-4);
  });
});

describe('AHS-P04.3 RT-9: wardrobe sections measured on the built geometry', () => {
  // The same RT-9 measure on the wardrobe layer's panels (`wardrobe_run`, visual off): every
  // inside, hinged and sliding, with a loft, so re-placed shelves and track-moved shutters keep
  // their cut-list area. The rail cylinder is compiled in the golden program above.
  const cases = (['hinged', 'sliding'] as const).flatMap((shutter) =>
    (['long_hanging', 'double_hanging', 'shelves', 'drawers'] as const).map(
      (inside) => [`${shutter} ${inside} with a loft`, shutter, inside] as const,
    ),
  );
  it.each(cases)('%s', async (_name, shutter, inside) => {
    const run = {
      family: 'wardrobe' as const,
      shutter,
      id: 'rt9',
      level_id: BENCHMARK_HOME.levels[0]!.id,
      wall_id: 'no-wall',
      side: 'left' as const,
      tier: 'base' as const,
      start_mm: 0,
      length_mm: 800,
      modules: [{ id: 'm1', kind: 'wardrobe' as const, width_mm: 800, inside, loft_mm: 450 }],
      carcass: 'bwp_ply' as const,
      board_mm: 18,
      shutter_finish: null,
      hardware: 'standard' as const,
    };
    const scene = PlanScene.parse({ ...BENCHMARK_HOME, cabinet_runs: [run] });
    const c = compilePart(
      { kind: 'wardrobe_run', scene, run_id: 'rt9', visual: false },
      'manifold',
    );
    expect(c.job, JSON.stringify(c.findings)).not.toBeNull();
    const r = await executor.evaluate({ ...c.job!, limits: { ...c.job!.limits, wall_ms: 15_000 } });
    expect(r.ok, `${r.error_code} ${r.error_message}`).toBe(true);
    const area = moduleParts(run, run.modules[0]!).reduce(
      (t, p) => t + p.length_mm * p.width_mm * p.quantity,
      0,
    );
    const measured = r.inspection!.parts.reduce((t, p) => {
      const thick = Math.min(...[0, 1, 2].map((i) => p.bbox_mm[1][i]! - p.bbox_mm[0][i]!));
      return t + p.volume_mm3 / thick;
    }, 0);
    expect(Math.abs(measured - area) / area).toBeLessThan(1e-4);
  });
});

describe('AHS-P04.7 reference set: hand truths against the Manifold output (G-03 to G-05)', () => {
  // The fixtures in `packages/design/src/plan/parts/reference` hold per-part boxes, the envelope
  // and the volume computed by hand. Here the executor of record (D-AHS-02) builds each piece
  // and its inspection is held to the proposed doc 20 section 8b tolerances: every part box
  // within 0.01 mm (G-03), the envelope within 0.01 mm (G-04) and the total volume within a
  // relative 1e-9 (G-05, every reference part is planar). Proposed tolerances, not release gates
  // (D-AHS-10).
  type Bbox = [[number, number, number], [number, number, number]];
  type Ref = {
    id: string;
    family: string;
    params: Record<string, unknown>;
    truths: { parts: { id: string; bbox_mm: Bbox }[]; envelope_mm: Bbox; volume_mm3: number };
  };
  const REF_DIR = join(__dirname, '../../../../../packages/design/src/plan/parts/reference');
  const refs = readdirSync(REF_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(REF_DIR, f), 'utf8')) as Ref);

  function compileRef(fx: Ref) {
    if (fx.family !== 'wardrobe_run')
      return compilePart(
        { kind: 'family', family: fx.family as never, params: fx.params },
        'manifold',
      );
    const run: Record<string, unknown> = {
      level_id: BENCHMARK_HOME.levels[0]!.id,
      wall_id: 'no-wall',
      side: 'left',
      ...(fx.params.run as Record<string, unknown>),
    };
    const scene = PlanScene.parse({ ...BENCHMARK_HOME, cabinet_runs: [run] });
    return compilePart(
      {
        kind: 'wardrobe_run',
        scene,
        run_id: run.id as string,
        visual: fx.params.visual !== false,
      },
      'manifold',
    );
  }

  it('reads all ten reference fixtures', () => {
    expect(refs).toHaveLength(10);
  });

  it.each(refs.map((r) => [r.id, r] as const))('%s', async (_id, fx) => {
    const c = compileRef(fx);
    expect(c.job, JSON.stringify(c.findings)).not.toBeNull();
    const r = await executor.evaluate({ ...c.job!, limits: { ...c.job!.limits, wall_ms: 15_000 } });
    expect(r.ok, `${r.error_code} ${r.error_message}`).toBe(true);
    const got = new Map(r.inspection!.parts.map((p) => [p.part_id, p]));
    expect([...got.keys()].sort()).toEqual(fx.truths.parts.map((p) => p.id).sort());
    let worst = 0;
    for (const t of fx.truths.parts)
      for (let c2 = 0; c2 < 2; c2++)
        for (let a = 0; a < 3; a++)
          worst = Math.max(worst, Math.abs(got.get(t.id)!.bbox_mm[c2]![a]! - t.bbox_mm[c2]![a]!));
    expect(worst, 'G-03 worst part box face (mm)').toBeLessThanOrEqual(0.01);
    const lo = [0, 1, 2].map((a) => Math.min(...r.inspection!.parts.map((p) => p.bbox_mm[0][a]!)));
    const hi = [0, 1, 2].map((a) => Math.max(...r.inspection!.parts.map((p) => p.bbox_mm[1][a]!)));
    for (let a = 0; a < 3; a++) {
      expect(Math.abs(lo[a]! - fx.truths.envelope_mm[0][a]!), 'G-04 min').toBeLessThanOrEqual(0.01);
      expect(Math.abs(hi[a]! - fx.truths.envelope_mm[1][a]!), 'G-04 max').toBeLessThanOrEqual(0.01);
    }
    const volume = r.inspection!.parts.reduce((t, p) => t + p.volume_mm3, 0);
    expect(
      Math.abs(volume - fx.truths.volume_mm3) / fx.truths.volume_mm3,
      'G-05',
    ).toBeLessThanOrEqual(1e-9);
  });
});

describe('limits', () => {
  it('runs the 100-cut plate inside the default limits', async () => {
    const r = await executor.evaluate(
      jobOf(hundredCuts(), { wall_ms: DEFAULT_EXECUTOR_LIMITS.wall_ms }),
    );
    expect(r.ok, `${r.error_code} ${r.error_message}`).toBe(true);
    const plate = r.inspection!.parts[0]!;
    // 2000 x 1000 x 18 less 100 holes of a 32-gon of radius 15 (area 32/2 r^2 sin(2 pi / 32)).
    const hole = 16 * 15 * 15 * Math.sin((2 * Math.PI) / 32) * 18;
    expect(plate.volume_mm3).toBeCloseTo(2000 * 1000 * 18 - 100 * hole, 0);
    expect(r.metrics.wall_ms).toBeLessThan(DEFAULT_EXECUTOR_LIMITS.wall_ms);
  });

  it('stops at the wall clock and leaves no temp directory', async () => {
    const r = await executor.evaluate(jobOf(hundredCuts(), { wall_ms: 100 }));
    expect(r.error_code).toBe('TIMED_OUT');
    expect(left()).toEqual([]);
  });

  it('refuses a part over the face cap', async () => {
    const r = await executor.evaluate(jobOf(hundredCuts(), { max_faces_per_part: 12 }));
    expect(r.error_code).toBe('LIMIT_EXCEEDED');
    expect(left()).toEqual([]);
  });

  it('stops when the job is cancelled', async () => {
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 50);
    const r = await executor.evaluate(jobOf(hundredCuts()), ac.signal);
    expect(r.error_code).toBe('CANCELLED');
    expect(left()).toEqual([]);
  });
});

describe('malformed programs are refused', () => {
  const base = JSON.parse(programs.find((p) => p.name.startsWith('table'))!.text) as Record<
    string,
    unknown
  > & { parts: Record<string, unknown>[] };
  const bad: Array<[string, unknown]> = [
    ['an extra top-level key', { ...base, script: 'require("child_process")' }],
    ['another format', { ...base, format: 'sculta@1' }],
    [
      'a fractional number',
      {
        ...base,
        parts: [{ ...base.parts[0], ops: [{ op: 'box', min: [0, 0, 0.5], max: [1, 1, 1] }] }],
      },
    ],
    ['an unknown op', { ...base, parts: [{ ...base.parts[0], ops: [{ op: 'eval', code: '1' }] }] }],
    [
      'an op with an extra key',
      {
        ...base,
        parts: [
          { ...base.parts[0], ops: [{ op: 'box', min: [0, 0, 0], max: [1, 1, 1], uri: 'x' }] },
        ],
      },
    ],
    [
      'a name that is not an engine name',
      { ...base, parts: [{ ...base.parts[0], name: '../etc' }] },
    ],
    ['an unlisted material', { ...base, parts: [{ ...base.parts[0], material: 'm9' }] }],
    [
      'a coordinate past 100 m',
      {
        ...base,
        parts: [{ ...base.parts[0], ops: [{ op: 'box', min: [0, 0, 0], max: [100_001, 1, 1] }] }],
      },
    ],
  ];
  it.each(bad)('refuses %s in the parser', (_why, program) => {
    expect(() => parseProgram(JSON.stringify(program))).toThrow();
  });

  it('refuses it in the child too, with exit code 2 and no outputs', async () => {
    const r = await executor.evaluate(jobOf(JSON.stringify(bad[0]![1])));
    expect(r).toMatchObject({ ok: false, exit_code: 2, error_code: 'GEOMETRY_FAILED' });
    expect(r.outputs).toEqual({});
    expect(left()).toEqual([]);
  });

  it('refuses a PNG request (Manifold writes no picture)', async () => {
    const r = await executor.evaluate({
      ...jobOf(programs[0]!.text),
      want: { png: true, step: false },
    });
    expect(r.error_code).toBe('GEOMETRY_FAILED');
  });

  it('AHS-P03.5: a STEP request is refused while STEP is not offered (D-AHS-02)', async () => {
    expect(executor.capabilities.step).toBe(false);
    const r = await executor.evaluate({
      ...jobOf(programs[0]!.text),
      want: { png: false, step: true },
    });
    expect(r.ok).toBe(false);
    expect(r.error_code).toBe('GEOMETRY_FAILED');
    expect(r.error_message).toMatch(/STEP is not offered/);
  });
});

/** Every vertex of every mesh in a runner GLB, back in frame L millimetres. */
function verticesL(glb: Uint8Array): [number, number, number][] {
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  const jsonLen = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLen))) as {
    meshes: { primitives: { attributes: { POSITION: number } }[] }[];
    accessors: { bufferView: number }[];
    bufferViews: { byteOffset: number; byteLength: number }[];
  };
  const bin = 20 + jsonLen + 8;
  const out: [number, number, number][] = [];
  for (const m of json.meshes)
    for (const p of m.primitives) {
      const v = json.bufferViews[json.accessors[p.attributes.POSITION]!.bufferView]!;
      const pos = new Float32Array(
        glb.buffer.slice(
          glb.byteOffset + bin + v.byteOffset,
          glb.byteOffset + bin + v.byteOffset + v.byteLength,
        ),
      );
      // glTF (x, z, y) / 1000 from frame L.
      for (let i = 0; i < pos.length; i += 3)
        out.push([pos[i]! * 1000, pos[i + 2]! * 1000, pos[i + 1]! * 1000]);
    }
  return out;
}

const onePart = (ops: PartOp[], rot: 0 | 90 = 0): PartSpec => {
  const part: PartSpecPart = {
    id: 'p',
    role: 'other',
    frame: { at: [0, 0, 0], rot_z_deg: rot },
    ops,
    finish_id: null,
    board_mm: null,
    grain: 'none',
  };
  const u = partSpecUnionMm([part])!;
  return PartSpec.parse({
    schema: 'part-spec-1',
    family: 'shelf_unit',
    family_version: 'shelf_unit@1',
    params: {},
    parts: [part],
    envelope: u.max,
  });
};

async function build(spec: PartSpec) {
  const c = compilePart({ kind: 'spec', spec }, 'manifold');
  expect(c.job, JSON.stringify(c.findings)).not.toBeNull();
  const r = await executor.evaluate({ ...c.job!, limits: { ...c.job!.limits, wall_ms: 15_000 } });
  expect(r.ok, `${r.error_code} ${r.error_message}`).toBe(true);
  return r;
}

describe('AHS-P09.4 profile ops on the real engine', () => {
  it('builds the sampler; G-02, G-03, G-05 and G-09 hold on every part', async () => {
    const r = await build(PROFILE_SAMPLER);
    const layer2 = inspectionFindings('sampler', PROFILE_SAMPLER, r.inspection!).filter((f) =>
      ['G-02', 'G-03', 'G-05', 'G-09'].includes(f.rule_id),
    );
    expect(layer2).toEqual([]);
    // G-05 really ran on the sweeps and turnings: their analytic volume is the n-gon or mitred
    // value, within the 1e-9 the planar parts use. Lofts (hulls) are not volume-checked.
    let checked = 0;
    for (const part of PROFILE_SAMPLER.parts) {
      const want = analyticVolume(part);
      const got = r.inspection!.parts.find((p) => p.part_id === part.id)!;
      expect(got.watertight).toBe(true);
      if (want === null) continue;
      checked++;
      expect(Math.abs(got.volume_mm3 - want) / want, part.id).toBeLessThan(1e-9);
    }
    expect(checked).toBe(9);
    expect(left()).toEqual([]);
  });

  it('chirality: an asymmetric cove keeps its hand through frame S, straight and turned', async () => {
    const cove = PART_PROFILES.find((p) => p.id === 'cove_24')!.points;
    const rail: PartOp = {
      op: 'sweep',
      profile_id: 'cove_24',
      path: [
        [0, 0, 0],
        [500, 0, 0],
      ],
    };
    const key = (a: number, b: number) => `${Math.round(a)},${Math.round(b)}`;
    // Along +x: u is +y (left of travel), v is +z. The end face at x = 0 is the profile itself.
    const straight = verticesL((await build(onePart([rail]))).outputs.glb!);
    const end = new Set(straight.filter((v) => Math.abs(v[0]) < 1e-3).map((v) => key(v[1], v[2])));
    expect(end).toEqual(new Set(cove.map(([u, v]) => key(u, v))));
    // A mirror would put the concave arc on the other side: (u, v) to (24 - u, v).
    expect(end).not.toEqual(new Set(cove.map(([u, v]) => key(24 - u, v))));
    // Turned a quarter: the leg runs along +y, u is -x, so the face at y = 0 is (24 - u, v).
    const turned = verticesL((await build(onePart([rail], 90))).outputs.glb!);
    const face = new Set(turned.filter((v) => Math.abs(v[1]) < 1e-3).map((v) => key(v[0], v[2])));
    expect(face).toEqual(new Set(cove.map(([u, v]) => key(24 - u, v))));
  });

  it('a revolve lands its widest point on x and y, so its box is exact (G-03)', async () => {
    for (const segments of [16, 32, 64] as const) {
      const spec = onePart([{ op: 'revolve', profile_id: 'leg_turned_700', axis: 'z', segments }]);
      const r = await build(spec);
      const [lo, hi] = r.inspection!.parts[0]!.bbox_mm;
      expect([...lo, ...hi].map((v) => Math.round(v * 1e6) / 1e6)).toEqual([0, 0, 0, 50, 50, 700]);
    }
  });

  it('timing: a 2,000 mm sweep on 32 legs and a 64-segment leg inside the default limits', async () => {
    // Bead 12 on a stair of 32 legs, 16 of 62 mm along x and 16 of 63 mm along y: 2,000 mm.
    const path: [number, number, number][] = [[0, 0, 0]];
    for (let i = 0; i < 32; i++) {
      const [x, y] = path.at(-1)!;
      path.push(i % 2 === 0 ? [x + 62, y, 0] : [x, y + 63, 0]);
    }
    const spec = onePart([{ op: 'sweep', profile_id: 'bead_12', path }]);
    const c = compilePart({ kind: 'spec', spec }, 'manifold');
    const r = await executor.evaluate(c.job!);
    expect(r.ok, `${r.error_code} ${r.error_message}`).toBe(true);
    expect(r.inspection!.parts[0]!.faces).toBeLessThan(20_000);
    expect(r.metrics.wall_ms).toBeLessThan(DEFAULT_EXECUTOR_LIMITS.wall_ms);
    const leg = await executor.evaluate(
      compilePart(
        {
          kind: 'spec',
          spec: onePart([{ op: 'revolve', profile_id: 'leg_turned_700', axis: 'z', segments: 64 }]),
        },
        'manifold',
      ).job!,
    );
    expect(leg.ok).toBe(true);
    // eslint-disable-next-line no-console -- the measured value is recorded from the CI log
    console.info(
      `AHS-P09.4 timing: 2,000 mm sweep on 32 legs ${r.metrics.wall_ms} ms (${r.inspection!.parts[0]!.faces} faces); ` +
        `64-segment turned leg ${leg.metrics.wall_ms} ms (${leg.inspection!.parts[0]!.faces} faces)`,
    );
  });
});

/**
 * AHS-P05.6: each Professional modelling operation (round edges, array, cut-out, mirror) on the real
 * engine, on the free-standing cabinet (the cabinet fixture's family) and the desk. Layer 2 holds
 * with no error (watertight, boxes to the spec within G-03, no part intersection past G-06, faces
 * under G-09). Times are one Mac run each, wall time with the child start: estimates, not a benchmark.
 */
describe('AHS-P05.6 modelling operations on the real engine', () => {
  const OPS: Record<string, Record<string, number | string>> = {
    round: { op_round_edges: 3 },
    array: { op_array_count: 3, op_array_gap: 100 },
    cutout: { op_cutout_shape: 'round', op_cutout_width: 60 },
    mirror: { op_mirror: 'x' },
  };
  for (const family of ['free_cabinet', 'desk'] as const)
    for (const [name, params] of Object.entries(OPS)) {
      // A free cabinet has rails, not a top (the counter is the run's), so a cut-out is refused.
      if (family === 'free_cabinet' && name === 'cutout') {
        it('free_cabinet: a cut-out is refused, with the reason, before any job', () => {
          expect(() => buildPartSpec(family, params)).toThrow(/no flat top to cut a hole in/);
        });
        continue;
      }
      it(`${family}: ${name} builds with no layer 2 error`, async () => {
        const base = family === 'desk' ? { pedestal: 'left', drawers: 2 } : {};
        const spec = buildPartSpec(family, { ...base, ...params }).spec;
        const t0 = performance.now();
        const r = await build(spec);
        const ms = Math.round(performance.now() - t0);
        const errors = inspectionFindings(family, spec, r.inspection!).filter(
          (f) => f.severity === 'error',
        );
        expect(errors).toEqual([]);
        expect(r.inspection!.parts.every((p) => p.watertight)).toBe(true);
        expect(r.inspection!.parts.map((p) => p.part_id).sort()).toEqual(
          spec.parts.map((p) => p.id).sort(),
        );
        console.info(`AHS-P05.6 ${family} ${name}: ${ms} ms, ${spec.parts.length} parts`);
      });
    }
});
