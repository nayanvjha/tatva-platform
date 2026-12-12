import { createHash } from 'node:crypto';
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DEFAULT_EXECUTOR_LIMITS,
  partBoxMm,
  partSpecUnionMm,
  PlanScene,
  type GeometryBBoxMm,
  type GeometryJobInput,
  type GeometryResult,
  type InspectionReport,
  type PartSpec,
  type PartSpecPart,
} from '@tatva/contracts';
import {
  analyticVolume,
  BENCHMARK_HOME,
  buildPartSpec,
  checkSolid,
  compilePart,
  COMPILER_VERSION,
  furnitureFootprint,
  inspectionFindings,
  MANIFOLD_EXECUTOR_VERSION,
  MANIFOLD_PACKAGE_VERSION,
  mirrorPartSpec,
  PART_CHECK_TOLERANCES,
  placedBoxMisses,
  placedPartBoxesMm,
  planToGlb,
  referencePiece,
  specHash,
  worldMeshNodes,
  type ReferenceBoxMm,
  type ReferencePlacement,
} from '@tatva/design';
import { afterAll, describe, expect, it } from 'vitest';
import { partIdOf } from '../child/manifold-child.mjs';
import { createManifoldExecutor } from '../executor/manifold';

/**
 * AHS-P10.1: the geometry benchmark suite (doc 20 layer 2, G-01 to G-12, and doc 19 RT-1 to
 * RT-10) on the executor of record, Manifold (D-AHS-02, recorded 11 Dec 2026; the Sculta arm is
 * not built). It runs on every pull request inside the worker tests, and fails on any regression
 * in accuracy, watertightness, determinism or axis handling.
 *
 * Three fixture sets:
 * - doc 11 a to f: engine programs (`tatva-solid-ops@1`), truths from the `bench.py` formulas;
 * - the AHS-P01.4 chiral fixtures (RT-1 box, RT-2 chiral desk, RT-5 proud drawer front) plus the
 *   `desk@1` generator's left-return desk, as part specs through the real compiler;
 * - the AHS-P04.7 reference set (ten pieces with hand truths), read from its folder.
 *
 * Every threshold is `PART_CHECK_TOLERANCES` (doc 20 section 8b) or a value named here, and every
 * one is proposed, not adopted, until D-AHS-10 is recorded. No timing gate (shared runners).
 * `GEOMETRY_BENCH_OUT=<file.json>` also writes the dated report and a Markdown summary beside it.
 */

const T = PART_CHECK_TOLERANCES;
/** RT-1 and RT-8: 0.0001 mm (doc 19; the float32 floor near 1 m is about 0.00005 mm). */
const RT_FINE_MM = 0.0001;
/** RT-2 to RT-4 placed truths and RT-3 footprint: 0.001 mm (doc 19, AHS-P04.7). */
const RT_PLACED_MM = 0.001;
/** G-11: merged node volume against the built part's own volume (float32 metres in the GLB). */
const G11_VOLUME_REL = 1e-5;

type Verdict = 'pass' | 'fail' | 'n/a';
interface Row {
  check: string;
  value: number | string | null;
  threshold: string;
  verdict: Verdict;
  note?: string;
}
interface FixtureReport {
  set: 'doc11' | 'chiral' | 'reference' | 'profile';
  id: string;
  executor_wall_ms: number | null;
  glb_sha256: string | null;
  rows: Row[];
}
const REPORT: FixtureReport[] = [];
const CONTROLS: { id: string; expect: string; observed: string; caught: boolean }[] = [];

const tmpRoot = realpathSync(mkdtempSync(join(tmpdir(), 'geom-bench-')));
afterAll(() => rmSync(tmpRoot, { recursive: true, force: true }));
const executor = createManifoldExecutor({ tmpRoot });
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const LEVEL = BENCHMARK_HOME.levels[0]!.id;
const BENCH_TIMEOUT = 120_000;

const run = (job: GeometryJobInput) =>
  executor.evaluate({ ...job, limits: { ...job.limits, wall_ms: 15_000 } });

const maxDev = (a: GeometryBBoxMm, b: GeometryBBoxMm) =>
  Math.max(...[0, 1].flatMap((k) => [0, 1, 2].map((i) => Math.abs(a[k]![i]! - b[k]![i]!))));
const union = (boxes: GeometryBBoxMm[]): GeometryBBoxMm => [
  [0, 1, 2].map((a) => Math.min(...boxes.map((b) => b[0][a]!))) as [number, number, number],
  [0, 1, 2].map((a) => Math.max(...boxes.map((b) => b[1][a]!))) as [number, number, number],
];
const le = (v: number, t: number) => (v <= t ? 'pass' : 'fail');

/**
 * Executor GLB node boxes in frame L, mm. The runner writes glTF metres (x, z up, -y): from frame
 * L, x stays, L's z is glTF y and L's y is glTF z (doc 19 section 4).
 */
function glbBoxesL(glb: Uint8Array): Map<string, GeometryBBoxMm> {
  const out = new Map<string, GeometryBBoxMm>();
  for (const n of worldMeshNodes(glb)) {
    const lo: [number, number, number] = [Infinity, Infinity, Infinity];
    const hi: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    for (const t of n.tris)
      for (const v of t.v) {
        const p = [v[0] * 1000, v[2] * 1000, v[1] * 1000];
        for (let a = 0; a < 3; a++) {
          lo[a] = Math.min(lo[a]!, p[a]!);
          hi[a] = Math.max(hi[a]!, p[a]!);
        }
      }
    out.set(partIdOf(n.name) ?? n.name, [lo, hi]);
  }
  return out;
}

interface Truth {
  /** Per-part box, frame L, mm. */
  parts: Map<string, GeometryBBoxMm>;
  envelope: GeometryBBoxMm;
  volume_mm3: number;
  /** The volume check applies at `T.volume_rel` (planar, or faceted against its n-gon). */
  volume_note: string;
}

/**
 * G-06 to G-08 and the other layer 2 errors, from the product's `inspectionFindings`. The product
 * grades G-08 (and G-07 off a load path) as a warning; the benchmark fails on any finding, so a
 * floating or edge-only part in a fixture turns CI red.
 */
function pairRows(id: string, spec: PartSpec, inspection: InspectionReport): Row[] {
  const f = inspectionFindings(id, spec, inspection);
  const rows: Row[] = [];
  for (const [rule, thr] of [
    ['G-06', `${T.intersection_mm3} mm3 per undeclared pair (proposed)`],
    ['G-07', `${T.contact_gap_mm} mm declared contact gap (proposed)`],
    ['G-08', 'no floating part'],
  ] as const) {
    const hits = f.filter((x) => x.rule_id === rule);
    const errors = hits.filter((x) => x.severity === 'error').length;
    rows.push({
      check: rule,
      value: hits.length,
      threshold: `${thr}; any finding, error or warning, fails`,
      verdict: le(hits.length, 0),
      ...(hits.length
        ? {
            note: `${errors} error(s), ${hits.length - errors} warning(s): ${hits.map((x) => x.message).join('; ')}`,
          }
        : {}),
    });
  }
  const other = f.filter(
    (x) => x.severity === 'error' && !['G-06', 'G-07', 'G-08'].includes(x.rule_id),
  );
  rows.push({
    check: 'layer 2 errors',
    value: other.length,
    threshold: '0 (G-02 to G-09 by inspectionFindings)',
    verdict: le(other.length, 0),
    ...(other.length ? { note: other.map((x) => x.message).join('; ') } : {}),
  });
  return rows;
}

/**
 * Layer 2 on one fixture: G-01 to G-05, G-09, G-10 and RT-8 from two real runs; G-06 to G-08 and
 * the G-04 merge scale from `inspectionFindings` when the fixture is a part spec; G-12 from the
 * compiler's findings. Returns the first run's result for the merge checks.
 */
async function layer2(
  set: FixtureReport['set'],
  id: string,
  job: GeometryJobInput,
  truth: Truth,
  spec: PartSpec | null,
  compileErrors: number | null,
): Promise<{ report: FixtureReport; result: GeometryResult }> {
  const r = await run(job);
  const again = await run(job);
  const rows: Row[] = [];
  const add = (row: Row) => rows.push(row);
  add({
    check: 'G-01',
    value: r.exit_code,
    threshold: 'exit 0',
    verdict: r.ok && r.exit_code === 0 ? 'pass' : 'fail',
    ...(r.ok ? {} : { note: `${r.error_code} ${r.error_message ?? ''}` }),
  });
  const report: FixtureReport = {
    set,
    id,
    executor_wall_ms: r.metrics.wall_ms,
    glb_sha256: r.outputs.glb ? sha(r.outputs.glb) : null,
    rows,
  };
  REPORT.push(report);
  if (!r.ok || !r.inspection || !r.outputs.glb) return { report, result: r };
  const parts = r.inspection.parts;

  // G-02: the executor's own report, then an independent re-import of its GLB (TypeScript reader).
  const open = parts.reduce(
    (t, p) => t + p.non_manifold_edges + p.boundary_edges + (p.watertight ? 0 : 1),
    0,
  );
  add({
    check: 'G-02',
    value: open,
    threshold: '0 open or non-manifold edges',
    verdict: le(open, 0),
  });
  const nodes = worldMeshNodes(r.outputs.glb);
  const reimport = nodes.reduce((t, n) => {
    const c = checkSolid(n.tris);
    return t + c.unpaired + c.flipped + (c.volume > 0 ? 0 : 1);
  }, 0);
  add({
    check: 'G-02 re-import',
    value: reimport,
    threshold: '0 unpaired, flipped or inward nodes',
    verdict: le(reimport, 0),
    note: `${nodes.length} nodes read back from the GLB`,
  });

  // G-03: every truth part, at its box; no extra part.
  const got = new Map(parts.map((p) => [p.part_id, p]));
  const ids = [...truth.parts.keys()].sort();
  const sameIds = JSON.stringify([...got.keys()].sort()) === JSON.stringify(ids);
  const g03 = sameIds
    ? Math.max(...ids.map((k) => maxDev(got.get(k)!.bbox_mm, truth.parts.get(k)!)))
    : Infinity;
  add({
    check: 'G-03',
    value: sameIds ? g03 : 'part ids differ',
    threshold: `${T.bbox_mm} mm per face (proposed)`,
    verdict: le(g03, T.bbox_mm),
  });

  // G-04: the envelope, and (part specs) the merge scale.
  const env = r.inspection.envelope_mm ?? union(parts.map((p) => p.bbox_mm));
  const g04 = maxDev(env, truth.envelope);
  add({
    check: 'G-04',
    value: g04,
    threshold: `${T.envelope_mm} mm (proposed)`,
    verdict: le(g04, T.envelope_mm),
  });
  if (spec) {
    const scale = Math.max(
      ...[0, 1, 2].map((a) => Math.abs((env[1][a]! - env[0][a]!) / spec.envelope[a]! - 1)),
    );
    add({
      check: 'G-04 scale',
      value: scale,
      threshold: `|scale - 1| <= ${T.scale} (proposed)`,
      verdict: le(scale, T.scale),
    });
  }

  // G-05: total volume against the analytic truth.
  const volume = parts.reduce((t, p) => t + p.volume_mm3, 0);
  const rel = Math.abs(volume - truth.volume_mm3) / truth.volume_mm3;
  add({
    check: 'G-05',
    value: rel,
    threshold: `relative ${T.volume_rel} (proposed)`,
    verdict: le(rel, T.volume_rel),
    note: truth.volume_note,
  });

  // G-06 to G-08 on the separate parts (the product's own layer 2 code).
  if (spec) {
    for (const row of pairRows(id, spec, r.inspection)) add(row);
  } else
    for (const rule of ['G-06', 'G-07', 'G-08'])
      add({
        check: rule,
        value: null,
        threshold: 'n/a',
        verdict: 'n/a',
        note: 'no part spec (an engine program or a wardrobe run): the pair checks run on the spec fixtures',
      });

  // G-09: faces per part.
  const faces = Math.max(...parts.map((p) => p.faces));
  add({
    check: 'G-09',
    value: faces,
    threshold: `${T.faces} faces per part (proposed)`,
    verdict: le(faces, T.faces),
  });

  // G-10: the same job twice gives the same GLB bytes on this machine.
  const same = again.ok && again.outputs.glb && sha(again.outputs.glb) === report.glb_sha256;
  add({
    check: 'G-10',
    value: report.glb_sha256!.slice(0, 16),
    threshold: 'identical SHA-256 run to run',
    verdict: same ? 'pass' : 'fail',
    note: 'hashes are machine-specific; the check is run to run on one machine',
  });

  // RT-8: the GLB re-read per part, frame L, against the truth box.
  const back = glbBoxesL(r.outputs.glb);
  const rt8 = sameIds
    ? Math.max(
        ...ids.map((k) => (back.has(k) ? maxDev(back.get(k)!, truth.parts.get(k)!) : Infinity)),
      )
    : Infinity;
  add({
    check: 'RT-8',
    value: rt8,
    threshold: `${RT_FINE_MM} mm per face (doc 19)`,
    verdict: le(rt8, RT_FINE_MM),
  });

  // G-12: the compiler's intent rules (refusals are in packages/design negative.test.ts).
  add(
    compileErrors === null
      ? {
          check: 'G-12',
          value: null,
          threshold: 'n/a',
          verdict: 'n/a',
          note: 'engine program, not compiled',
        }
      : {
          check: 'G-12',
          value: compileErrors,
          threshold: '0 compiler errors',
          verdict: le(compileErrors, 0),
        },
  );
  return { report, result: r };
}

// ---- doc 11 fixtures a to f: engine programs ---------------------------------------------------

type V3 = [number, number, number];
type Op =
  | { op: 'box' | 'cut_box'; min: V3; max: V3 }
  | { op: 'cut_cylinder'; axis: 'z'; min: V3; max: V3; segs: number };
/** A box in frame L as the runner's frame S op (y negated, so min and max swap on y). */
const toS = (op: Op): Op => ({
  ...op,
  min: [op.min[0], -op.max[1], op.min[2]],
  max: [op.max[0], -op.min[1], op.max[2]],
});
const ngonArea = (r: number, n: number) => 0.5 * n * r * r * Math.sin((2 * Math.PI) / n);
const vol = (lo: V3, hi: V3) => (hi[0] - lo[0]) * (hi[1] - lo[1]) * (hi[2] - lo[2]);

interface Doc11 {
  id: string;
  parts: { id: string; ops: Op[]; box: [V3, V3] }[];
  volume: number;
  note: string;
}

/** A z cylinder cutter of radius `r` centred at (x, y), from z0 to z1, frame L. */
const zCut = (x: number, y: number, r: number, z0: number, z1: number, segs: number): Op => ({
  op: 'cut_cylinder',
  axis: 'z',
  min: [x - r, y - r, z0],
  max: [x + r, y + r, z1],
  segs,
});

const DOC11: Doc11[] = (() => {
  const wall: V3 = [4000, 230, 2700];
  const wallVol = 4000 * 230 * 2700 - 900 * 230 * 2100 - 1200 * 230 * 1200;
  const holes: Op[] = [];
  for (let i = 0; i < 10; i++)
    for (let j = 0; j < 10; j++) holes.push(zCut(100 + 200 * i, 50 + 100 * j, 15, -11, 29, 32));
  const legs = [
    [25, 25],
    [1125, 25],
    [25, 525],
    [1125, 525],
  ];
  return [
    {
      // Doc 11 used 1234.5 x 678.9 x 42.1; the program takes integer mm only, so the AHS-P01.4
      // RT-1 size is used (as in executors.test.ts).
      id: 'a_box_1234x679x42',
      parts: [
        {
          id: 'slab',
          ops: [{ op: 'box', min: [0, 0, 0], max: [1234, 679, 42] }],
          box: [
            [0, 0, 0],
            [1234, 679, 42],
          ],
        },
      ],
      volume: 1234 * 679 * 42,
      note: 'planar; size rounded to integer mm from doc 11 (1234.5 x 678.9 x 42.1)',
    },
    ...[32, 128].map((segs): Doc11 => ({
      id: `b_box_minus_cyl_${segs}`,
      parts: [
        {
          id: 'block',
          ops: [
            { op: 'box', min: [0, 0, 0], max: [100, 100, 50] },
            zCut(50, 50, 20, -15, 65, segs),
          ],
          box: [
            [0, 0, 0],
            [100, 100, 50],
          ],
        },
      ],
      volume: 100 * 100 * 50 - ngonArea(20, segs) * 50,
      note: `faceted: against the ${segs}-gon reference (bench.py ngon_area)`,
    })),
    {
      id: 'c_table_1200x600x750',
      parts: [
        {
          id: 'top',
          ops: [{ op: 'box', min: [0, 0, 725], max: [1200, 600, 750] }],
          box: [
            [0, 0, 725],
            [1200, 600, 750],
          ],
        },
        ...legs.map(([x, y], i) => ({
          id: `leg_${i + 1}`,
          ops: [{ op: 'box' as const, min: [x!, y!, 0] as V3, max: [x! + 50, y! + 50, 725] as V3 }],
          box: [
            [x!, y!, 0],
            [x! + 50, y! + 50, 725],
          ] as [V3, V3],
        })),
      ],
      volume: 1200 * 600 * 25 + 4 * 50 * 50 * 725,
      note: 'planar',
    },
    {
      id: 'd_cabinet_3_drawers',
      parts: [
        {
          id: 'carcass',
          ops: [
            { op: 'box', min: [0, 0, 0], max: [600, 580, 750] },
            { op: 'cut_box', min: [18, 18, 18], max: [582, 598, 732] },
          ],
          box: [
            [0, 0, 0],
            [600, 580, 750],
          ],
        },
        ...[0, 1, 2].map((i) => {
          const z0 = 3 + i * 249;
          return {
            id: `front_${i + 1}`,
            ops: [{ op: 'box' as const, min: [3, 580, z0] as V3, max: [597, 598, z0 + 246] as V3 }],
            box: [
              [3, 580, z0],
              [597, 598, z0 + 246],
            ] as [V3, V3],
          };
        }),
      ],
      volume: 600 * 580 * 750 - 564 * 562 * 714 + 3 * 594 * 18 * 246,
      note: 'planar; fronts proud of the carcass by 18 mm (RT-5 shape)',
    },
    {
      id: 'e_wall_openings',
      parts: [
        {
          id: 'wall',
          ops: [
            { op: 'box', min: [0, 0, 0], max: wall },
            { op: 'cut_box', min: [550, -85, -100], max: [1450, 315, 2100] },
            { op: 'cut_box', min: [2400, -85, 900], max: [3600, 315, 2100] },
          ],
          box: [[0, 0, 0], wall],
        },
      ],
      volume: wallVol,
      note: 'planar; cutters overshoot the faces',
    },
    {
      id: 'e_wall_openings_flush',
      parts: [
        {
          id: 'wall',
          ops: [
            { op: 'box', min: [0, 0, 0], max: wall },
            { op: 'cut_box', min: [550, 0, 0], max: [1450, 230, 2100] },
            { op: 'cut_box', min: [2400, 0, 900], max: [3600, 230, 2100] },
          ],
          box: [[0, 0, 0], wall],
        },
      ],
      volume: wallVol,
      note: 'planar; cutters exactly flush with the faces and the floor (coplanar cuts)',
    },
    {
      id: 'f_repeat_100_cuts',
      parts: [
        {
          id: 'plate',
          ops: [{ op: 'box', min: [0, 0, 0], max: [2000, 1000, 18] }, ...holes],
          box: [
            [0, 0, 0],
            [2000, 1000, 18],
          ],
        },
      ],
      volume: 2000 * 1000 * 18 - 100 * ngonArea(15, 32) * 18,
      note: 'faceted: against the 32-gon reference (bench.py ngon_area)',
    },
  ];
})();

function doc11Job(fx: Doc11): GeometryJobInput {
  const program = JSON.stringify({
    compiler: COMPILER_VERSION,
    format: 'tatva-solid-ops@1',
    frame: 'S',
    materials: [{ name: 'm1', rgb: [189, 181, 166] }],
    parts: fx.parts.map((p) => ({
      material: 'm1',
      name: `p_${p.id.replace(/_/g, '__')}`,
      ops: p.ops.map(toS),
    })),
    segments: { arc: 8, rail: 32 },
    units: 'mm',
  });
  return {
    program,
    name_map: Object.fromEntries(fx.parts.map((p) => [p.id, p.id])),
    expected: {},
    limits: { ...DEFAULT_EXECUTOR_LIMITS },
    want: { png: false, step: false },
  };
}

describe('AHS-P10.1 set 1: doc 11 fixtures a to f (engine programs)', () => {
  it('the truths are the bench.py formulas, not executor output', () => {
    expect(DOC11.map((f) => f.id)).toHaveLength(8);
    // Planar truths equal the box arithmetic of their own ops.
    for (const f of DOC11.filter((x) => x.note.startsWith('planar')))
      if (f.parts.every((p) => p.ops.length === 1))
        expect(f.volume).toBe(f.parts.reduce((t, p) => t + vol(p.box[0], p.box[1]), 0));
  });

  it.each(DOC11.map((f) => [f.id, f] as const))(
    '%s: G-01 to G-05, G-09, G-10, RT-8',
    async (id, fx) => {
      const truth: Truth = {
        parts: new Map(fx.parts.map((p) => [p.id, p.box])),
        envelope: union(fx.parts.map((p) => p.box)),
        volume_mm3: fx.volume,
        volume_note: fx.note,
      };
      const { report } = await layer2('doc11', id, doc11Job(fx), truth, null, null);
      expect(report.rows.filter((r) => r.verdict === 'fail')).toEqual([]);
    },
    BENCH_TIMEOUT,
  );
});

// ---- set 2: the chiral fixtures (AHS-P01.4) and the desk@1 generator ------------------------------

const part = (id: string, role: PartSpecPart['role'], at: V3, size: V3): PartSpecPart => ({
  id,
  role,
  frame: { at, rot_z_deg: 0 },
  ops: [{ op: 'box', size }],
  finish_id: null,
  board_mm: null,
  grain: 'none',
});
const specOf = (family: PartSpec['family'], parts: PartSpecPart[]): PartSpec => ({
  schema: 'part-spec-1',
  family,
  family_version: `${family}@1`,
  params: {},
  parts,
  envelope: [0, 1, 2].map((a) =>
    Math.max(...parts.map((p) => p.frame.at[a]! + (p.ops[0] as { size: V3 }).size[a]!)),
  ) as V3,
});

/** AHS-P01.4 `rt1_box_1234x679x42`. */
const RT1_BOX = specOf('table', [part('top', 'top', [0, 0, 0], [1234, 679, 42])]);
/** AHS-P01.4 `rt2_chiral_desk_left_return`: a 400 mm return on the left reaching forward. */
const RT2_DESK = specOf('desk', [
  part('top', 'top', [0, 0, 710], [1400, 700, 30]),
  part('return_top', 'top', [0, 700, 710], [400, 400, 30]),
  part('side_l', 'side', [0, 0, 0], [30, 700, 710]),
  part('side_r', 'side', [1370, 0, 0], [30, 700, 710]),
  part('return_leg', 'leg', [0, 1070, 0], [400, 30, 710]),
]);
/** RT-5: a 580 deep carcass with an 18 mm drawer front proud of it (fixture d). */
const RT5_DRAWERS = specOf('storage', [
  part('side_l', 'side', [0, 0, 0], [18, 580, 720]),
  part('side_r', 'side', [582, 0, 0], [18, 580, 720]),
  part('bottom', 'bottom', [18, 0, 0], [564, 580, 18]),
  part('drawer_front', 'front', [0, 580, 0], [600, 18, 720]),
]);
/** The `desk@1` generator's chiral desk (AHS-P04.1): left return, right pedestal. */
const GEN_DESK = buildPartSpec('desk', {
  overall_width: 1400,
  overall_depth: 700,
  return_length: 400,
  return_side: 'left',
  pedestal: 'right',
  drawers: 2,
}).spec;

const boxOf = (p: PartSpecPart): GeometryBBoxMm => {
  const b = partBoxMm(p)!;
  return [b.min, b.max];
};
/** Truth by construction: the spec's own boxes and their analytic volume (planar parts only). */
function specTruth(spec: PartSpec): Truth {
  const parts = new Map(spec.parts.map((p) => [p.id, boxOf(p)]));
  const v = spec.parts.map((p) => analyticVolume(p));
  if (v.some((x) => x === null)) throw new Error('no analytic volume');
  return {
    parts,
    envelope: union([...parts.values()]),
    volume_mm3: (v as number[]).reduce((t, x) => t + x, 0),
    volume_note: 'planar; truth from the spec boxes',
  };
}

/** The merged plan GLB of `spec` placed at `at` in the benchmark home, from the Manifold GLB. */
async function merged(spec: PartSpec, glb: Uint8Array, at: ReferencePlacement) {
  const f = referencePiece(spec, at, LEVEL);
  const scene = PlanScene.parse({ ...BENCHMARK_HOME, furniture: [f] });
  const assembly = { spec_hash: await specHash(spec), bytes: glb, reason: null };
  return { piece: f, scene, glb: planToGlb(scene, new Map(), new Map([[f.id, assembly]])).glb };
}

/** G-11 / RT-10: every merged part node closed, outward, with its built volume. */
function g11(glb: Uint8Array, built: GeometryResult): Row {
  const want = new Map(built.inspection!.parts.map((p) => [p.part_id, p.volume_mm3 / 1e9]));
  const bad: string[] = [];
  const nodes = worldMeshNodes(glb).filter((n) => typeof n.extras.tatva_part === 'string');
  for (const n of nodes) {
    const c = checkSolid(n.tris);
    const w = want.get(n.extras.tatva_part as string);
    if (c.unpaired || c.flipped || !w || Math.abs(c.volume / w - 1) > G11_VOLUME_REL)
      bad.push(`${n.name} unpaired=${c.unpaired} flipped=${c.flipped} vol=${c.volume}`);
  }
  const all = nodes.length === want.size;
  return {
    check: 'G-11 / RT-10',
    value: bad.length + (all ? 0 : 1),
    threshold: `0 bad part nodes; volume within ${G11_VOLUME_REL} (float32)`,
    verdict: bad.length === 0 && all ? 'pass' : 'fail',
    note: bad.length ? bad.join('; ') : `${nodes.length} merged part nodes`,
  };
}

/** The whole merged plan GLB (walls, floors, boxes and parts): closed nodes wound outward. */
function wholePlanWinding(glb: Uint8Array): Row {
  const bad: string[] = [];
  let closed = 0;
  for (const n of worldMeshNodes(glb)) {
    if (n.extras.kind === 'floor') continue;
    closed++;
    const c = checkSolid(n.tris);
    if (c.unpaired || c.flipped || !(c.volume > 0)) bad.push(n.name);
  }
  return {
    check: 'G-11 whole plan',
    value: bad.length,
    threshold: '0 inconsistent closed nodes (planToGlb walls included)',
    verdict: le(bad.length, 0),
    note: bad.length ? bad.slice(0, 5).join('; ') : `${closed} closed nodes`,
  };
}

/** RT-6: GLB node names decode to the part ids, and the merged nodes carry the same ids. */
function rt6(executorGlb: Uint8Array, plan: Uint8Array, spec: PartSpec): Row {
  const ids = spec.parts.map((p) => p.id).sort();
  const fromNames = worldMeshNodes(executorGlb)
    .map((n) => partIdOf(n.name) ?? n.name)
    .sort();
  const fromPlan = worldMeshNodes(plan)
    .map((n) => n.extras.tatva_part)
    .filter((x): x is string => typeof x === 'string')
    .sort();
  const ok =
    JSON.stringify(fromNames) === JSON.stringify(ids) &&
    JSON.stringify(fromPlan) === JSON.stringify(ids);
  return {
    check: 'RT-6',
    value: ok ? ids.length : 'mismatch',
    threshold: 'names round trip',
    verdict: ok ? 'pass' : 'fail',
  };
}

/** RT-1: the merged one-box part against the planToGlb true-size box of the same piece, mm. */
async function rt1Dev(spec: PartSpec, glb: Uint8Array, at: ReferencePlacement): Promise<number> {
  const m = await merged(spec, glb, at);
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  const plain = worldMeshNodes(planToGlb(m.scene).glb).filter(
    (n) => n.extras.furniture_id === m.piece.id,
  );
  for (const t of plain.flatMap((n) => n.tris))
    for (const v of t.v) {
      const p = [v[0] * 1000, v[2] * 1000, v[1] * 1000];
      for (let a = 0; a < 3; a++) {
        lo[a] = Math.min(lo[a]!, p[a]!);
        hi[a] = Math.max(hi[a]!, p[a]!);
      }
    }
  if (plain.length !== 1) return Infinity;
  return maxDev(placedPartBoxesMm(m.glb).get('top')!, [lo, hi] as GeometryBBoxMm);
}

function centroidMm(boxes: Map<string, ReferenceBoxMm>, id: string): V3 {
  const [lo, hi] = boxes.get(id)!;
  return [0, 1, 2].map((a) => (lo[a]! + hi[a]!) / 2) as V3;
}

describe('AHS-P10.1 set 2: the chiral fixtures through the compiler, Manifold and the plan merge', () => {
  const cases: [string, PartSpec][] = [
    ['rt1_box_1234x679x42', RT1_BOX],
    ['rt2_chiral_desk_left_return', RT2_DESK],
    ['rt5_drawer_front_proud_18', RT5_DRAWERS],
    ['desk_at_1_left_return_right_pedestal', GEN_DESK],
  ];
  it.each(cases)(
    '%s',
    async (id, spec) => {
      const c = compilePart({ kind: 'spec', spec }, 'manifold');
      expect(c.job, JSON.stringify(c.findings)).not.toBeNull();
      // RT-7: the same spec compiles to the same program bytes.
      const c2 = compilePart({ kind: 'spec', spec }, 'manifold');
      const errors = c.findings.filter((f) => f.severity === 'error').length;
      const { report, result } = await layer2('chiral', id, c.job!, specTruth(spec), spec, errors);
      report.rows.push({
        check: 'RT-7',
        value: sha(new TextEncoder().encode(c.job!.program)).slice(0, 16),
        threshold: 'identical program bytes (and G-10 GLB)',
        verdict: c2.job?.program === c.job!.program ? 'pass' : 'fail',
      });
      const glb = result.outputs.glb!;

      // RT-1: the one-box part lands within 0.0001 mm of the planToGlb true-size box.
      // RT-2 (rotation 0), RT-3 (90) and RT-4 (270, elevation 450): every part centre where the
      // plan puts it, and the return west and in front of centre at rotation 0.
      for (const [rot, elev] of [
        [0, 0],
        [90, 0],
        [270, 450],
      ] as const) {
        const at = { x_mm: 2500, y_mm: 2000, rotation_deg: rot, elevation_mm: elev };
        const m = await merged(spec, glb, at);
        const boxes = placedPartBoxesMm(m.glb);
        if (rot === 0) report.rows.push(g11(m.glb, result), rt6(glb, m.glb, spec));
        if (spec === RT1_BOX && rot === 0) {
          // Gate at the AHS-P03.4 position (box corner near the sheet origin). At 2.5 m the
          // float32 step of the GLB is about 0.00024 mm, so the value there is recorded, not gated.
          for (const [x, y, gate] of [
            [617, 340, true],
            [2500, 2000, false],
          ] as const) {
            const dev = await rt1Dev(spec, glb, {
              x_mm: x,
              y_mm: y,
              rotation_deg: 0,
              elevation_mm: 0,
            });
            report.rows.push(
              gate
                ? {
                    check: 'RT-1',
                    value: dev,
                    threshold: `${RT_FINE_MM} mm`,
                    verdict: le(dev, RT_FINE_MM),
                  }
                : {
                    check: 'RT-1 at 2.5 m',
                    value: dev,
                    threshold: 'recorded only',
                    verdict: 'n/a',
                    note: 'float32 metres: half a step at 2.5 m is about 0.00012 mm',
                  },
            );
          }
        }
        if (spec === RT5_DRAWERS && rot === 0) {
          const depth =
            Math.max(...[...boxes.values()].map((b) => b[1][1])) -
            Math.min(...[...boxes.values()].map((b) => b[0][1]));
          const dev = Math.abs(depth - 598);
          report.rows.push({
            check: 'RT-5',
            value: depth,
            threshold: `envelope depth 598 within ${RT_PLACED_MM} mm, merge scale 1`,
            verdict:
              spec.envelope[1] === 598 && m.piece.size.depth_mm === 598
                ? le(dev, RT_PLACED_MM)
                : 'fail',
          });
        }
        if (spec === RT2_DESK || spec === GEN_DESK) {
          // Every part centre equals the hand placement of its frame L box (rotate about the
          // piece centre, clockwise on the sheet, plan y down; elevation adds to z).
          const [W, D] = spec.envelope;
          const rad = (rot * Math.PI) / 180;
          let worst = 0;
          for (const p of spec.parts) {
            const [lo, hi] = boxOf(p);
            const lx = (lo[0] + hi[0]) / 2 - W / 2;
            const ly = (lo[1] + hi[1]) / 2 - D / 2;
            const want: V3 = [
              2500 + lx * Math.cos(rad) - ly * Math.sin(rad),
              2000 + lx * Math.sin(rad) + ly * Math.cos(rad),
              (lo[2] + hi[2]) / 2 + elev,
            ];
            const got = centroidMm(boxes, p.id);
            worst = Math.max(worst, ...[0, 1, 2].map((a) => Math.abs(got[a]! - want[a]!)));
          }
          const ret = centroidMm(boxes, 'return_top');
          const side =
            rot === 0
              ? ret[0] < 2500 && ret[1] > 2000
              : rot === 90
                ? ret[0] < 2500 && ret[1] < 2000
                : ret[0] > 2500 && ret[1] > 2000;
          const bottom = Math.min(...[...boxes.values()].map((b) => b[0][2]));
          const rt = rot === 0 ? 'RT-2' : rot === 90 ? 'RT-3' : 'RT-4';
          report.rows.push({
            check: rt,
            value: worst,
            threshold: `part centres within ${RT_PLACED_MM} mm; return on its side${rot === 270 ? '; bottom at 450' : ''}`,
            verdict:
              worst <= RT_PLACED_MM &&
              side &&
              (rot !== 270 || Math.abs(bottom - 450) <= RT_PLACED_MM)
                ? 'pass'
                : 'fail',
          });
          if (rot === 90) {
            const fp = furnitureFootprint(m.piece);
            const all = [...boxes.values()];
            const d = Math.max(
              Math.abs(Math.min(...all.map((b) => b[0][0])) - Math.min(...fp.map((p) => p.x))),
              Math.abs(Math.max(...all.map((b) => b[1][0])) - Math.max(...fp.map((p) => p.x))),
              Math.abs(Math.min(...all.map((b) => b[0][1])) - Math.min(...fp.map((p) => p.y))),
              Math.abs(Math.max(...all.map((b) => b[1][1])) - Math.max(...fp.map((p) => p.y))),
            );
            report.rows.push({
              check: 'RT-3 footprint',
              value: d,
              threshold: `furnitureFootprint within ${RT_PLACED_MM} mm`,
              verdict: le(d, RT_PLACED_MM),
            });
          }
        }
      }
      expect(report.rows.filter((r) => r.verdict === 'fail')).toEqual([]);
    },
    BENCH_TIMEOUT,
  );
});

// ---- set 3: the AHS-P04.7 reference set (hand truths) -------------------------------------------

type Bbox = ReferenceBoxMm;
interface Ref {
  id: string;
  family: string;
  params: Record<string, unknown>;
  placement: ReferencePlacement | null;
  chiral?: { parts: string[] };
  truths: {
    parts: { id: string; bbox_mm: Bbox }[];
    envelope_mm: Bbox;
    volume_mm3: number;
    panel_area_m2_by_board: Record<string, number>;
    placed?: {
      footprint_bbox_mm: [[number, number], [number, number]];
      parts: { id: string; bbox_mm: Bbox }[];
    };
  };
}
const REF_DIR = join(__dirname, '../../../../../packages/design/src/plan/parts/reference');
const REFS = readdirSync(REF_DIR)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => JSON.parse(readFileSync(join(REF_DIR, f), 'utf8')) as Ref);

function compileRef(fx: Ref) {
  if (fx.family !== 'wardrobe_run') {
    const spec = buildPartSpec(fx.family as never, fx.params as never).spec;
    return { c: compilePart({ kind: 'spec', spec }, 'manifold'), spec };
  }
  const run = {
    level_id: LEVEL,
    wall_id: 'no-wall',
    side: 'left',
    ...(fx.params.run as { id: string }),
  } as {
    id: string;
  };
  const scene = PlanScene.parse({ ...BENCHMARK_HOME, cabinet_runs: [run] });
  const c = compilePart(
    { kind: 'wardrobe_run', scene, run_id: run.id, visual: fx.params.visual !== false },
    'manifold',
  );
  return { c, spec: null };
}

/** The first result of each reference build, kept for the controls below. */
const refBuilt = new Map<string, { spec: PartSpec | null; glb: Uint8Array }>();

describe('AHS-P10.1 set 3: the AHS-P04.7 reference set against its hand truths', () => {
  it('reads all ten reference fixtures', () => {
    expect(REFS).toHaveLength(10);
  });

  it.each(REFS.map((r) => [r.id, r] as const))(
    '%s',
    async (id, fx) => {
      const { c, spec } = compileRef(fx);
      expect(c.job, JSON.stringify(c.findings)).not.toBeNull();
      const truth: Truth = {
        parts: new Map(fx.truths.parts.map((p) => [p.id, p.bbox_mm])),
        envelope: fx.truths.envelope_mm,
        volume_mm3: fx.truths.volume_mm3,
        volume_note: 'planar; hand truth (AHS-P04.7)',
      };
      const errors = c.findings.filter((f) => f.severity === 'error').length;
      const { report, result } = await layer2('reference', id, c.job!, truth, spec, errors);
      expect(result.ok).toBe(true);
      const glb = result.outputs.glb!;
      refBuilt.set(id, { spec, glb });

      // RT-9 on the one piece whose parts are all cut panels (base_600): the hand panel area
      // against the built panels' volume over thickness. The other modules are in manifold.test.ts.
      if (id === 'base_600') {
        const area =
          Object.values(fx.truths.panel_area_m2_by_board).reduce((t, v) => t + v, 0) * 1e6;
        const measured = result.inspection!.parts.reduce((t, p) => {
          const thick = Math.min(...[0, 1, 2].map((i) => p.bbox_mm[1][i]! - p.bbox_mm[0][i]!));
          return t + p.volume_mm3 / thick;
        }, 0);
        const rel = Math.abs(measured - area) / area;
        report.rows.push({
          check: 'RT-9',
          value: rel,
          threshold: 'relative 1e-4 (0.01 per cent)',
          verdict: le(rel, 1e-4),
        });
      }

      if (spec && fx.placement) {
        const m = await merged(spec, glb, fx.placement);
        const boxes = placedPartBoxesMm(m.glb);
        const misses = placedBoxMisses(fx.truths.placed!.parts, boxes, RT_PLACED_MM);
        const rt =
          fx.placement.rotation_deg === 270 && fx.placement.elevation_mm === 450
            ? 'RT-4'
            : fx.chiral
              ? 'RT-2'
              : 'placed truths';
        report.rows.push({
          check: `${rt} (rotation ${fx.placement.rotation_deg})`,
          value: misses.length,
          threshold: `every placed part box within ${RT_PLACED_MM} mm of the hand truth`,
          verdict: le(misses.length, 0),
          ...(misses.length ? { note: misses.slice(0, 5).join('; ') } : {}),
        });
        const fp = furnitureFootprint(m.piece);
        const [[x0, y0], [x1, y1]] = fx.truths.placed!.footprint_bbox_mm;
        const d = Math.max(
          Math.abs(Math.min(...fp.map((p) => p.x)) - x0),
          Math.abs(Math.max(...fp.map((p) => p.x)) - x1),
          Math.abs(Math.min(...fp.map((p) => p.y)) - y0),
          Math.abs(Math.max(...fp.map((p) => p.y)) - y1),
        );
        report.rows.push({
          check: 'RT-3 footprint',
          value: d,
          threshold: `${RT_PLACED_MM} mm`,
          verdict: le(d, RT_PLACED_MM),
        });
        report.rows.push(g11(m.glb, result), rt6(glb, m.glb, spec), wholePlanWinding(m.glb));
      } else
        report.rows.push({
          check: 'placed truths',
          value: null,
          threshold: 'n/a',
          verdict: 'n/a',
          note: spec
            ? 'no placement in the fixture'
            : 'a wardrobe run is placed by its wall (AHS-P04.7 gap)',
        });
      expect(report.rows.filter((r) => r.verdict === 'fail')).toEqual([]);
    },
    BENCH_TIMEOUT,
  );
});

// ---- set 4: profile ops (AHS-P09.4), one part each so no pair check is involved ------------------

/** One profile part at the origin, as a `shelf_unit` spec (decorative profiles). */
function profileSpec(op: PartSpecPart['ops'][number]): PartSpec {
  const p: PartSpecPart = {
    id: 'profile',
    role: 'other',
    frame: { at: [0, 0, 0], rot_z_deg: 0 },
    ops: [op],
    finish_id: null,
    board_mm: null,
    grain: 'none',
  };
  const u = partSpecUnionMm([p])!;
  return {
    schema: 'part-spec-1',
    family: 'shelf_unit',
    family_version: 'shelf_unit@1',
    params: {},
    parts: [p],
    envelope: [0, 1, 2].map((a) => u.max[a]! - u.min[a]!) as V3,
  };
}

describe('AHS-P10.1 set 4: profile ops (sweep and revolve) against their analytic volume', () => {
  const cases: [string, PartSpec][] = [
    [
      'sweep_ogee_30_u_path',
      profileSpec({
        op: 'sweep',
        profile_id: 'ogee_30',
        path: [
          [600, 400, 0],
          [600, 0, 0],
          [0, 0, 0],
          [0, 400, 0],
        ],
      }),
    ],
    [
      'revolve_leg_turned_700_32',
      profileSpec({ op: 'revolve', profile_id: 'leg_turned_700', axis: 'z', segments: 32 }),
    ],
  ];
  it.each(cases)(
    '%s',
    async (id, spec) => {
      const u = partSpecUnionMm(spec.parts)!;
      expect(u.min).toEqual([0, 0, 0]);
      const c = compilePart({ kind: 'spec', spec }, 'manifold');
      expect(c.job, JSON.stringify(c.findings)).not.toBeNull();
      const errors = c.findings.filter((f) => f.severity === 'error').length;
      const truth: Truth = {
        ...specTruth(spec),
        volume_note:
          'faceted: the exact volume of the mitred sweep or n-gon turning (profileVolumeMm3)',
      };
      const { report } = await layer2('profile', id, c.job!, truth, spec, errors);
      expect(report.rows.filter((r) => r.verdict === 'fail')).toEqual([]);
    },
    BENCH_TIMEOUT,
  );
});

// ---- negative controls: the suite must catch a mirror and a 1 mm offset ---------------------------

describe('AHS-P10.1 negative controls', () => {
  it(
    'acceptance 2: a mirrored build of each chiral desk fails RT-2 or RT-4 on its chiral parts',
    async () => {
      for (const fx of REFS.filter((r) => r.chiral)) {
        const spec = refBuilt.get(fx.id)?.spec ?? compileRef(fx).spec!;
        for (const axis of [0, 1] as const) {
          // Test-only mirror (the reflection a dropped sign in the compiler would cause); the
          // production compiler is not changed.
          const bad = mirrorPartSpec(spec, axis);
          const r = await run(compilePart({ kind: 'spec', spec: bad }, 'manifold').job!);
          expect(r.ok).toBe(true);
          const m = await merged(bad, r.outputs.glb!, fx.placement!);
          const misses = placedBoxMisses(
            fx.truths.placed!.parts,
            placedPartBoxesMm(m.glb),
            RT_PLACED_MM,
          );
          const chiral = misses.filter((x) => fx.chiral!.parts.some((p) => x.startsWith(`${p}:`)));
          CONTROLS.push({
            id: `mirror ${axis === 0 ? 'x' : 'y'} ${fx.id}`,
            expect: 'RT-2/RT-4 placed truths fail on the chiral parts',
            observed: `${chiral.length} chiral misses, ${misses.length} in all`,
            caught: chiral.length > 0,
          });
          expect(chiral.length, `${fx.id} axis ${axis}`).toBeGreaterThan(0);
        }
      }
    },
    BENCH_TIMEOUT,
  );

  it(
    'acceptance 6: a 1 mm offset in one emitted op (a compiler off-by-one) fails G-03',
    async () => {
      const fx = REFS.find((r) => r.id === 'table_1200x600x750')!;
      const { c } = compileRef(fx);
      const program = JSON.parse(c.job!.program) as { parts: { ops: { min: V3; max: V3 }[] }[] };
      const op = program.parts[1]!.ops[0]!;
      op.min[0] += 1;
      op.max[0] += 1;
      const r = await run({ ...c.job!, program: JSON.stringify(program) });
      expect(r.ok).toBe(true);
      const dev = Math.max(
        ...fx.truths.parts.map((t) =>
          maxDev(r.inspection!.parts.find((p) => p.part_id === t.id)!.bbox_mm, t.bbox_mm),
        ),
      );
      CONTROLS.push({
        id: 'offset +1 mm table_1200x600x750',
        expect: 'G-03 fails',
        observed: `worst face ${dev} mm against ${T.bbox_mm} mm`,
        caught: dev > T.bbox_mm,
      });
      expect(dev).toBeGreaterThan(T.bbox_mm);
    },
    BENCH_TIMEOUT,
  );
  it(
    'a floating part and an overlapping pair fail G-08 and G-06',
    async () => {
      // The RT-1 box with a leg hung 100 mm below it (floating) and a block sunk 10 mm into it.
      const spec = specOf('table', [
        part('top', 'top', [0, 0, 700], [1234, 679, 42]),
        part('leg', 'leg', [0, 0, 0], [50, 50, 600]),
        part('block', 'rail', [600, 300, 690], [50, 50, 50]),
      ]);
      const r = await run(compilePart({ kind: 'spec', spec }, 'manifold').job!);
      expect(r.ok, `${r.error_code} ${r.error_message}`).toBe(true);
      const rows = pairRows('control', spec, r.inspection!);
      const failed = rows.filter((x) => x.verdict === 'fail').map((x) => x.check);
      CONTROLS.push({
        id: 'floating leg and sunk block',
        expect: 'G-06 and G-08 fail',
        observed: `failed ${failed.join(', ') || 'nothing'}`,
        caught: failed.includes('G-06') && failed.includes('G-08'),
      });
      expect(failed).toEqual(expect.arrayContaining(['G-06', 'G-08']));
    },
    BENCH_TIMEOUT,
  );
});

// ---- the dated report ---------------------------------------------------------------------------

describe('AHS-P10.1 report', () => {
  it('covers every fixture of the three sets, and writes the report when asked', () => {
    expect(REPORT.filter((r) => r.set === 'doc11')).toHaveLength(DOC11.length);
    expect(REPORT.filter((r) => r.set === 'chiral')).toHaveLength(4);
    expect(REPORT.filter((r) => r.set === 'profile')).toHaveLength(2);
    expect(REPORT.filter((r) => r.set === 'reference')).toHaveLength(REFS.length);
    const out = process.env.GEOMETRY_BENCH_OUT;
    if (!out) return;
    const rows = REPORT.flatMap((f) => f.rows);
    const count = (v: Verdict) => rows.filter((r) => r.verdict === v).length;
    const report = {
      set: 'geometry-v1',
      label:
        'AHS-P10.1 geometry benchmark: doc 20 layer 2 and doc 19 round trips on the executor of record',
      run_date: new Date().toISOString().slice(0, 10),
      runtime_note:
        'GLB hashes and executor times are machine-specific: G-10 is checked run to run on the machine that ran it; times are for trend only, never a gate.',
      platform: `${process.platform} ${process.arch}, Node ${process.version}`,
      executor: {
        id: 'manifold',
        version: MANIFOLD_EXECUTOR_VERSION,
        package: `manifold-3d ${MANIFOLD_PACKAGE_VERSION}`,
      },
      compiler: COMPILER_VERSION,
      sculta_arm: 'not run: D-AHS-02 recorded Manifold, not Sculta',
      thresholds_status: 'proposed, not adopted (D-AHS-10 open)',
      thresholds: {
        g03_bbox_mm: T.bbox_mm,
        g04_envelope_mm: T.envelope_mm,
        g04_scale: T.scale,
        g05_volume_rel: T.volume_rel,
        g06_intersection_mm3: T.intersection_mm3,
        g07_contact_gap_mm: T.contact_gap_mm,
        g09_faces: T.faces,
        g11_volume_rel: G11_VOLUME_REL,
        rt_fine_mm: RT_FINE_MM,
        rt_placed_mm: RT_PLACED_MM,
        rt9_area_rel: 1e-4,
      },
      not_here: {
        'G-12 refusals': 'packages/design/src/plan/parts/negative.test.ts (8 refusals, no job)',
        'RT-9 per module':
          'apps/worker/src/geometry/executor/manifold.test.ts (every module and wardrobe inside)',
        'RT-6 and RT-7 at 100 compiles': 'packages/design/src/plan/parts/compile.test.ts',
      },
      summary: {
        fixtures: REPORT.length,
        rows: rows.length,
        pass: count('pass'),
        fail: count('fail'),
        not_applicable: count('n/a'),
      },
      controls: CONTROLS,
      fixtures: REPORT,
    };
    writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
    const fmt = (v: Row['value']) =>
      typeof v === 'number'
        ? Number.isInteger(v)
          ? String(v)
          : v.toExponential(2)
        : String(v ?? '');
    const md = [
      `# Geometry benchmark ${report.run_date} (AHS-P10.1)`,
      '',
      `Executor ${report.executor.id} ${report.executor.version} (${report.executor.package}), compiler ${report.compiler}, ${report.platform}.`,
      `Every threshold is ${report.thresholds_status}. Sculta arm: ${report.sculta_arm}.`,
      `${report.runtime_note}`,
      '',
      `Rows: ${rows.length}; pass ${count('pass')}, fail ${count('fail')}, not applicable ${count('n/a')}.`,
      '',
      '| Set | Fixture | Fails | Worst G-03 (mm) | G-05 (relative) | Executor ms |',
      '| --- | --- | --- | --- | --- | --- |',
      ...REPORT.map((f) => {
        const g = (c: string) => fmt(f.rows.find((r) => r.check === c)?.value ?? null);
        return `| ${f.set} | ${f.id} | ${f.rows.filter((r) => r.verdict === 'fail').length} | ${g('G-03')} | ${g('G-05')} | ${f.executor_wall_ms === null ? '' : Math.round(f.executor_wall_ms)} |`;
      }),
      '',
      '## Negative controls',
      '',
      ...CONTROLS.map((c) => `- ${c.id}: ${c.caught ? 'caught' : 'NOT caught'} (${c.observed}).`),
      '',
    ].join('\n');
    writeFileSync(out.replace(/\.json$/, '.md'), md);
  });
});
