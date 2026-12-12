import {
  chmodSync,
  existsSync,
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
  PartSpec,
  type ExecutorLimits,
  type GeometryJobInput,
} from '@tatva/contracts';
import { buildPartSpec, compilePart } from '@tatva/design';
import { GeomEvalData, geomEvalJobId, geomKeySegment, geomStorageKey } from '@tatva/storage';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { parseNames, parseProgram, partIdOf } from './child/manifold-child.mjs';
import { childArgv, createManifoldExecutor, readCapped } from './executor/manifold';
import { createWorkerExecutors } from './executor/registry';
import { checkGlb, GlbRefused } from './glb-guard';
import { prlimitBin, runSandboxed } from './sandbox';

/**
 * AHS-P10.4: abuse cases against the shipped sandbox (AHS research doc 27 sections 1, 4, 7 and 11).
 * Every case runs the real code: the real Manifold child through `createManifoldExecutor`, or a
 * probe started with the executor's own child flags, or a hostile stand-in for the child (a shell
 * script given as the executor's `nodeBin`, standing for an engine that has been compromised).
 * Each test names the layer it expects to stop the attack, so a case that is stopped by the wrong
 * layer fails:
 *
 * - `parser`: the child's strict `tatva-solid-ops@1` reader (exit 2).
 * - `face cap`: the child's per-part face limit (exit 3).
 * - `wall clock`: the parent kills the process group (`killed: 'wall'`).
 * - `rlimit`: `prlimit` CPU, data and file size limits (Linux only: CI on ubuntu and the worker
 *   image; skipped on macOS, where only the wall clock applies).
 * - `permission model`: Node's `--permission` flags from `childArgv`.
 * - `output reader`: `readCapped` in the executor (fixed names, size cap, no links).
 * - `glb guard`: `checkGlb` before anything is stored.
 * - `spec rules`, `payload schema`: zod at the edges, before anything compiles or runs.
 *
 * After every test the per-job temp root must be empty (no job directory left behind).
 */
const node = process.execPath;
const linux = prlimitBin() !== null;
const tmpRoot = realpathSync(mkdtempSync(join(tmpdir(), 'geom-abuse-')));
// Outside every job directory: hostile scripts, fixtures, and files a probe must never reach.
const outside = realpathSync(mkdtempSync(join(tmpdir(), 'geom-abuse-outside-')));
const executor = createManifoldExecutor({ tmpRoot });
const probeDirs: string[] = [];
afterEach(() => {
  expect(readdirSync(tmpRoot)).toEqual([]);
});
afterAll(() => {
  for (const d of [tmpRoot, outside, ...probeDirs]) rmSync(d, { recursive: true, force: true });
});

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const GOLDEN_DIR = join(__dirname, '../../../../packages/design/src/plan/parts/__golden__');
const tableText = readFileSync(
  join(GOLDEN_DIR, 'table_1200x600x750.solid-ops.json'),
  'utf8',
).trim();
type Prog = Record<string, unknown> & {
  materials: { name: string; rgb: number[] }[];
  parts: { name: string; material: string; ops: unknown[] }[];
};
const table = (): Prog => JSON.parse(tableText) as Prog;

function namesOf(program: string): Record<string, string> {
  const parsed = JSON.parse(program) as { parts?: { name?: string }[] };
  const out: Record<string, string> = {};
  for (const p of parsed.parts ?? []) {
    const id = partIdOf(p.name);
    if (id) out[id] = id;
  }
  return out;
}

function jobOf(
  program: string,
  limits: Partial<ExecutorLimits> = {},
  name_map: Record<string, string> = namesOf(program),
): GeometryJobInput {
  return {
    program,
    name_map,
    expected: {},
    // Generous unless a test is about time: CI runs suites on a shared runner.
    limits: { ...DEFAULT_EXECUTOR_LIMITS, wall_ms: 15_000, ...limits },
    want: { png: false, step: false },
  };
}

/** A part of `n` disjoint z cylinders with `segs` sides (1,020 faces each at 256 sides). */
function cylinders(n: number, segs = 256): string {
  const p = table();
  const ops = Array.from({ length: n }, (_, i) => ({
    op: 'cylinder',
    axis: 'z',
    min: [(i % 20) * 30, Math.floor(i / 20) * 30, 0],
    max: [(i % 20) * 30 + 20, Math.floor(i / 20) * 30 + 20, 100],
    segs,
  }));
  return JSON.stringify({ ...p, parts: [{ name: 'p_plate', material: 'm1', ops }] });
}

/** The heaviest program the parser still accepts: 256-sided spheres hulled along 64-point paths. */
function heaviestTubes(): string {
  const p = table();
  const path = Array.from({ length: 64 }, (_, i) => [i * 40, (i % 2) * 40, 0]);
  const ops: unknown[] = [];
  let text = '';
  for (let i = 0; ; i++) {
    ops.push({ op: 'tube', path: path.map(([x, y]) => [x, y! + i * 50, 0]), r: 15, segs: 256 });
    const next = JSON.stringify({ ...p, parts: [{ name: 'p_coil', material: 'm1', ops }] });
    if (next.length > 250_000) break;
    text = next;
  }
  return text;
}

/** Layer 2 for an accepted case: the GLB passes the guard and every part is watertight. */
function expectLayer2(r: Awaited<ReturnType<typeof executor.evaluate>>, job: GeometryJobInput) {
  expect(r.ok, `${r.error_code} ${r.error_message}`).toBe(true);
  const facts = checkGlb(r.outputs.glb!);
  expect([...facts.node_names].sort()).toEqual(Object.keys(job.name_map).sort());
  for (const part of r.inspection!.parts) {
    expect(part.watertight).toBe(true);
    expect(part.boundary_edges).toBe(0);
    expect(part.non_manifold_edges).toBe(0);
  }
}

/** A probe script run with the executor's own child flags (the permission model), in a job dir. */
async function probe(code: string, limits: Partial<ExecutorLimits> = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'geom-probe-')));
  probeDirs.push(dir);
  const file = join(dir, 'probe.mjs');
  writeFileSync(file, code);
  const flags = childArgv(dir, { limits: DEFAULT_EXECUTOR_LIMITS }).filter(
    (a) =>
      a.startsWith('--') &&
      !a.startsWith('--max-faces') &&
      a !== '--experimental-strip-types' &&
      a !== '--no-warnings',
  );
  const r = await runSandboxed({
    bin: node,
    argv: [...flags, file],
    cwd: dir,
    limits: { ...DEFAULT_EXECUTOR_LIMITS, wall_ms: 10_000, ...limits },
  });
  return { ...r, dir };
}

/**
 * A hostile stand-in for the child: a shell script given to the executor as its `nodeBin`. It
 * ignores the argv and does what a compromised engine could do in its job directory.
 */
let scripts = 0;
function hostile(body: string) {
  const file = join(outside, `hostile-${++scripts}.sh`);
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
  return createManifoldExecutor({ tmpRoot, nodeBin: file });
}

/** Rewrites a GLB's JSON chunk (for hostile output fixtures). */
function repackGlb(glb: Uint8Array, edit: (json: Record<string, unknown>) => void): Uint8Array {
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  const jsonLen = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLen))) as Record<
    string,
    unknown
  >;
  edit(json);
  const rest = glb.subarray(20 + jsonLen);
  let bytes = new TextEncoder().encode(JSON.stringify(json));
  const pad = (4 - (bytes.byteLength % 4)) % 4;
  const padded = new Uint8Array(bytes.byteLength + pad).fill(0x20);
  padded.set(bytes);
  bytes = padded;
  const out = new Uint8Array(20 + bytes.byteLength + rest.byteLength);
  const o = new DataView(out.buffer);
  o.setUint32(0, 0x46546c67, true);
  o.setUint32(4, 2, true);
  o.setUint32(8, out.byteLength, true);
  o.setUint32(12, bytes.byteLength, true);
  o.setUint32(16, 0x4e4f534a, true);
  out.set(bytes, 20);
  out.set(rest, 20 + bytes.byteLength);
  return out;
}

// A real build of the table golden: its GLB and report are the base of the hostile fixtures.
let goodGlb: Uint8Array;
const FX = {
  inspection: join(outside, 'inspection.json'),
  good: join(outside, 'good.glb'),
  uri: join(outside, 'uri.glb'),
  ext: join(outside, 'ext.glb'),
  secret: join(outside, 'secret.glb'),
};
beforeAll(async () => {
  const r = await executor.evaluate(jobOf(tableText));
  expect(r.ok, `${r.error_code} ${r.error_message}`).toBe(true);
  goodGlb = r.outputs.glb!;
  const { executor_id: _id, executor_version: _v, ...report } = r.inspection!;
  writeFileSync(FX.inspection, JSON.stringify(report));
  writeFileSync(FX.good, goodGlb);
  writeFileSync(FX.secret, goodGlb);
  writeFileSync(
    FX.uri,
    repackGlb(goodGlb, (j) => {
      (j.buffers as Record<string, unknown>[])[0]!.uri = 'https://example.invalid/b.bin';
    }),
  );
  writeFileSync(
    FX.ext,
    repackGlb(goodGlb, (j) => {
      j.extensionsUsed = ['KHR_draco_mesh_compression'];
    }),
  );
}, 60_000);

describe('T3: hostile programs, stopped by the parser (exit 2)', () => {
  const malformed = async (program: string, names?: Record<string, string>) => {
    const r = await executor.evaluate(jobOf(program, {}, names ?? namesOf(program)));
    expect(r).toMatchObject({ ok: false, exit_code: 2, error_code: 'GEOMETRY_FAILED' });
    expect(r.outputs).toEqual({});
  };

  it('refuses 127,000 levels of array nesting without crashing', async () => {
    const deep = '['.repeat(127_000) + ']'.repeat(127_000);
    expect(() => parseProgram(deep)).toThrow(/program: an object/);
    await malformed(deep);
  });

  it('refuses a program one character over 256,000', async () => {
    const p = table();
    const text = JSON.stringify({ ...p, pad: ' '.repeat(256_000) });
    expect(() => parseProgram(text)).toThrow(/too long/);
    await malformed(text);
  });

  it('refuses 1e999, a fraction, -0 sized boxes and a number past 100 m', () => {
    const op = (min: unknown, max: unknown) =>
      JSON.stringify({
        ...table(),
        parts: [{ name: 'p_a', material: 'm1', ops: [{ op: 'box', min, max }] }],
      });
    expect(() => parseProgram(op([0, 0, 0], [1, 1, '1e999']))).toThrow(/integer/);
    expect(() => parseProgram(op([0, 0, 0], [1, 1, 1].join(',') + 'x'))).toThrow();
    // 1e999 as raw JSON text (JSON.parse reads it as Infinity).
    const raw = op([0, 0, 0], [1, 1, 7]).replace('[1,1,7]', '[1,1,1e999]');
    expect(raw).toContain('1e999');
    expect(() => parseProgram(raw)).toThrow(/integer/);
    expect(() => parseProgram(op([0, 0, 0], [1, 1, 0.5]))).toThrow(/integer/);
    expect(() => parseProgram(op([0, 0, -0], [1, 1, 0]))).toThrow(/min must be under max/);
    expect(() => parseProgram(op([0, 0, 0], [1, 1, 100_001]))).toThrow(/integer/);
  });

  it('refuses prototype keys and unknown keys at every level', () => {
    const p = table();
    for (const evil of ['__proto__', 'constructor', 'prototype']) {
      const top = JSON.stringify(p).replace('{"compiler"', `{"${evil}":{"polluted":1},"compiler"`);
      expect(() => parseProgram(top)).toThrow(/keys must be/);
      const inOp = JSON.stringify(p).replace('{"max"', `{"${evil}":1,"max"`);
      expect(() => parseProgram(inOp)).toThrow(/keys must be/);
    }
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('refuses huge counts: 121 parts, 2,001 ops in a part, 20,001 ops, 65 materials', () => {
    const p = table();
    const box = { op: 'box', min: [0, 0, 0], max: [1, 1, 1] };
    const parts121 = Array.from({ length: 121 }, (_, i) => ({
      name: `p_a${i}`,
      material: 'm1',
      ops: [box],
    }));
    expect(() => parseProgram(JSON.stringify({ ...p, parts: parts121 }))).toThrow(/from 1 to 120/);
    const ops2001 = Array.from({ length: 2_001 }, () => box);
    expect(() =>
      parseProgram(
        JSON.stringify({ ...p, parts: [{ name: 'p_a', material: 'm1', ops: ops2001 }] }),
      ),
    ).toThrow(/from 1 to 2000/);
    // 11 parts of 2,000 boxes is 22,000 ops (the text stays under the size cap with short boxes).
    const small = { op: 'box', min: [0, 0, 0], max: [1, 1, 1] };
    const many = Array.from({ length: 11 }, (_, i) => ({
      name: `p_b${i}`,
      material: 'm1',
      ops: Array.from({ length: 2_000 }, () => small),
    }));
    const manyText = JSON.stringify({ ...p, parts: many });
    // The 256,000 character cap is reached long before the 20,000 op cap (an op is 41 or more
    // characters), so the character cap is the parser check that stops it.
    expect(() => parseProgram(manyText)).toThrow(/too long/);
    const mats = Array.from({ length: 65 }, (_, i) => ({ name: `m${i + 1}`, rgb: [1, 1, 1] }));
    expect(() => parseProgram(JSON.stringify({ ...p, materials: mats }))).toThrow(/at most 64/);
  });

  it('refuses 257 cylinder sides and 65 tube points', () => {
    expect(() => parseProgram(cylinders(1, 257))).toThrow(/from 3 to 256/);
    const p = table();
    const path = Array.from({ length: 65 }, (_, i) => [i, 0, 0]);
    expect(() =>
      parseProgram(
        JSON.stringify({
          ...p,
          parts: [{ name: 'p_t', material: 'm1', ops: [{ op: 'tube', path, r: 5, segs: 8 }] }],
        }),
      ),
    ).toThrow(/from 2 to 64 points/);
  });

  it('AHS-P09.4: refuses oversized or malformed profile ops', () => {
    const p = table();
    const prog = (op: unknown) =>
      JSON.stringify({ ...p, parts: [{ name: 'p_t', material: 'm1', ops: [op] }] });
    const square = [
      [0, 0],
      [20, 0],
      [20, 20],
      [0, 20],
    ];
    const ring = (n: number) =>
      Array.from({ length: n }, (_, i) => [
        Math.round(1000 * Math.cos((2 * Math.PI * i) / n)),
        Math.round(1000 * Math.sin((2 * Math.PI * i) / n)),
      ]);
    const line = (n: number) => Array.from({ length: n }, (_, i) => [i * 100, 0, 0]);
    const frames = (n: number) =>
      Array.from({ length: n }, () => ({ u: [0, -1, 0], v: [0, 0, 1] }));
    const sweep = (o: Record<string, unknown> = {}) => ({
      op: 'sweep',
      profile: square,
      path: line(2),
      frames: frames(1),
      ...o,
    });
    const revolve = (o: Record<string, unknown> = {}) => ({
      op: 'revolve',
      min: [0, -40, 0],
      max: [40, 0, 20],
      profile: square,
      segs: 32,
      ...o,
    });
    const loft = (sections: unknown) => ({ op: 'loft', sections });
    const sec = (z: number, pts: unknown = ring(8)) => ({ z, pts });
    expect(() => parseProgram(prog(sweep()))).not.toThrow();
    expect(() => parseProgram(prog(revolve()))).not.toThrow();
    expect(() => parseProgram(prog(loft([sec(0), sec(100)])))).not.toThrow();
    // Caps: 65 path points, 65 profile points, 5 sections, segment counts outside 16, 32, 64.
    expect(() => parseProgram(prog(sweep({ path: line(65), frames: frames(64) })))).toThrow(
      /from 2 to 64 points/,
    );
    expect(() => parseProgram(prog(sweep({ profile: ring(65) })))).toThrow(/from 3 to 64 points/);
    expect(() => parseProgram(prog(loft([0, 1, 2, 3, 4].map((i) => sec(i * 10)))))).toThrow(
      /from 2 to 4 sections/,
    );
    for (const segs of [8, 48, 128, 256])
      expect(() => parseProgram(prog(revolve({ segs })))).toThrow(/segs/);
    // Shapes the runner cannot build exactly.
    expect(() =>
      parseProgram(
        prog(
          sweep({
            path: [
              [0, 0, 0],
              [100, 100, 0],
            ],
          }),
        ),
      ),
    ).toThrow(/legs along x, y or z/);
    expect(() =>
      parseProgram(
        prog(
          sweep({
            path: [
              [0, 0, 0],
              [40, 0, 0],
            ],
          }),
        ),
      ),
    ).toThrow(/twice the profile reach/);
    expect(() => parseProgram(prog(sweep({ frames: [{ u: [1, 0, 0], v: [0, 0, 1] }] })))).toThrow(
      /square to each other/,
    );
    expect(() => parseProgram(prog(sweep({ frames: [{ u: [0, -2, 0], v: [0, 0, 1] }] })))).toThrow(
      /unit vector/,
    );
    expect(() => parseProgram(prog(sweep({ frames: frames(2) })))).toThrow(/one frame per leg/);
    expect(() =>
      parseProgram(
        prog(
          sweep({
            path: [
              [0, 0, 0],
              [100, 0, 0],
              [0, 0, 0],
            ],
            frames: frames(2),
          }),
        ),
      ),
    ).toThrow(/turns back/);
    expect(() =>
      parseProgram(
        prog(
          sweep({
            path: [
              [0, 0, 0],
              [200, 0, 0],
              [200, 100, 0],
              [100, 100, 0],
              [100, -100, 0],
            ],
            frames: [
              { u: [0, -1, 0], v: [0, 0, 1] },
              { u: [1, 0, 0], v: [0, 0, 1] },
              { u: [0, 1, 0], v: [0, 0, 1] },
              { u: [-1, 0, 0], v: [0, 0, 1] },
            ],
          }),
        ),
      ),
    ).toThrow(/runs through another/);
    expect(() => parseProgram(prog(revolve({ max: [41, 0, 20] })))).toThrow(
      /turning of the profile/,
    );
    expect(() =>
      parseProgram(prog(revolve({ profile: square.map(([u, v]) => [u! - 30, v]) }))),
    ).toThrow(/radii of 0 or more/);
    const notch = [
      [0, 0],
      [40, 0],
      [40, 40],
      [20, 10],
      [0, 40],
    ];
    expect(() => parseProgram(prog(loft([sec(0), sec(100, notch)])))).toThrow(/convex/);
    expect(() => parseProgram(prog(loft([sec(100), sec(0)])))).toThrow(/heights must rise/);
    expect(() =>
      parseProgram(
        prog(
          sweep({
            profile: [
              [0, 0],
              [10, 0],
              [20, 0],
            ],
          }),
        ),
      ),
    ).toThrow(/with an area/);
  });

  it('refuses path-like and odd engine names', () => {
    for (const name of [
      '../etc',
      'p_../x',
      'p_/etc/passwd',
      'p_a/b',
      'p_A',
      'p_a\u0000b',
      'p_',
      'p_a_b',
    ]) {
      expect(partIdOf(name)).toBeNull();
    }
    expect(partIdOf('p_a__b')).toBe('a_b');
  });

  it('refuses hostile names.json: a missing part, an extra key, a non-string, a long label', async () => {
    const program = parseProgram(tableText);
    const good = namesOf(tableText);
    expect(() => parseNames('[]', program)).toThrow(/an object/);
    expect(() => parseNames(JSON.stringify({ ...good, __proto__x: 'a' }), program)).toThrow(/keys/);
    expect(() => parseNames(JSON.stringify({ ...good, top: { toString: 'x' } }), program)).toThrow(
      /a name/,
    );
    expect(() => parseNames(JSON.stringify({ ...good, top: 'x'.repeat(121) }), program)).toThrow(
      /a name/,
    );
    await malformed(tableText, { ...good, extra: 'x' });
  });

  it('a seeded mutation fuzz of the goldens only ever throws the parser error', () => {
    // Small linear congruential generator: the same 3,000 mutants on every machine.
    let seed = 0x5eed;
    const rnd = () => (seed = (seed * 1_103_515_245 + 12_345) & 0x7fffffff) / 0x7fffffff;
    const pick = <T>(a: readonly T[]) => a[Math.floor(rnd() * a.length)]!;
    const values: unknown[] = [
      -1,
      0,
      1,
      257,
      2 ** 31,
      -(2 ** 53),
      1.5,
      1e308,
      '',
      '../../etc/passwd',
      'x'.repeat(300),
      null,
      true,
      [],
      {},
      [[[]]],
      { op: 'box' },
      '__proto__',
    ];
    const golden = readdirSync(GOLDEN_DIR)
      .filter((f) => f.endsWith('.solid-ops.json'))
      .map((f) => readFileSync(join(GOLDEN_DIR, f), 'utf8'));
    let accepted = 0;
    let refused = 0;
    for (let n = 0; n < 3_000; n++) {
      const root = JSON.parse(pick(golden)) as unknown;
      // Walk to a random container and replace, delete or add one member.
      let at: unknown = root;
      for (let d = 0; d < 6; d++) {
        const kids = at && typeof at === 'object' ? Object.values(at) : [];
        const objs = kids.filter((k) => k && typeof k === 'object');
        if (!objs.length || rnd() < 0.2) break;
        at = pick(objs);
      }
      const c = at as Record<string, unknown>;
      const keys = Object.keys(c);
      const r = rnd();
      if (r < 0.6 && keys.length) c[pick(keys)] = pick(values);
      else if (r < 0.8 && keys.length) delete c[pick(keys)];
      else c[Array.isArray(c) ? String(keys.length) : 'uri'] = pick(values);
      try {
        parseProgram(JSON.stringify(root));
        accepted++;
      } catch (e) {
        expect((e as Error).constructor.name).toBe('Malformed');
        refused++;
      }
    }
    expect(refused).toBeGreaterThan(2_000);
    expect(accepted + refused).toBe(3_000);
  });
});

describe('T3: engine limits on programs the parser accepts', () => {
  it('builds 196 cylinders at the maximum 256 sides (199,920 faces), watertight', async () => {
    const job = jobOf(cylinders(196));
    const r = await executor.evaluate(job);
    expectLayer2(r, job);
    expect(r.inspection!.parts[0]!.faces).toBe(199_920);
  });

  it('face cap: refuses 200 cylinders (204,000 faces) with exit 3', async () => {
    const r = await executor.evaluate(jobOf(cylinders(200)));
    expect(r).toMatchObject({ ok: false, exit_code: 3, error_code: 'LIMIT_EXCEEDED' });
  });

  it('AHS-P09.4: the heaviest profile spec the compiler accepts is stopped or stays in its limits', async () => {
    // Bead 12 along a 64-point stair, copied 64 times by an array: 4,032 mitred legs, the most
    // the spec caps allow in one part. It must never run past the job's own limits.
    const path: [number, number, number][] = [[0, 0, 0]];
    for (let i = 0; i < 63; i++) {
      const [x, y] = path.at(-1)!;
      path.push(i % 2 === 0 ? [x + 25, y, 0] : [x, y + 25, 0]);
    }
    const { spec } = buildPartSpec('shelf_unit', {});
    const part = {
      ...spec.parts[0]!,
      id: 'coil',
      parent: null,
      frame: { at: [0, 0, 0] as [number, number, number], rot_z_deg: 0 as const },
      ops: [
        { op: 'sweep' as const, profile_id: 'bead_12' as const, path },
        { op: 'array' as const, n: 64, step: [0, 0, 13] as [number, number, number] },
      ],
    };
    const heavy = { ...spec, parts: [part], envelope: [800, 787, 831] as [number, number, number] };
    const c = compilePart({ kind: 'spec', spec: heavy }, 'manifold');
    expect(c.job, JSON.stringify(c.findings)).not.toBeNull();
    const r = await executor.evaluate(c.job!);
    const why = `${r.error_code} exit=${r.exit_code} ${r.error_message} ${r.metrics.wall_ms} ms`;
    if (r.ok) {
      expect(r.inspection!.parts[0]!.faces, why).toBeLessThanOrEqual(
        c.job!.limits.max_faces_per_part,
      );
    } else {
      expect(['TIMED_OUT', 'LIMIT_EXCEEDED'], why).toContain(r.error_code);
      expect(r.outputs, why).toEqual({});
    }
    expect(r.metrics.wall_ms, why).toBeLessThan(c.job!.limits.wall_ms + 1_000);
    // eslint-disable-next-line no-console -- the measured value is recorded from the CI log
    console.info(`AHS-P09.4 heaviest profile spec: ${why}`);
  }, 30_000);

  it('wall clock: the heaviest accepted program is stopped and its group killed', async () => {
    const text = heaviestTubes();
    expect(() => parseProgram(text)).not.toThrow();
    const r = await executor.evaluate(jobOf(text, { wall_ms: 3_000 }));
    const why = `${r.error_code} exit=${r.exit_code} ${r.error_message}`;
    expect(r.ok, why).toBe(false);
    expect(r.outputs, why).toEqual({});
    // The wall clock on every machine. On Linux the 256 MB data rlimit stops it first (CI: at
    // about 1 s): the engine's memory grow is refused and the child exits 3, a limit.
    expect(linux ? ['TIMED_OUT', 'LIMIT_EXCEEDED'] : ['TIMED_OUT'], why).toContain(r.error_code);
    expect(r.metrics.wall_ms).toBeLessThan(3_000 + 1_000);
  }, 30_000);
});

describe('T4: path-like strings in every string field of a spec (spec rules, compiler)', () => {
  const tricks = [
    '../../../etc/passwd',
    '/etc/passwd',
    '..\\..\\windows\\system32',
    'file:///etc/passwd',
    'https://example.invalid/x',
    'a\u0000b',
    '$(touch pwned)',
    '%2e%2e%2f',
  ];
  const base = buildPartSpec('table', {
    overall_width: 1200,
    overall_depth: 600,
    table_height: 750,
  }).spec;

  /** Every string leaf of the spec, as a path. */
  function stringPaths(v: unknown, path: (string | number)[] = []): (string | number)[][] {
    if (typeof v === 'string') return [path];
    if (Array.isArray(v)) return v.flatMap((x, i) => stringPaths(x, [...path, i]));
    if (v && typeof v === 'object')
      return Object.entries(v).flatMap(([k, x]) => stringPaths(x, [...path, k]));
    return [];
  }
  function setAt(o: unknown, path: (string | number)[], value: string): unknown {
    const copy = structuredClone(o) as Record<string | number, unknown>;
    let at = copy;
    for (const k of path.slice(0, -1)) at = at[k] as Record<string | number, unknown>;
    at[path.at(-1)!] = value;
    return copy;
  }

  it('each is refused by the spec rules or never reaches the program text', () => {
    const paths = stringPaths(base);
    expect(paths.length).toBeGreaterThan(5);
    const stoppedBy: Record<string, number> = { 'spec rules': 0, compiler: 0, 'data only': 0 };
    for (const p of paths)
      for (const t of tricks) {
        const parsed = PartSpec.safeParse(setAt(base, p, t));
        if (!parsed.success) {
          stoppedBy['spec rules']!++;
          continue;
        }
        const c = compilePart({ kind: 'spec', spec: parsed.data }, 'manifold', {
          limits: DEFAULT_EXECUTOR_LIMITS,
        });
        if (!c.job) {
          stoppedBy.compiler!++;
          continue;
        }
        // Accepted: the trick may only be a label (data in the GLB), never in the program.
        expect(c.job.program).not.toContain(t.slice(0, 6));
        expect(() => parseProgram(c.job!.program)).not.toThrow();
        stoppedBy['data only']!++;
      }
    expect(stoppedBy['spec rules']).toBeGreaterThan(0);
  });

  it('a label full of path tricks is only data: fixed output names, nothing outside the job dir', async () => {
    const before = readdirSync(outside).sort();
    const names = namesOf(tableText);
    const label = '../../../../tmp/pwned /etc/passwd file:///x $(touch pwned)';
    for (const k of Object.keys(names)) names[k] = label;
    const job = jobOf(tableText, {}, names);
    const r = await executor.evaluate(job);
    expectLayer2(r, job);
    expect(readdirSync(outside).sort()).toEqual(before);
    expect(existsSync(join(tmpdir(), 'pwned'))).toBe(false);
  });

  it('payload schema: no program, spec, file or image field and no path in an id', () => {
    const ok = {
      geometry_job_id: '00000000-0000-4000-8000-000000000001',
      run_id: null,
      plan_id: '00000000-0000-4000-8000-000000000002',
      plan_version: 1,
      object_id: 'table_1',
      spec_hash: 'a'.repeat(64),
      outputs: ['glb', 'inspection'],
      limits: DEFAULT_EXECUTOR_LIMITS,
    };
    expect(GeomEvalData.safeParse(ok).success).toBe(true);
    for (const extra of ['program', 'spec', 'file_id', 'image', 'image_url', 'path', 'photo'])
      expect(GeomEvalData.safeParse({ ...ok, [extra]: 'x' }).success).toBe(false);
    for (const object_id of ['../x', 'a/b', '..', 'A', 'x'.repeat(41)])
      expect(GeomEvalData.safeParse({ ...ok, object_id }).success).toBe(false);
    for (const spec_hash of ['../'.repeat(21) + 'a', 'A'.repeat(64), 'a'.repeat(63)])
      expect(GeomEvalData.safeParse({ ...ok, spec_hash }).success).toBe(false);
    for (const limits of [
      { ...DEFAULT_EXECUTOR_LIMITS, wall_ms: 30_001 },
      { ...DEFAULT_EXECUTOR_LIMITS, cpu_s: 31 },
      { ...DEFAULT_EXECUTOR_LIMITS, mem_mb: 1_025 },
      { ...DEFAULT_EXECUTOR_LIMITS, file_mb: 65 },
      { ...DEFAULT_EXECUTOR_LIMITS, max_faces_per_part: 200_001 },
      { ...DEFAULT_EXECUTOR_LIMITS, nofile: 4096 },
    ])
      expect(GeomEvalData.safeParse({ ...ok, limits }).success).toBe(false);
  });

  it('storage keys: one fixed shape; a dot segment stays a literal S3 key segment', () => {
    expect(geomStorageKey('manifold', 'manifold-3d@4.0.0', 'a'.repeat(64), 'model.glb')).toBe(
      `geom/manifold/manifold-3d@4.0.0/${'a'.repeat(64)}/model.glb`,
    );
    expect(geomKeySegment('../../x')).toBe('..-..-x');
    expect(geomKeySegment('a/b\\c d')).toBe('a-b-c-d');
    // Only `..` itself survives; executor versions are code constants and the store is S3, where
    // a key is never resolved as a path (recorded in the AHS-P10.4 report).
    expect(geomKeySegment('..')).toBe('..');
  });
});

describe('T1 and T4: the child cannot reach files, processes or code (permission model)', () => {
  it('cannot read or write outside its job dir, a sibling dir with a longer name, or via ..', async () => {
    const secret = join(outside, 'secret.txt');
    writeFileSync(secret, 'worker secret');
    const r = await probe(`
      import fs from 'node:fs';
      const dir = process.cwd();
      const sib = dir + 'X';
      const out = [];
      const t = (n, f) => { try { f(); out.push(n + ':ok'); } catch (e) { out.push(n + ':' + (e.code || e.name)); } };
      t('read-outside', () => fs.readFileSync(${JSON.stringify(secret)}));
      t('read-passwd', () => fs.readFileSync('/etc/passwd'));
      t('read-dotdot', () => fs.readFileSync(dir + '/../' + ${JSON.stringify(secret.split('/').slice(-2).join('/'))}));
      t('read-sibling', () => fs.readdirSync(sib));
      t('write-sibling', () => fs.writeFileSync(sib + '/x', 'x'));
      t('write-tmp', () => fs.writeFileSync('/tmp/geom-abuse-pwned', 'x'));
      t('symlink', () => fs.symlinkSync(${JSON.stringify(secret)}, dir + '/model.glb'));
      t('hardlink', () => fs.linkSync(${JSON.stringify(secret)}, dir + '/model.glb'));
      t('rename-out', () => fs.renameSync(dir + '/probe.mjs', ${JSON.stringify(join(outside, 'moved'))}));
      t('proc-environ', () => fs.readFileSync('/proc/self/environ'));
      t('binding', () => process.binding('fs'));
      console.log(out.join(' '));`);
    expect(r.stdout.trim().split(' ')).toEqual([
      'read-outside:ERR_ACCESS_DENIED',
      'read-passwd:ERR_ACCESS_DENIED',
      'read-dotdot:ERR_ACCESS_DENIED',
      'read-sibling:ERR_ACCESS_DENIED',
      'write-sibling:ERR_ACCESS_DENIED',
      'write-tmp:ERR_ACCESS_DENIED',
      'symlink:ERR_ACCESS_DENIED',
      'hardlink:ERR_ACCESS_DENIED',
      'rename-out:ERR_ACCESS_DENIED',
      'proc-environ:ERR_ACCESS_DENIED',
      'binding:ERR_ACCESS_DENIED',
    ]);
    expect(existsSync('/tmp/geom-abuse-pwned')).toBe(false);
    expect(existsSync(join(outside, 'moved'))).toBe(false);
  });

  it('cannot start a worker thread, WASI, a child process, an addon, or code from a string', async () => {
    const r = await probe(`
      const out = [];
      const t = async (n, f) => { try { await f(); out.push(n + ':ok'); } catch (e) { out.push(n + ':' + (e.code || e.name)); } };
      await t('worker', async () => new (await import('node:worker_threads')).Worker('1', { eval: true }));
      await t('wasi', async () => new (await import('node:wasi')).WASI({ version: 'preview1' }));
      await t('spawn', async () => (await import('node:child_process')).spawnSync('/bin/sh', ['-c', 'true']));
      await t('addon', async () => process.dlopen({ exports: {} }, '/usr/lib/libc.so'));
      await t('eval', () => eval('1'));
      await t('function', () => new Function('return 1')());
      console.log(out.join(' '));`);
    expect(r.stdout.trim().split(' ')).toEqual([
      'worker:ERR_ACCESS_DENIED',
      'wasi:ERR_ACCESS_DENIED',
      'spawn:ERR_ACCESS_DENIED',
      expect.stringMatching(/^addon:(ERR_DLOPEN_DISABLED|ERR_ACCESS_DENIED)$/),
      'eval:EvalError',
      'function:EvalError',
    ]);
  });

  it('starts with an empty environment: no worker variable reaches it', async () => {
    process.env.TATVA_ABUSE_PROBE = 'secret-looking';
    try {
      const r = await probe(`console.log(JSON.stringify(Object.keys(process.env)))`);
      const keys = (JSON.parse(r.stdout) as string[]).filter(
        (k) => k !== '__CF_USER_TEXT_ENCODING',
      );
      expect(keys).toEqual([]);
    } finally {
      delete process.env.TATVA_ABUSE_PROBE;
    }
  });

  it('T5: building every golden touches no network API (the runner imports none)', async () => {
    // Node 22's permission model does not block sockets (measured: a probe's connect is
    // attempted), so the control is the runner itself. A preload records any network call.
    const goldens = readdirSync(GOLDEN_DIR).filter((f) => f.endsWith('.solid-ops.json'));
    for (const g of goldens) {
      const program = readFileSync(join(GOLDEN_DIR, g), 'utf8').trim();
      const dir = realpathSync(mkdtempSync(join(tmpdir(), 'geom-probe-')));
      probeDirs.push(dir);
      writeFileSync(join(dir, 'program.json'), program);
      writeFileSync(join(dir, 'names.json'), JSON.stringify(namesOf(program)));
      writeFileSync(
        join(dir, 'spy.mjs'),
        `import net from 'node:net'; import dns from 'node:dns'; import dgram from 'node:dgram';
         const hit = (what) => { process.stderr.write('NETWORK ' + what + '\\n'); };
         const wrap = (o, k, what) => { const f = o[k]; o[k] = function (...a) { hit(what); return f.apply(this, a); }; };
         wrap(net.Socket.prototype, 'connect', 'net.connect');
         wrap(dns, 'lookup', 'dns.lookup');
         wrap(dgram, 'createSocket', 'dgram');
         const f = globalThis.fetch; globalThis.fetch = (...a) => { hit('fetch'); return f(...a); };
         globalThis.WebSocket = class { constructor() { hit('WebSocket'); } };`,
      );
      const argv = childArgv(dir, { limits: DEFAULT_EXECUTOR_LIMITS });
      const file = argv.findIndex((a) => !a.startsWith('--'));
      argv.splice(file, 0, `--import=${join(dir, 'spy.mjs')}`);
      const r = await runSandboxed({
        bin: node,
        argv,
        cwd: dir,
        limits: { ...DEFAULT_EXECUTOR_LIMITS, wall_ms: 15_000 },
      });
      expect(r.exit_code, `${g}: ${r.stderr}`).toBe(0);
      expect(r.stderr).not.toContain('NETWORK');
      expect(existsSync(join(dir, 'model.glb'))).toBe(true);
    }
  }, 60_000);
});

describe('T1: a compromised engine, played by a hostile stand-in for the child', () => {
  it('output reader: refuses a model.glb that is a symbolic link to a worker file', async () => {
    const ex = hostile(
      `/bin/ln -s ${FX.secret} model.glb\n/bin/cp ${FX.inspection} inspection.json`,
    );
    const r = await ex.evaluate(jobOf(tableText));
    expect(r).toMatchObject({ ok: false, exit_code: 0, error_code: 'GEOMETRY_FAILED' });
    expect(r.error_message).toBe('an output is missing');
    expect(r.outputs).toEqual({});
    // The link went with the job dir; its target did not.
    expect(existsSync(FX.secret)).toBe(true);
  });

  it('output reader: refuses an inspection.json that is a symbolic link', async () => {
    const ex = hostile(`/bin/cp ${FX.good} model.glb\n/bin/ln -s ${FX.inspection} inspection.json`);
    const r = await ex.evaluate(jobOf(tableText));
    expect(r.error_message).toBe('an output is missing');
    expect(existsSync(FX.inspection)).toBe(true);
  });

  it('output reader: refuses a model.glb that is a hard link to a file outside', async () => {
    const ex = hostile(`/bin/ln ${FX.secret} model.glb\n/bin/cp ${FX.inspection} inspection.json`);
    const r = await ex.evaluate(jobOf(tableText));
    expect(r.error_message).toBe('an output is missing');
    expect(readFileSync(FX.secret).byteLength).toBe(goodGlb.byteLength);
  });

  it('output reader refuses links directly, and reads a plain file', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'geom-probe-')));
    probeDirs.push(dir);
    writeFileSync(join(dir, 'plain'), 'abc');
    expect(await readCapped(join(dir, 'plain'), 3)).toEqual(Buffer.from('abc'));
    expect(await readCapped(join(dir, 'plain'), 2)).toBe('too_big');
    expect(await readCapped(join(dir, 'none'), 2)).toBe('missing');
  });

  it('glb guard: refuses a GLB whose buffer points at an external URI', async () => {
    const ex = hostile(`/bin/cp ${FX.uri} model.glb\n/bin/cp ${FX.inspection} inspection.json`);
    const r = await ex.evaluate(jobOf(tableText));
    // The executor only reads it; the guard is the layer that refuses it before storage.
    expect(r.ok).toBe(true);
    expect(() => checkGlb(r.outputs.glb!)).toThrow(GlbRefused);
    expect(() => checkGlb(r.outputs.glb!)).toThrow(/uri/);
  });

  it('glb guard: refuses a GLB that uses an extension outside the allow-list', async () => {
    const ex = hostile(`/bin/cp ${FX.ext} model.glb\n/bin/cp ${FX.inspection} inspection.json`);
    const r = await ex.evaluate(jobOf(tableText));
    expect(r.ok).toBe(true);
    expect(() => checkGlb(r.outputs.glb!)).toThrow(/extension/);
  });

  it('output over the size cap: rlimit on Linux, the output reader elsewhere', async () => {
    const ex = hostile(
      `/bin/cp ${FX.inspection} inspection.json\nexec /bin/dd if=/dev/zero of=model.glb bs=1048576 count=2 2>/dev/null`,
    );
    const r = await ex.evaluate(jobOf(tableText, { file_mb: 1 }));
    expect(r).toMatchObject({ ok: false, error_code: 'LIMIT_EXCEEDED' });
    if (linux)
      expect(r.exit_code).toBeNull(); // SIGXFSZ
    else expect(r.error_message).toBe('an output is over its size cap');
  });

  it('process group: a background process left by the child is killed when it exits', async () => {
    const pidFile = join(outside, 'sleep.pid');
    const ex = hostile(`/bin/sleep 60 </dev/null >/dev/null 2>&1 &\necho $! > ${pidFile}\nexit 0`);
    const r = await ex.evaluate(jobOf(tableText));
    expect(r.error_code).toBe('GEOMETRY_FAILED');
    const pid = Number(readFileSync(pidFile, 'utf8').trim());
    expect(pid).toBeGreaterThan(0);
    await new Promise((ok) => setTimeout(ok, 200));
    const left = alive(pid);
    if (left) process.kill(pid, 'SIGKILL');
    expect(left).toBe(false);
  });

  it('wall clock: a stopped (SIGSTOP) child is killed, within 1 s of the deadline', async () => {
    const ex = hostile(`kill -STOP $$`);
    const wall = 300;
    const r = await ex.evaluate(jobOf(tableText, { wall_ms: wall }));
    expect(r.error_code).toBe('TIMED_OUT');
    // Kill latency: deadline to the process gone (prompt section 20: at most 1 s on CI).
    const latency = r.metrics.wall_ms - wall;
    // eslint-disable-next-line no-console -- the measured value is recorded from the CI log
    console.info(`AHS-P10.4 kill latency after the wall clock: ${latency.toFixed(1)} ms`);
    expect(latency).toBeLessThan(1_000);
  });

  it('a non-zero exit or a crash is never read as success', async () => {
    for (const [body, code] of [
      [
        `/bin/cp ${FX.good} model.glb\n/bin/cp ${FX.inspection} inspection.json\nexit 1`,
        'GEOMETRY_FAILED',
      ],
      [
        `/bin/cp ${FX.good} model.glb\n/bin/cp ${FX.inspection} inspection.json\nkill -SEGV $$`,
        'GEOMETRY_FAILED',
      ],
      [`/bin/cp ${FX.good} model.glb\nexit 0`, 'GEOMETRY_FAILED'],
      [`/bin/cp ${FX.good} model.glb\necho '{"parts":"x"}' > inspection.json`, 'GEOMETRY_FAILED'],
    ] as const) {
      const r = await hostile(body).evaluate(jobOf(tableText));
      expect(r.ok).toBe(false);
      expect(r.error_code).toBe(code);
    }
  });
});

describe('T7 and Sculta: the binaries that must not be reachable', () => {
  it('refuses the sculta-cli executor (D-AHS-11), and no Sculta server is installed', () => {
    expect(() => createWorkerExecutors('production').get('sculta-cli')).toThrow();
    expect(() => createWorkerExecutors('test').get('sculta-cli')).toThrow();
    // The fake executor is test and local only.
    expect(() => createWorkerExecutors('production').get('fake')).toThrow();
    const bins = join(__dirname, '../../node_modules/.bin');
    const installed = existsSync(bins) ? readdirSync(bins) : [];
    expect(installed.filter((b) => /sculta/i.test(b))).toEqual([]);
  });
});

describe('T8: queue flooding (payload side; the database half is in test/geom-eval.test.ts)', () => {
  it('every request for one artefact maps to one queue job id', () => {
    const ids = new Set(Array.from({ length: 1_000 }, () => geomEvalJobId('f'.repeat(64))));
    expect(ids.size).toBe(1);
    expect(geomEvalJobId('e'.repeat(64))).not.toBe(geomEvalJobId('f'.repeat(64)));
  });
});

describe.runIf(process.platform === 'linux')('Linux: the rlimits are never skipped', () => {
  it('has prlimit (else the executor refuses to run)', () => {
    expect(prlimitBin()).not.toBeNull();
  });
});

describe.runIf(linux)('rlimits on abuse cases (Linux, prlimit)', () => {
  it('rlimit: a WebAssembly memory bomb is refused under the data limit', async () => {
    const r = await probe(
      `const m = new WebAssembly.Memory({ initial: 1, maximum: 65536 });
       try { m.grow(8192); console.log('grown', m.buffer.byteLength); } catch (e) { console.log('refused', e.name); }`,
      { mem_mb: 256 },
    );
    expect(r.rlimits).toBe(true);
    expect(r.stdout).not.toContain('grown');
  });

  it('rlimit: a CPU burn with a long wall clock stops at the CPU limit', async () => {
    const t0 = performance.now();
    const r = await probe('for (;;) {}', { cpu_s: 1, wall_ms: 20_000 });
    expect(r.killed).toBeNull();
    expect(['SIGXCPU', 'SIGKILL']).toContain(r.signal);
    expect(performance.now() - t0).toBeLessThan(10_000);
  });

  it('rlimit then wall clock: the real runner under 32 MB never succeeds and is killed in time', async () => {
    // Measured on CI ubuntu: under a 32 MB data limit the child neither crashes nor burns CPU
    // (the 5 s CPU limit never fired); it stalls until the wall clock kills its group. So the
    // stopping layer is the wall clock, here the production 2 s one (DEFAULT_EXECUTOR_LIMITS).
    const wall = DEFAULT_EXECUTOR_LIMITS.wall_ms;
    const r = await executor.evaluate(jobOf(tableText, { mem_mb: 32, wall_ms: wall }));
    const why = `${r.error_code} exit=${r.exit_code} ${r.error_message}`;
    expect(r.ok, why).toBe(false);
    expect(r.outputs, why).toEqual({});
    expect(['TIMED_OUT', 'LIMIT_EXCEEDED'], why).toContain(r.error_code);
    if (r.error_code === 'TIMED_OUT') expect(r.metrics.wall_ms).toBeLessThan(wall + 1_000);
  });

  it('rlimit: a hostile child cannot open more than 64 files', async () => {
    const r = await probe(
      `import fs from 'node:fs'; let n = 0;
       try { for (let i = 0; i < 200; i++) { fs.openSync(process.cwd() + '/f' + i, 'w'); n++; } } catch (e) { console.log(e.code); }
       console.log(n);`,
    );
    const [code, n] = r.stdout.trim().split('\n');
    expect(code).toBe('EMFILE');
    expect(Number(n)).toBeLessThan(64);
  });
});
