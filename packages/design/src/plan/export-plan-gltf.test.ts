import type { PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { BENCHMARK_HOME } from './benchmark-home';
import { planToGlb, type PlanGlbModel } from './export-plan-gltf';
import { furnitureFootprint } from './furniture/clearance';
import { parseGlb } from './glb-merge';
import { analysePlan } from './analyse';
import { furnitureBoxes } from './furniture/boxes';
import { wallSolids } from './outputs';

const VARIANT = '11111111-1111-4111-8111-111111111111';
const ASSET = '22222222-2222-4222-8222-222222222222';

/** A tiny model GLB: one quad from x -0.5..0.5, y 0..0.8, z -0.2..0.2, a material with a texture. */
function modelGlb(extra: Record<string, unknown> = {}): Uint8Array {
  const pos = new Float32Array([-0.5, 0, -0.2, 0.5, 0, -0.2, 0.5, 0.8, 0.2, -0.5, 0.8, 0.2]);
  const idx = new Uint16Array([0, 1, 2, 0, 2, 3]);
  const img = new Uint8Array([137, 80, 78, 71]);
  const bin = new Uint8Array(48 + 12 + 4);
  bin.set(new Uint8Array(pos.buffer), 0);
  bin.set(new Uint8Array(idx.buffer), 48);
  bin.set(img, 60);
  const json = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: 'sofa' }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    textures: [{ source: 0 }],
    images: [{ bufferView: 2, mimeType: 'image/png' }],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 4,
        type: 'VEC3',
        min: [-0.5, 0, -0.2],
        max: [0.5, 0.8, 0.2],
      },
      { bufferView: 1, componentType: 5123, count: 6, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 48 },
      { buffer: 0, byteOffset: 48, byteLength: 12 },
      { buffer: 0, byteOffset: 60, byteLength: 4 },
    ],
    buffers: [{ byteLength: bin.byteLength }],
    ...extra,
  };
  const j = new TextEncoder().encode(JSON.stringify(json));
  const jl = j.length + ((4 - (j.length % 4)) % 4);
  const out = new Uint8Array(20 + jl + 8 + bin.byteLength);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, out.byteLength, true);
  dv.setUint32(12, jl, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(j, 20);
  out.fill(0x20, 20 + j.length, 20 + jl);
  dv.setUint32(20 + jl, bin.byteLength, true);
  dv.setUint32(24 + jl, 0x004e4942, true);
  out.set(bin, 28 + jl);
  return out;
}

/** The benchmark home with its TV unit swapped for a catalogue sofa (width differs from depth). */
const withSofa = (): PlanScene => ({
  ...BENCHMARK_HOME,
  furniture: BENCHMARK_HOME.furniture.map<PlanScene['furniture'][number]>((f) =>
    f.id === 'bm_tv_unit'
      ? {
          ...f,
          item: { kind: 'catalogue', ref: 'sofa', variant_ref: VARIANT, label: 'Sofa' },
          size: { ...f.size, width_mm: 2000, depth_mm: 900, height_mm: 800 },
        }
      : f,
  ),
});

const model = (over: Partial<PlanGlbModel> = {}): PlanGlbModel => ({
  asset_id: ASSET,
  licence: 'permission:abc',
  attribution: 'Maker',
  bytes: modelGlb(),
  reason: null,
  ...over,
});

const read = (glb: Uint8Array) => {
  const p = parseGlb(glb);
  if (typeof p === 'string') throw new Error(p);
  return p.json as {
    nodes: {
      name?: string;
      mesh?: number;
      children?: number[];
      translation?: number[];
      rotation?: number[];
      scale?: number[];
      extras?: Record<string, unknown>;
    }[];
    meshes: { primitives: { attributes: { POSITION: number } }[] }[];
    accessors: { min?: number[]; max?: number[] }[];
    textures?: unknown[];
    images?: { bufferView: number }[];
    scenes: { extras: { embedded_models: unknown[] } }[];
  };
};

describe('W2.09 plan GLB export (AC-07, AC-08)', () => {
  it('is deterministic for the benchmark home', () => {
    expect(planToGlb(BENCHMARK_HOME).glb).toEqual(planToGlb(BENCHMARK_HOME).glb);
  });

  it('writes walls with thickness, floors and boxes', () => {
    const j = read(planToGlb(BENCHMARK_HOME).glb);
    const walls = j.nodes.filter((n) => n.extras?.kind === 'wall');
    expect(walls.length).toBeGreaterThan(0);
    // Every full wall solid has both plan extents (x and z) above 50 mm: it is thick, not a sheet.
    for (const w of walls) {
      const a = j.accessors[j.meshes[w.mesh!]!.primitives[0]!.attributes.POSITION]!;
      const dx = a.max![0]! - a.min![0]!;
      const dz = a.max![2]! - a.min![2]!;
      expect(Math.min(dx, dz)).toBeGreaterThan(0.05);
    }
    expect(j.nodes.some((n) => n.extras?.kind === 'floor')).toBe(true);
    // Doors and windows cut the walls into sill, lintel and pane pieces.
    expect(j.nodes.some((n) => n.extras?.kind === 'lintel')).toBe(true);
    expect(
      j.nodes.filter((n) => n.extras?.kind === 'furniture' && n.extras.model === false),
    ).toHaveLength(7);
  });

  it('embeds a redistributable model at the box position with variant, asset and licence extras', () => {
    const plan = withSofa();
    const { glb, embedded } = planToGlb(plan, new Map([[VARIANT, model()]]));
    const j = read(glb);
    const outer = j.nodes.find((n) => n.extras?.model === true)!;
    expect(outer.extras).toMatchObject({
      variant_id: VARIANT,
      asset_id: ASSET,
      licence: 'permission:abc',
      attribution: 'Maker',
    });
    expect(embedded).toEqual([
      {
        furniture_id: 'bm_tv_unit',
        variant_id: VARIANT,
        asset_id: ASSET,
        licence: 'permission:abc',
      },
    ]);
    expect(j.scenes[0]!.extras.embedded_models).toHaveLength(1);
    // The texture and its image came across with the image's buffer view remapped.
    expect(j.textures).toHaveLength(1);
    expect(j.images![0]!.bufferView).toBeGreaterThan(2);
    // Placement: the outer node sits at the piece's centre, turned like the plan (90 degrees).
    const f = plan.furniture.find((x) => x.id === 'bm_tv_unit')!;
    expect(outer.translation![0]).toBeCloseTo(f.x_mm / 1000, 6);
    expect(outer.translation![2]).toBeCloseTo(f.y_mm / 1000, 6);
    const inner = j.nodes[outer.children![0]!]!;
    // Model is 1.0 x 0.8 x 0.4 m; the sofa is 2.0 x 0.8 x 0.9 m.
    expect(inner.scale).toEqual([2, 1, 2.25]);
    // The footprint still comes from the plan size, not the mesh.
    expect(furnitureFootprint(f)).toHaveLength(4);
  });

  it('writes a box with the reason when the right forbids redistribution (AC-08)', () => {
    const reason = 'The right behind this model does not allow it to be written into a file.';
    const { glb, embedded } = planToGlb(
      withSofa(),
      new Map([[VARIANT, model({ bytes: null, reason })]]),
    );
    const box = read(glb).nodes.find((n) => n.extras?.furniture_id === 'bm_tv_unit')!;
    expect(box.extras).toMatchObject({
      model: false,
      variant_id: VARIANT,
      asset_id: ASSET,
      reason,
    });
    expect(embedded).toEqual([]);
  });

  it('falls back to a box for a model that needs an extension', () => {
    const bytes = modelGlb({ extensionsRequired: ['KHR_draco_mesh_compression'] });
    const box = read(planToGlb(withSofa(), new Map([[VARIANT, model({ bytes })]])).glb).nodes.find(
      (n) => n.extras?.furniture_id === 'bm_tv_unit',
    )!;
    expect(box.extras?.model).toBe(false);
    expect(String(box.extras?.reason)).toContain('KHR_draco_mesh_compression');
  });

  it('says a catalogue piece with no model has none', () => {
    const box = read(planToGlb(withSofa()).glb).nodes.find(
      (n) => n.extras?.furniture_id === 'bm_tv_unit',
    )!;
    expect(box.extras?.reason).toBe('No usable 3D model for this product.');
  });
});

/** Every mesh node's triangles as plan-space vertex triples, with the stored normal of each. */
function meshTriangles(glb: Uint8Array) {
  const p = parseGlb(glb);
  if (typeof p === 'string') throw new Error(p);
  const j = p.json as {
    nodes: { name?: string; mesh?: number; extras?: Record<string, unknown> }[];
    meshes: {
      primitives: { attributes: { POSITION: number; NORMAL: number }; indices: number }[];
    }[];
    accessors: { bufferView: number; count: number }[];
    bufferViews: { byteOffset: number; byteLength: number }[];
  };
  const dv = new DataView(p.bin.buffer, p.bin.byteOffset, p.bin.byteLength);
  const floats = (a: number) => {
    const v = j.bufferViews[j.accessors[a]!.bufferView]!;
    return Array.from({ length: v.byteLength / 4 }, (_, i) =>
      dv.getFloat32(v.byteOffset + i * 4, true),
    );
  };
  const uints = (a: number) => {
    const v = j.bufferViews[j.accessors[a]!.bufferView]!;
    return Array.from({ length: v.byteLength / 4 }, (_, i) =>
      dv.getUint32(v.byteOffset + i * 4, true),
    );
  };
  type V = [number, number, number];
  return j.nodes
    .filter((n) => n.mesh !== undefined)
    .map((n) => {
      const prim = j.meshes[n.mesh!]!.primitives[0]!;
      const pos = floats(prim.attributes.POSITION);
      const nor = floats(prim.attributes.NORMAL);
      const idx = uints(prim.indices);
      const at = (arr: number[], i: number): V => [arr[i * 3]!, arr[i * 3 + 1]!, arr[i * 3 + 2]!];
      const tris: { v: [V, V, V]; n: V }[] = [];
      for (let t = 0; t < idx.length; t += 3)
        tris.push({
          v: [at(pos, idx[t]!), at(pos, idx[t + 1]!), at(pos, idx[t + 2]!)],
          n: at(nor, idx[t]!),
        });
      return { name: n.name ?? '', extras: n.extras ?? {}, tris };
    });
}

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross3 = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/**
 * Twice a triangle's area (m2) below which it is a zero-area mitre sliver (collinear mitre points,
 * out of scope here): float32 noise gives its normal a random sign. Real triangles are far larger.
 */
const DEGENERATE = 1e-6;
const shoelace = (poly: readonly { x: number; y: number }[]) =>
  poly.reduce((s, p, i) => {
    const q = poly[(i + 1) % poly.length]!;
    return s + p.x * q.y - q.x * p.y;
  }, 0) / 2;

describe('plan GLB winding: closed solids face outward, floors face up', () => {
  const { glb } = planToGlb(BENCHMARK_HOME);
  const nodes = meshTriangles(glb);
  // The analytic volume (outline area x height) of each wall piece and furniture box, in node order
  // (the exporter walks the same lists). It is taken on the outline as written, metres rounded to
  // 1e-6 and stored as float32, so the 1e-6 check tests the winding, not the file's precision; the
  // plan's own millimetre volume is checked more loosely beside it.
  const written = (mm: number) => Math.fround(Math.round(mm * (1 / 1000) * 1e6) / 1e6);
  const expected = new Map<string, { exact: number; plan: number }[]>();
  const add = (
    key: string,
    poly: readonly { x: number; y: number }[],
    z0: number,
    z1: number,
    base: number,
  ) => {
    const plan = (Math.abs(shoelace(poly)) * (z1 - z0)) / 1e9;
    if (plan === 0) return;
    const flat = poly.map((p) => ({ x: written(p.x), y: written(p.y) }));
    const exact = Math.abs(shoelace(flat)) * (written(z1 + base) - written(z0 + base));
    expected.set(key, [...(expected.get(key) ?? []), { exact, plan }]);
  };
  for (const level of BENCHMARK_HOME.levels) {
    const base = level.elevation.value_mm;
    for (const s of wallSolids(BENCHMARK_HOME, analysePlan(BENCHMARK_HOME, level.id), level.id))
      add(`${s.wall_id} ${s.kind}`, s.polygon, s.z0, s.z1, base);
    for (const b of furnitureBoxes(BENCHMARK_HOME, level.id))
      add(b.label, b.polygon, b.z0, b.z1, base);
  }
  const solids = nodes.filter((n) => n.extras.kind !== 'floor' && n.extras.kind !== 'level');

  it('has walls with openings, floors and furniture boxes to check', () => {
    const kinds = new Set(solids.map((n) => n.extras.kind));
    for (const k of ['wall', 'sill', 'lintel', 'glass', 'furniture']) expect(kinds).toContain(k);
    expect(nodes.some((n) => n.extras.kind === 'floor')).toBe(true);
  });

  it('every closed solid is consistently wound, outward, and holds its true volume', () => {
    const bad: string[] = [];
    for (const n of solids) {
      // Directed edges keyed by rounded position: each must appear once, with its reverse once.
      const key = (v: V3) => v.map((c) => Math.round(c * 1e5)).join(',');
      const edges = new Map<string, number>();
      let volume = 0;
      let flipped = 0;
      // Volume about the solid's first vertex, so metres of offset do not swamp a thin wall.
      const o = n.tris[0]!.v[0];
      for (const { v, n: stored } of n.tris) {
        const g = cross3(sub(v[1], v[0]), sub(v[2], v[0]));
        if (Math.hypot(...g) > DEGENERATE && dot3(g, stored) <= 0) flipped++;
        volume += dot3(sub(v[0], o), cross3(sub(v[1], o), sub(v[2], o))) / 6;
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
      const truth = expected.get(n.name)?.shift();
      const volOk =
        truth !== undefined &&
        volume > 0 &&
        Math.abs(volume - truth.exact) / truth.exact < 1e-6 &&
        Math.abs(volume - truth.plan) / truth.plan < 1e-4;
      if (unpaired || flipped || !volOk)
        bad.push(
          `${n.name}: unpaired=${unpaired} flipped=${flipped} vol=${volume} truth=${truth?.exact}`,
        );
    }
    expect(solids.length).toBeGreaterThan(0);
    expect(bad, `${bad.length} of ${solids.length} solids are wrong`).toEqual([]);
  });

  it('every floor triangle faces up (+Y), by its normal and by its winding', () => {
    const floors = nodes.filter((n) => n.extras.kind === 'floor');
    expect(floors.length).toBeGreaterThan(0);
    for (const f of floors)
      for (const { v, n } of f.tris) {
        expect(n).toEqual([0, 1, 0]);
        const g = cross3(sub(v[1], v[0]), sub(v[2], v[0]));
        if (Math.hypot(...g) > DEGENERATE) expect(g[1]).toBeGreaterThan(0);
      }
  });
});
