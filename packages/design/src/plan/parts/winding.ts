import { type Mat4, MAT4_IDENTITY, mulMat4, nodeMatrix, parseGlb, rootNodes } from '../glb-merge';

/**
 * AHS-P03.4 test helper (doc 19 RT-10, doc 20 G-05): every mesh node of a GLB as world-space
 * triangles, and a closed-solid check after vertex merge. Used by the plan GLB winding tests and
 * the assembly merge tests, so walls, boxes and merged part nodes are judged by one rule.
 */

export type Vec3m = [number, number, number];

export interface WorldTriangle {
  v: [Vec3m, Vec3m, Vec3m];
  /** The stored normal of the first corner, turned into the world; null when the file has none. */
  n: Vec3m | null;
}

export interface WorldMeshNode {
  index: number;
  name: string;
  extras: Record<string, unknown>;
  tris: WorldTriangle[];
}

type Json = Record<string, unknown>;

const apply = (m: Mat4, p: readonly number[], w: number): Vec3m => [
  m[0]! * p[0]! + m[4]! * p[1]! + m[8]! * p[2]! + m[12]! * w,
  m[1]! * p[0]! + m[5]! * p[1]! + m[9]! * p[2]! + m[13]! * w,
  m[2]! * p[0]! + m[6]! * p[1]! + m[10]! * p[2]! + m[14]! * w,
];

/** Every mesh node reachable from the scene, in world space (node transforms applied). */
export function worldMeshNodes(glb: Uint8Array): WorldMeshNode[] {
  const p = parseGlb(glb);
  if (typeof p === 'string') throw new Error(p);
  const j = p.json;
  const nodes = (j.nodes as Json[] | undefined) ?? [];
  const meshes = (j.meshes as Json[] | undefined) ?? [];
  const accessors = (j.accessors as Json[] | undefined) ?? [];
  const views = (j.bufferViews as Json[] | undefined) ?? [];
  const dv = new DataView(p.bin.buffer, p.bin.byteOffset, p.bin.byteLength);
  const read = (a: number): number[] => {
    const acc = accessors[a]!;
    const view = views[acc.bufferView as number]!;
    const off = ((view.byteOffset as number | undefined) ?? 0) + ((acc.byteOffset as number) ?? 0);
    const per = { SCALAR: 1, VEC3: 3 }[acc.type as string] ?? 1;
    const n = (acc.count as number) * per;
    const ct = acc.componentType as number;
    return Array.from({ length: n }, (_, i) =>
      ct === 5126
        ? dv.getFloat32(off + i * 4, true)
        : ct === 5125
          ? dv.getUint32(off + i * 4, true)
          : ct === 5123
            ? dv.getUint16(off + i * 2, true)
            : dv.getUint8(off + i),
    );
  };
  const out: WorldMeshNode[] = [];
  const walk = (i: number, parent: Mat4) => {
    const n = nodes[i]!;
    const m = mulMat4(parent, nodeMatrix(n));
    if (typeof n.mesh === 'number') {
      const tris: WorldTriangle[] = [];
      for (const prim of (meshes[n.mesh]!.primitives as Json[] | undefined) ?? []) {
        const attr = prim.attributes as Record<string, number>;
        const pos = read(attr.POSITION!);
        const nor = attr.NORMAL === undefined ? null : read(attr.NORMAL);
        const idx =
          typeof prim.indices === 'number'
            ? read(prim.indices)
            : Array.from({ length: pos.length / 3 }, (_, k) => k);
        const at = (arr: number[], k: number) => [arr[k * 3]!, arr[k * 3 + 1]!, arr[k * 3 + 2]!];
        for (let t = 0; t < idx.length; t += 3)
          tris.push({
            v: [0, 1, 2].map((c) => apply(m, at(pos, idx[t + c]!), 1)) as [Vec3m, Vec3m, Vec3m],
            n: nor ? apply(m, at(nor, idx[t]!), 0) : null,
          });
      }
      out.push({
        index: i,
        name: typeof n.name === 'string' ? n.name : '',
        extras: (n.extras as Json | undefined) ?? {},
        tris,
      });
    }
    for (const c of (n.children as number[] | undefined) ?? []) walk(c, m);
  };
  for (const r of rootNodes(j)) walk(r, MAT4_IDENTITY);
  return out;
}

const sub = (a: Vec3m, b: Vec3m): Vec3m => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3m, b: Vec3m): Vec3m => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a: Vec3m, b: Vec3m) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Twice a triangle's area (m2) below which it is a zero-area sliver (collinear mitre points): float32
 * noise gives its normal a random sign. Real triangles are far larger.
 */
export const DEGENERATE_M2 = 1e-6;

export interface SolidCheck {
  /** Directed edges (after merging vertices at 0.01 mm) without exactly one reverse partner. */
  unpaired: number;
  /** Triangles whose winding disagrees with their stored normal (0 when the file has none). */
  flipped: number;
  /** Signed volume (m3), positive when the solid is wound outward. */
  volume: number;
}

/**
 * Checks one closed solid: winding-consistent after vertex merge (every directed edge has exactly
 * one reverse), wound to agree with its stored normals, and its signed volume, taken about its own
 * first vertex so metres of offset do not swamp a thin part.
 */
export function checkSolid(tris: readonly WorldTriangle[]): SolidCheck {
  const key = (v: Vec3m) => v.map((c) => Math.round(c * 1e5)).join(',');
  const edges = new Map<string, number>();
  let volume = 0;
  let flipped = 0;
  const o = tris[0]?.v[0] ?? [0, 0, 0];
  for (const { v, n } of tris) {
    const g = cross(sub(v[1], v[0]), sub(v[2], v[0]));
    if (n && Math.hypot(...g) > DEGENERATE_M2 && dot(g, n) <= 0) flipped++;
    volume += dot(sub(v[0], o), cross(sub(v[1], o), sub(v[2], o))) / 6;
    for (let e = 0; e < 3; e++) {
      const k = `${key(v[e]!)}>${key(v[(e + 1) % 3]!)}`;
      edges.set(k, (edges.get(k) ?? 0) + 1);
    }
  }
  let unpaired = 0;
  for (const [k, c] of edges) {
    const [a, b] = k.split('>');
    if (a === b) continue;
    if (c !== 1 || edges.get(`${b}>${a}`) !== 1) unpaired++;
  }
  return { unpaired, flipped, volume };
}
