import type { PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { BENCHMARK_HOME } from './benchmark-home';
import { planToGlb, type PlanGlbModel } from './export-plan-gltf';
import { furnitureFootprint } from './furniture/clearance';
import { parseGlb } from './glb-merge';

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
