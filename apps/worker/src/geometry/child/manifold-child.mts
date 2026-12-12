/**
 * AHS-P02.4: the geometry child process. It runs one `tatva-solid-ops@1` program (the AHS-P02.3
 * compiler's output) with Manifold (WebAssembly, D-AHS-02 and D-AHS-09) and writes its outputs at
 * fixed names in its working directory, which the parent made for this one job:
 *
 *   in:  program.json (the program text), names.json (part id to readable name)
 *   out: model.glb, inspection.json; one metrics line on stdout
 *
 * The parent starts it through `sandbox.ts`: no shell, an empty environment, fixed argv, the Node
 * permission model (read only this file and the manifold-3d package, write only the job
 * directory, no child processes, no addons, no code from strings), a wall clock that kills the
 * process group and, on Linux, `prlimit` limits. This file imports only `node:fs`, `node:path`
 * and `manifold-3d` on purpose: nothing here can open a network connection, and `sandbox.test.ts`
 * checks the import list.
 *
 * Exit codes: 0 done, 2 the program or the names are malformed, 3 a limit was passed (faces, or
 * the engine ran out of memory, including a refused WebAssembly memory grow), 4 the engine refused or produced an empty part, 5 internal.
 *
 * Frames: the program is in frame S (doc 19 section 4: x, -y of frame L, z, millimetres). The
 * inspection report is in frame L, as the `InspectionReport` contract says. The GLB uses Tatva's
 * glTF convention from frame L, `(x, z, y) / 1000`, which from frame S is `(x, z, -y) / 1000`: a
 * proper rotation, so triangles keep Manifold's outward winding.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import Module from 'manifold-3d';
import type { Manifold as ManifoldT } from 'manifold-3d';

const EXIT_MALFORMED = 2;
const EXIT_LIMIT = 3;
const EXIT_GEOMETRY = 4;
const EXIT_INTERNAL = 5;

const MAX_PROGRAM_CHARS = 256_000;
const MAX_PARTS = 120;
const MAX_OPS_PER_PART = 2_000;
const MAX_OPS = 20_000;
const MAX_MATERIALS = 64;
const MAX_COORD_MM = 100_000;
const MAX_CONTACTS = 2_000;
/** AHS-P09.4 caps on the profile ops (the compiler's own caps are the same or lower). */
const MAX_PROFILE_POINTS = 64;
const MAX_SWEEP_POINTS = 64;
const MAX_LOFT_SECTIONS = 4;
const REVOLVE_SEGS = [16, 32, 64] as const;

type V3 = [number, number, number];
type V2 = [number, number];
type Op =
  | { op: 'box' | 'cut_box'; min: V3; max: V3 }
  | { op: 'rounded_box'; min: V3; max: V3; r: number; arc_segs: number }
  | { op: 'cylinder' | 'cut_cylinder'; axis: 'x' | 'y' | 'z'; min: V3; max: V3; segs: number }
  | { op: 'tube'; path: V3[]; r: number; segs: number }
  | { op: 'bevel_visual'; edges: 'top_rim' | 'vertical' | 'all'; r: number }
  | { op: 'revolve'; min: V3; max: V3; profile: V2[]; segs: number }
  | { op: 'loft'; sections: { z: number; pts: V2[] }[] }
  | { op: 'sweep'; profile: V2[]; path: V3[]; frames: { u: V3; v: V3 }[] };
interface Part {
  name: string;
  id: string;
  material: string;
  ops: Op[];
}
interface Program {
  materials: Map<string, V3>;
  parts: Part[];
}

class Malformed extends Error {}
class LimitPassed extends Error {}
class GeometryRefused extends Error {}

function fail(path: string, what: string): never {
  throw new Malformed(`${path}: ${what}`);
}
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function keysExactly(v: Record<string, unknown>, keys: readonly string[], path: string) {
  const got = Object.keys(v).sort();
  const want = [...keys].sort();
  if (got.length !== want.length || got.some((k, i) => k !== want[i]))
    fail(path, `keys must be ${want.join(',')}`);
}
function int(v: unknown, path: string, lo: number, hi: number): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < lo || v > hi)
    fail(path, `an integer from ${lo} to ${hi}`);
  return v;
}
function v3(v: unknown, path: string): V3 {
  if (!Array.isArray(v) || v.length !== 3) fail(path, 'three integers');
  return [0, 1, 2].map((i) => int(v[i], `${path}[${i}]`, -MAX_COORD_MM, MAX_COORD_MM)) as V3;
}
function box(o: Record<string, unknown>, path: string): { min: V3; max: V3 } {
  const min = v3(o.min, `${path}.min`);
  const max = v3(o.max, `${path}.max`);
  for (let a = 0; a < 3; a++) if (min[a]! >= max[a]!) fail(path, 'min must be under max');
  return { min, max };
}
function v2(v: unknown, path: string): V2 {
  if (!Array.isArray(v) || v.length !== 2) fail(path, 'two integers');
  return [
    int(v[0], `${path}[0]`, -MAX_COORD_MM, MAX_COORD_MM),
    int(v[1], `${path}[1]`, -MAX_COORD_MM, MAX_COORD_MM),
  ];
}
/** Twice the signed area of a closed polygon. */
function area2(pts: readonly V2[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const q = pts[(i + 1) % pts.length]!;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a;
}
/** A closed polygon of 3 to `MAX_PROFILE_POINTS` points with a non-zero area. */
function polygon(v: unknown, path: string): V2[] {
  if (!Array.isArray(v) || v.length < 3 || v.length > MAX_PROFILE_POINTS)
    fail(path, `from 3 to ${MAX_PROFILE_POINTS} points`);
  const pts = v.map((p, i) => v2(p, `${path}[${i}]`));
  if (area2(pts) === 0) fail(path, 'a polygon with an area');
  return pts;
}
/** A unit vector along x, y or z (whole numbers). */
function axisVec(v: unknown, path: string): V3 {
  const a = v3(v, path);
  if (a.filter((x) => x !== 0).length !== 1 || a.some((x) => Math.abs(x) > 1))
    fail(path, 'a unit vector along x, y or z');
  return a;
}
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function convex(pts: readonly V2[]): boolean {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    const c = pts[(i + 2) % pts.length]!;
    const x = Math.sign((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]));
    if (x === 0) continue;
    if (s === 0) s = x;
    else if (x !== s) return false;
  }
  return true;
}
function oneOf<T extends string>(v: unknown, set: readonly T[], path: string): T {
  if (typeof v !== 'string' || !set.includes(v as T)) fail(path, `one of ${set.join(',')}`);
  return v as T;
}

/** The engine name rule of `name-map.ts` (`p_` + the part id with `_` doubled), decoded. */
export function partIdOf(name: unknown): string | null {
  if (typeof name !== 'string' || !/^p_(?:[a-z0-9]|__){1,128}$/.test(name)) return null;
  const id = name.slice(2).replace(/__/g, '_');
  return /^[a-z][a-z0-9_]{0,63}$/.test(id) && `p_${id.replace(/_/g, '__')}` === name ? id : null;
}

function parseOp(raw: unknown, path: string): Op {
  if (!isObj(raw)) fail(path, 'an object');
  const kind = oneOf(
    raw.op,
    [
      'box',
      'cut_box',
      'rounded_box',
      'cylinder',
      'cut_cylinder',
      'tube',
      'bevel_visual',
      'revolve',
      'loft',
      'sweep',
    ] as const,
    `${path}.op`,
  );
  switch (kind) {
    case 'box':
    case 'cut_box':
      keysExactly(raw, ['op', 'min', 'max'], path);
      return { op: kind, ...box(raw, path) };
    case 'rounded_box': {
      keysExactly(raw, ['op', 'min', 'max', 'r', 'arc_segs'], path);
      const b = box(raw, path);
      const r = int(raw.r, `${path}.r`, 1, MAX_COORD_MM);
      if (2 * r >= Math.min(b.max[0] - b.min[0], b.max[1] - b.min[1]))
        fail(`${path}.r`, 'twice the radius must be under the width and the depth');
      return { op: kind, ...b, r, arc_segs: int(raw.arc_segs, `${path}.arc_segs`, 1, 64) };
    }
    case 'cylinder':
    case 'cut_cylinder': {
      keysExactly(raw, ['op', 'axis', 'min', 'max', 'segs'], path);
      const axis = oneOf(raw.axis, ['x', 'y', 'z'] as const, `${path}.axis`);
      const b = box(raw, path);
      const a = { x: 0, y: 1, z: 2 }[axis];
      const radial = [0, 1, 2].filter((i) => i !== a).map((i) => b.max[i]! - b.min[i]!);
      if (radial[0] !== radial[1] || radial[0]! % 2 !== 0)
        fail(path, 'the two radial sides must be equal and even');
      return { op: kind, axis, ...b, segs: int(raw.segs, `${path}.segs`, 3, 256) };
    }
    case 'tube': {
      keysExactly(raw, ['op', 'path', 'r', 'segs'], path);
      if (!Array.isArray(raw.path) || raw.path.length < 2 || raw.path.length > 64)
        fail(`${path}.path`, 'from 2 to 64 points');
      return {
        op: kind,
        path: raw.path.map((p, i) => v3(p, `${path}.path[${i}]`)),
        r: int(raw.r, `${path}.r`, 1, MAX_COORD_MM),
        segs: int(raw.segs, `${path}.segs`, 3, 256),
      };
    }
    case 'revolve': {
      keysExactly(raw, ['op', 'min', 'max', 'profile', 'segs'], path);
      const b = box(raw, path);
      const profile = polygon(raw.profile, `${path}.profile`);
      if (profile.some((p) => p[0] < 0)) fail(`${path}.profile`, 'radii of 0 or more');
      const r = Math.max(...profile.map((p) => p[0]));
      const zs = profile.map((p) => p[1]);
      if (
        b.max[0] - b.min[0] !== 2 * r ||
        b.max[1] - b.min[1] !== 2 * r ||
        Math.min(...zs) !== 0 ||
        b.max[2] - b.min[2] !== Math.max(...zs)
      )
        fail(path, 'the box must be the turning of the profile');
      const segs = int(raw.segs, `${path}.segs`, 16, 64);
      if (!REVOLVE_SEGS.includes(segs as 16)) fail(`${path}.segs`, 'one of 16, 32, 64');
      return { op: kind, ...b, profile, segs };
    }
    case 'loft': {
      keysExactly(raw, ['op', 'sections'], path);
      const list = raw.sections;
      if (!Array.isArray(list) || list.length < 2 || list.length > MAX_LOFT_SECTIONS)
        fail(`${path}.sections`, `from 2 to ${MAX_LOFT_SECTIONS} sections`);
      const sections = list.map((sec, i) => {
        const sp = `${path}.sections[${i}]`;
        if (!isObj(sec)) fail(sp, 'an object');
        keysExactly(sec, ['z', 'pts'], sp);
        const pts = polygon(sec.pts, `${sp}.pts`);
        if (!convex(pts)) fail(`${sp}.pts`, 'a convex section');
        return { z: int(sec.z, `${sp}.z`, -MAX_COORD_MM, MAX_COORD_MM), pts };
      });
      if (sections.some((sec, i) => i > 0 && sec.z <= sections[i - 1]!.z))
        fail(`${path}.sections`, 'heights must rise');
      return { op: kind, sections };
    }
    case 'sweep': {
      keysExactly(raw, ['op', 'profile', 'path', 'frames'], path);
      const profile = polygon(raw.profile, `${path}.profile`);
      if (!Array.isArray(raw.path) || raw.path.length < 2 || raw.path.length > MAX_SWEEP_POINTS)
        fail(`${path}.path`, `from 2 to ${MAX_SWEEP_POINTS} points`);
      const pts = raw.path.map((p, i) => v3(p, `${path}.path[${i}]`));
      if (!Array.isArray(raw.frames) || raw.frames.length !== pts.length - 1)
        fail(`${path}.frames`, 'one frame per leg');
      const reach = Math.max(...profile.flatMap((p) => [Math.abs(p[0]), Math.abs(p[1])]));
      const frames = raw.frames.map((f, i) => {
        const fp = `${path}.frames[${i}]`;
        if (!isObj(f)) fail(fp, 'an object');
        keysExactly(f, ['u', 'v'], fp);
        const u = axisVec(f.u, `${fp}.u`);
        const v = axisVec(f.v, `${fp}.v`);
        const d = [0, 1, 2].map((k) => Math.sign(pts[i + 1]![k]! - pts[i]![k]!)) as V3;
        const len = [0, 1, 2].reduce((t, k) => t + Math.abs(pts[i + 1]![k]! - pts[i]![k]!), 0);
        if (d.filter((x) => x !== 0).length !== 1) fail(`${path}.path`, 'legs along x, y or z');
        if (len <= 2 * reach) fail(`${path}.path`, 'legs longer than twice the profile reach');
        if (dot(u, v) !== 0 || dot(u, d) !== 0 || dot(v, d) !== 0)
          fail(fp, 'u, v and the leg must be square to each other');
        if (i > 0) {
          const prev = [0, 1, 2].map((k) => Math.sign(pts[i]![k]! - pts[i - 1]![k]!)) as V3;
          if (dot(prev, d) === -1) fail(`${path}.path`, 'a leg turns back');
        }
        return { u, v };
      });
      // Legs that do not meet at a corner may not overlap (the compiler's own rule, PS-17).
      const [u0, u1] = [
        Math.min(...profile.map((q) => q[0])),
        Math.max(...profile.map((q) => q[0])),
      ];
      const [w0, w1] = [
        Math.min(...profile.map((q) => q[1])),
        Math.max(...profile.map((q) => q[1])),
      ];
      const boxes = frames.map(({ u, v }, i) => {
        const lo = [0, 1, 2].map((k) => Math.min(pts[i]![k]!, pts[i + 1]![k]!));
        const hi = [0, 1, 2].map((k) => Math.max(pts[i]![k]!, pts[i + 1]![k]!));
        for (const [axis, a, b] of [
          [u, u0, u1],
          [v, w0, w1],
        ] as const) {
          const k = axis.findIndex((x) => x !== 0);
          const base = pts[i]![k]!;
          lo[k] = Math.min(base + axis[k]! * a, base + axis[k]! * b);
          hi[k] = Math.max(base + axis[k]! * a, base + axis[k]! * b);
        }
        return [lo, hi] as const;
      });
      for (let i = 0; i < boxes.length; i++)
        for (let j = i + 2; j < boxes.length; j++)
          if (
            [0, 1, 2].every(
              (k) => boxes[i]![0][k]! < boxes[j]![1][k]! && boxes[j]![0][k]! < boxes[i]![1][k]!,
            )
          )
            fail(`${path}.path`, 'a leg runs through another');
      return { op: kind, profile, path: pts, frames };
    }
    case 'bevel_visual':
      keysExactly(raw, ['op', 'edges', 'r'], path);
      return {
        op: kind,
        edges: oneOf(raw.edges, ['top_rim', 'vertical', 'all'] as const, `${path}.edges`),
        r: int(raw.r, `${path}.r`, 0, MAX_COORD_MM),
      };
  }
}

/** A strict reader for `tatva-solid-ops@1`. Anything it does not know is refused. */
export function parseProgram(text: string): Program {
  if (text.length > MAX_PROGRAM_CHARS) fail('program', 'too long');
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    fail('program', 'not JSON');
  }
  if (!isObj(raw)) fail('program', 'an object');
  keysExactly(raw, ['format', 'compiler', 'units', 'frame', 'segments', 'materials', 'parts'], '');
  if (raw.format !== 'tatva-solid-ops@1') fail('format', 'must be tatva-solid-ops@1');
  if (typeof raw.compiler !== 'string' || !/^[a-z0-9_-]{1,40}@\d{1,6}$/.test(raw.compiler))
    fail('compiler', 'a compiler version');
  if (raw.units !== 'mm') fail('units', 'must be mm');
  if (raw.frame !== 'S') fail('frame', 'must be S');
  if (!isObj(raw.segments)) fail('segments', 'an object');
  keysExactly(raw.segments, ['arc', 'rail'], 'segments');
  int(raw.segments.arc, 'segments.arc', 1, 64);
  int(raw.segments.rail, 'segments.rail', 3, 256);
  if (!Array.isArray(raw.materials) || raw.materials.length > MAX_MATERIALS)
    fail('materials', `at most ${MAX_MATERIALS}`);
  const materials = new Map<string, V3>();
  raw.materials.forEach((m, i) => {
    const p = `materials[${i}]`;
    if (!isObj(m)) fail(p, 'an object');
    keysExactly(m, ['name', 'rgb'], p);
    if (typeof m.name !== 'string' || !/^m\d{1,3}$/.test(m.name) || materials.has(m.name))
      fail(`${p}.name`, 'a new name m1, m2, ...');
    const rgb = m.rgb;
    if (!Array.isArray(rgb) || rgb.length !== 3) fail(`${p}.rgb`, 'three channels');
    materials.set(m.name, [0, 1, 2].map((c) => int(rgb[c], `${p}.rgb`, 0, 255)) as V3);
  });
  if (!Array.isArray(raw.parts) || raw.parts.length < 1 || raw.parts.length > MAX_PARTS)
    fail('parts', `from 1 to ${MAX_PARTS}`);
  const seen = new Set<string>();
  let total = 0;
  const parts = raw.parts.map((pt, i): Part => {
    const p = `parts[${i}]`;
    if (!isObj(pt)) fail(p, 'an object');
    keysExactly(pt, ['name', 'material', 'ops'], p);
    const id = partIdOf(pt.name);
    if (!id || seen.has(id)) fail(`${p}.name`, 'a new engine name p_...');
    seen.add(id);
    if (typeof pt.material !== 'string' || !materials.has(pt.material))
      fail(`${p}.material`, 'a listed material');
    if (!Array.isArray(pt.ops) || pt.ops.length < 1 || pt.ops.length > MAX_OPS_PER_PART)
      fail(`${p}.ops`, `from 1 to ${MAX_OPS_PER_PART}`);
    total += pt.ops.length;
    if (total > MAX_OPS) fail('parts', `at most ${MAX_OPS} operations in all`);
    return {
      name: pt.name as string,
      id,
      material: pt.material,
      ops: pt.ops.map((o, j) => parseOp(o, `${p}.ops[${j}]`)),
    };
  });
  return { materials, parts };
}

/** `names.json`: part id to a readable name, every part of the program and nothing else. */
export function parseNames(text: string, program: Program): Map<string, string> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    fail('names', 'not JSON');
  }
  if (!isObj(raw)) fail('names', 'an object');
  keysExactly(
    raw,
    program.parts.map((p) => p.id),
    'names',
  );
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v !== 'string' || v.length < 1 || v.length > 120) fail(`names.${k}`, 'a name');
    out.set(k, v);
  }
  return out;
}

type Wasm = Awaited<ReturnType<typeof Module>>;

/** Column-major matrices that turn a z cylinder into an x or y one (exact permutations). */
const TO_X = [0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 1] as const;
const TO_Y = [0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1] as const;

/** cos and sin of a quarter-turn step, exact at both ends. */
function quarter(k: number, n: number): [number, number] {
  if (k === 0) return [1, 0];
  if (k === n) return [0, 1];
  const t = (Math.PI / 2) * (k / n);
  return [Math.cos(t), Math.sin(t)];
}

function solidOf(w: Wasm, op: Op): ManifoldT | null {
  const { Manifold, CrossSection } = w;
  switch (op.op) {
    case 'box':
    case 'cut_box': {
      const s: V3 = [op.max[0] - op.min[0], op.max[1] - op.min[1], op.max[2] - op.min[2]];
      return Manifold.cube(s, false).translate(op.min);
    }
    case 'rounded_box': {
      const { min, max, r, arc_segs: n } = op;
      const corners: Array<[number, number, number]> = [
        [max[0] - r, min[1] + r, 3], // start at -90 degrees
        [max[0] - r, max[1] - r, 0],
        [min[0] + r, max[1] - r, 1],
        [min[0] + r, min[1] + r, 2],
      ];
      const pts: Array<[number, number]> = [];
      for (const [cx, cy, q] of corners) {
        for (let k = 0; k <= n; k++) {
          const [c, s] = quarter(k, n);
          // Quadrant q turns (c, s) by q quarter turns.
          const [x, y] = q === 0 ? [c, s] : q === 1 ? [-s, c] : q === 2 ? [-c, -s] : [s, -c];
          pts.push([cx + r * x, cy + r * y]);
        }
      }
      return new CrossSection([pts]).extrude(max[2] - min[2]).translate([0, 0, min[2]]);
    }
    case 'cylinder':
    case 'cut_cylinder': {
      const a = { x: 0, y: 1, z: 2 }[op.axis];
      const h = op.max[a]! - op.min[a]!;
      const radial = [0, 1, 2].filter((i) => i !== a);
      const r = (op.max[radial[0]!]! - op.min[radial[0]!]!) / 2;
      let m = Manifold.cylinder(h, r, r, op.segs, false);
      if (op.axis === 'x') m = m.transform([...TO_X]);
      if (op.axis === 'y') m = m.transform([...TO_Y]);
      const at: V3 = [op.min[0], op.min[1], op.min[2]];
      for (const i of radial) at[i] = op.min[i]! + r;
      return m.translate(at);
    }
    case 'tube': {
      const caps = op.path.map((p) => Manifold.sphere(op.r, op.segs).translate(p));
      const legs: ManifoldT[] = [];
      for (let i = 0; i + 1 < caps.length; i++) legs.push(Manifold.hull([caps[i]!, caps[i + 1]!]));
      return Manifold.union(legs);
    }
    case 'revolve': {
      // Manifold's own revolve (about its y axis, then set as z), centred in the op's box. The
      // segment counts are multiples of 4, so the widest point lands exactly on x and y.
      const prof = area2(op.profile) < 0 ? [...op.profile].reverse() : op.profile;
      const cx = (op.min[0] + op.max[0]) / 2;
      const cy = (op.min[1] + op.max[1]) / 2;
      return new CrossSection([prof]).revolve(op.segs).translate([cx, cy, op.min[2]]);
    }
    case 'loft': {
      // The hull of each pair of neighbouring convex sections, joined: a loft for convex sections.
      const at = (s: { z: number; pts: V2[] }): V3[] => s.pts.map((p) => [p[0], p[1], s.z]);
      const legs: ManifoldT[] = [];
      for (let i = 0; i + 1 < op.sections.length; i++)
        legs.push(Manifold.hull([...at(op.sections[i]!), ...at(op.sections[i + 1]!)]));
      return legs.length === 1 ? legs[0]! : Manifold.union(legs);
    }
    case 'sweep':
      return sweepOf(w, op);
    case 'bevel_visual':
      return null;
  }
}

/**
 * AHS-P09.4: an edge profile along straight legs. Each leg is the profile extruded along the leg
 * (Manifold `extrude`), placed by the program's own u and v axes (the program is in frame S, where
 * u, v and the leg may be left-handed; Manifold's transform keeps the solid outward). At a joint
 * both legs run on past the corner by more than the profile's reach and are cut on the mitre
 * plane (`trimByPlane`, normal the sum of the two leg directions), then the legs are joined.
 */
function sweepOf(w: Wasm, op: Extract<Op, { op: 'sweep' }>): ManifoldT {
  const { Manifold, CrossSection } = w;
  const prof = area2(op.profile) < 0 ? [...op.profile].reverse() : op.profile;
  const section = new CrossSection([prof]);
  const reach = Math.max(...op.profile.flatMap((p) => [Math.abs(p[0]), Math.abs(p[1])]));
  const run = reach + 1;
  const n = op.frames.length;
  const dirOf = (i: number) =>
    [0, 1, 2].map((k) => Math.sign(op.path[i + 1]![k]! - op.path[i]![k]!)) as V3;
  const legs: ManifoldT[] = [];
  for (let i = 0; i < n; i++) {
    const a = op.path[i]!;
    const b = op.path[i + 1]!;
    const d = dirOf(i);
    const len = [0, 1, 2].reduce((t, k) => t + Math.abs(b[k]! - a[k]!), 0);
    const before = i > 0 ? run : 0;
    const after = i < n - 1 ? run : 0;
    const { u, v } = op.frames[i]!;
    // Columns u, v, d and the start point (column-major 4 x 4).
    let leg = section
      .extrude(len + before + after)
      .translate([0, 0, -before])
      .transform([...u, 0, ...v, 0, ...d, 0, ...a, 1]);
    if (i > 0) {
      const m = [0, 1, 2].map((k) => dirOf(i - 1)[k]! + d[k]!) as V3;
      const off = dot(m, a) / Math.hypot(...m);
      leg = leg.trimByPlane(m, off);
    }
    if (i < n - 1) {
      const m = [0, 1, 2].map((k) => -(d[k]! + dirOf(i + 1)[k]!)) as V3;
      const off = dot(m, b) / Math.hypot(...m);
      leg = leg.trimByPlane(m, off);
    }
    legs.push(leg);
  }
  return legs.length === 1 ? legs[0]! : Manifold.union(legs);
}

const CUTS = new Set(['cut_box', 'cut_cylinder']);

/**
 * One part. Consecutive solids are unioned and the cuts that follow them subtracted in one batch
 * (Manifold's batch difference: a 100-hole plate is about ten times faster than one cut at a
 * time, AHS-P01.3), which is the same solid as applying the operations in order: a cut removes
 * from everything before it, never from a solid after it.
 */
function buildPart(w: Wasm, part: Part): ManifoldT {
  const { Manifold } = w;
  let state: ManifoldT | null = null;
  let solids: ManifoldT[] = [];
  let cuts: ManifoldT[] = [];
  const flush = () => {
    const pieces = state ? [state, ...solids] : solids;
    if (pieces.length) {
      let base = pieces.length === 1 ? pieces[0]! : Manifold.union(pieces);
      if (cuts.length) base = Manifold.difference([base, ...cuts]);
      state = base;
    }
    solids = [];
    cuts = [];
  };
  for (const op of part.ops) {
    const m = solidOf(w, op);
    if (!m) continue;
    if (CUTS.has(op.op)) cuts.push(m);
    else {
      if (cuts.length) flush();
      solids.push(m);
    }
  }
  flush();
  if (!state) throw new GeometryRefused(`${part.id}: no solid`);
  return state;
}

type Box = [V3, V3];
const nz = (v: number) => (Object.is(v, -0) ? 0 : v);

/** Closest approach of two boxes: 0 touching, negative overlap depth, positive distance. */
function boxGap(a: Box, b: Box): number {
  const s = [0, 1, 2].map((i) => Math.max(a[0][i]! - b[1][i]!, b[0][i]! - a[1][i]!));
  const apart = s.filter((v) => v > 0);
  if (apart.length === 0) return Math.max(...s);
  return Math.sqrt(apart.reduce((t, v) => t + v * v, 0));
}

const pad4 = (n: number) => (4 - (n % 4)) % 4;

interface Built {
  part: Part;
  label: string;
  rgb: V3;
  positions: Float32Array;
  indices: Uint32Array;
}

/** One node, mesh and material per part, named by part id; glTF `(x, z, -y) / 1000` from frame S. */
function writeGlb(built: readonly Built[]): Uint8Array {
  const nodes: unknown[] = [];
  const meshes: unknown[] = [];
  const materials: unknown[] = [];
  const accessors: unknown[] = [];
  const bufferViews: unknown[] = [];
  const blobs: Uint8Array[] = [];
  let byteLength = 0;
  const addView = (bytes: Uint8Array, target: number) => {
    bufferViews.push({ buffer: 0, byteOffset: byteLength, byteLength: bytes.byteLength, target });
    const padded = new Uint8Array(bytes.byteLength + pad4(bytes.byteLength));
    padded.set(bytes);
    blobs.push(padded);
    byteLength += padded.byteLength;
    return bufferViews.length - 1;
  };
  for (const b of built) {
    const pos = b.positions;
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < pos.length; i += 3)
      for (let a = 0; a < 3; a++) {
        min[a] = Math.min(min[a]!, pos[i + a]!);
        max[a] = Math.max(max[a]!, pos[i + a]!);
      }
    accessors.push({
      bufferView: addView(new Uint8Array(pos.buffer, pos.byteOffset, pos.byteLength), 34962),
      componentType: 5126,
      count: pos.length / 3,
      type: 'VEC3',
      min: min.map(nz),
      max: max.map(nz),
    });
    const P = accessors.length - 1;
    let top = 0;
    for (const v of b.indices) top = Math.max(top, v);
    accessors.push({
      bufferView: addView(
        new Uint8Array(b.indices.buffer, b.indices.byteOffset, b.indices.byteLength),
        34963,
      ),
      componentType: 5125,
      count: b.indices.length,
      type: 'SCALAR',
      min: [0],
      max: [top],
    });
    // sRGB channel to the linear factor glTF expects, rounded so every machine writes the same text.
    const lin = (c: number) => {
      const s = c / 255;
      const l = s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      return Math.round(l * 1e6) / 1e6;
    };
    materials.push({
      name: b.part.material,
      pbrMetallicRoughness: {
        baseColorFactor: [...b.rgb.map(lin), 1],
        metallicFactor: 0,
        roughnessFactor: 0.9,
      },
    });
    meshes.push({
      name: b.part.id,
      primitives: [
        {
          attributes: { POSITION: P },
          indices: accessors.length - 1,
          material: materials.length - 1,
          mode: 4,
        },
      ],
    });
    nodes.push({
      name: b.part.id,
      mesh: meshes.length - 1,
      extras: { part_id: b.part.id, label: b.label },
    });
  }
  const json = {
    asset: { version: '2.0', generator: 'tatva manifold runner (AHS-P02.4)' },
    scene: 0,
    scenes: [{ nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes,
    materials,
    accessors,
    bufferViews,
    buffers: [{ byteLength }],
  };
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPad = pad4(jsonBytes.byteLength);
  const total = 12 + 8 + jsonBytes.byteLength + jsonPad + 8 + byteLength;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonBytes.byteLength + jsonPad, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(jsonBytes, 20);
  out.fill(0x20, 20 + jsonBytes.byteLength, 20 + jsonBytes.byteLength + jsonPad);
  let at = 20 + jsonBytes.byteLength + jsonPad;
  dv.setUint32(at, byteLength, true);
  dv.setUint32(at + 4, 0x004e4942, true);
  at += 8;
  for (const b of blobs) {
    out.set(b, at);
    at += b.byteLength;
  }
  return out;
}

export async function run(maxFaces: number): Promise<void> {
  const program = parseProgram(readFileSync(join(process.cwd(), 'program.json'), 'utf8'));
  const names = parseNames(readFileSync(join(process.cwd(), 'names.json'), 'utf8'), program);
  const w = await Module();
  w.setup();
  const built: Built[] = [];
  const parts: unknown[] = [];
  const boxes: Array<[string, Box]> = [];
  for (const part of program.parts) {
    const m = buildPart(w, part);
    const status = m.status();
    if (status !== 'NoError') throw new GeometryRefused(`${part.id}: ${status}`);
    if (m.isEmpty()) throw new GeometryRefused(`${part.id}: empty`);
    const faces = m.numTri();
    if (faces > maxFaces) throw new LimitPassed(`${part.id}: ${faces} faces`);
    const bb = m.boundingBox();
    // Frame S to frame L: y negated, so min and max swap on y.
    const lbox: Box = [
      [nz(bb.min[0]), nz(-bb.max[1]), nz(bb.min[2])],
      [nz(bb.max[0]), nz(-bb.min[1]), nz(bb.max[2])],
    ];
    boxes.push([part.id, lbox]);
    parts.push({
      part_id: part.id,
      bbox_mm: lbox,
      volume_mm3: m.volume(),
      // Manifold only ever holds closed two-manifold solids, so a solid that passed `status()`
      // is watertight with no open or shared edges.
      watertight: true,
      non_manifold_edges: 0,
      boundary_edges: 0,
      faces,
    });
    const mesh = m.getMesh();
    const n = mesh.numProp;
    const vp = mesh.vertProperties;
    const positions = new Float32Array((vp.length / n) * 3);
    for (let i = 0, j = 0; i < vp.length; i += n, j += 3) {
      positions[j] = vp[i]! / 1000;
      positions[j + 1] = vp[i + 2]! / 1000;
      positions[j + 2] = nz(-vp[i + 1]! / 1000);
    }
    built.push({
      part,
      label: names.get(part.id)!,
      rgb: program.materials.get(part.material)!,
      positions,
      indices: Uint32Array.from(mesh.triVerts),
    });
  }
  const contacts: unknown[] = [];
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const gap = boxGap(boxes[i]![1], boxes[j]![1]);
      if (gap <= 0 && contacts.length < MAX_CONTACTS)
        contacts.push({ a: boxes[i]![0], b: boxes[j]![0], gap_mm: nz(gap) });
    }
  const envelope: Box = [
    [0, 1, 2].map((a) => Math.min(...boxes.map(([, b]) => b[0][a]!))) as V3,
    [0, 1, 2].map((a) => Math.max(...boxes.map(([, b]) => b[1][a]!))) as V3,
  ];
  writeFileSync(join(process.cwd(), 'model.glb'), writeGlb(built));
  writeFileSync(
    join(process.cwd(), 'inspection.json'),
    JSON.stringify({ parts, contacts, envelope_mm: envelope }),
  );
}

/**
 * AHS-P10.4: the engine grows its WebAssembly memory and swallows a refused grow (its
 * `growMemory` catches the error), then fails later with a generic error. Under the data rlimit
 * that is running out of memory, so a refused grow is recorded here and the exit code is 3 (a
 * limit), never 5 (measured on CI ubuntu: the heaviest accepted program failed as exit 5).
 */
let memoryRefused = false;
// eslint-disable-next-line @typescript-eslint/unbound-method -- called with `this` below
const grow = WebAssembly.Memory.prototype.grow;
WebAssembly.Memory.prototype.grow = function (this: WebAssembly.Memory, delta: number) {
  try {
    return grow.call(this, delta);
  } catch (e) {
    memoryRefused = true;
    throw e;
  }
};

function main(): void {
  const arg = process.argv.find((a) => a.startsWith('--max-faces='));
  const maxFaces = Number(arg?.slice('--max-faces='.length));
  if (!Number.isInteger(maxFaces) || maxFaces < 12 || maxFaces > 200_000) {
    process.stderr.write('argv: --max-faces must be an integer from 12 to 200000\n');
    process.exit(EXIT_MALFORMED);
  }
  run(maxFaces).then(
    () => {
      const u = process.resourceUsage();
      process.stdout.write(
        `${JSON.stringify({ cpu_ms: Math.round((u.userCPUTime + u.systemCPUTime) / 1000), peak_rss_kb: u.maxRSS })}\n`,
      );
      process.exitCode = 0;
    },
    (err: unknown) => {
      const msg = err instanceof Error ? err.message : 'unknown';
      process.stderr.write(`${err instanceof Error ? err.name : 'Error'}: ${msg.slice(0, 500)}\n`);
      process.exitCode = memoryRefused
        ? EXIT_LIMIT
        : err instanceof Malformed
          ? EXIT_MALFORMED
          : err instanceof LimitPassed || err instanceof RangeError
            ? EXIT_LIMIT
            : err instanceof GeometryRefused ||
                (err instanceof Error && err.name === 'ManifoldError')
              ? EXIT_GEOMETRY
              : EXIT_INTERNAL;
    },
  );
}

// Started as a process (never when a test imports the parsers).
if (process.argv.some((a) => a.startsWith('--max-faces='))) main();
