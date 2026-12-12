import { partBoxMm, type PartSpec, type PartSpecPart, type PlanFurniture } from '@tatva/contracts';
import { worldMeshNodes } from '../winding';

/**
 * AHS-P04.7 reference-set helpers, shared by the design test (`reference.test.ts`, ts-box
 * executor) and the AHS-P10.1 geometry benchmark in the worker (Manifold executor), so both judge
 * a placed piece and a mirrored piece by one rule. Test support only: nothing in the product
 * calls these.
 */

type Vec3 = [number, number, number];
export type ReferenceBoxMm = [Vec3, Vec3];

export interface ReferencePlacement {
  x_mm: number;
  y_mm: number;
  rotation_deg: number;
  elevation_mm: number;
}

/** A plan piece carrying `spec` at `at` on `levelId`, sized to the spec's envelope. */
export const referencePiece = (
  spec: PartSpec,
  at: ReferencePlacement,
  levelId: string,
): PlanFurniture => ({
  id: 'ref_piece',
  level_id: levelId,
  item: { kind: 'generic', ref: 'desk', variant_ref: null, label: 'ref_piece' },
  category: 'desk',
  x_mm: at.x_mm,
  y_mm: at.y_mm,
  rotation_deg: at.rotation_deg,
  size: {
    width_mm: spec.envelope[0],
    depth_mm: spec.envelope[1],
    height_mm: spec.envelope[2],
    source: 'generic_standard',
    note: null,
  },
  elevation_mm: at.elevation_mm,
  front_access: 'none',
  floor_layer: false,
  layer_id: null,
  locked: false,
  part_spec: spec,
});

/**
 * Every part node's box in plan mm (x east, y down the sheet, z up), measured on a merged plan
 * GLB: glTF (x, y, z) metres is plan (x, z, y) mm (doc 19 section 4, G_T).
 */
export function placedPartBoxesMm(glb: Uint8Array): Map<string, ReferenceBoxMm> {
  const out = new Map<string, ReferenceBoxMm>();
  for (const n of worldMeshNodes(glb)) {
    const id = n.extras.tatva_part;
    if (typeof id !== 'string') continue;
    const lo: Vec3 = [Infinity, Infinity, Infinity];
    const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const t of n.tris)
      for (const v of t.v) {
        const p = [v[0] * 1000, v[2] * 1000, v[1] * 1000];
        for (let a = 0; a < 3; a++) {
          lo[a] = Math.min(lo[a]!, p[a]!);
          hi[a] = Math.max(hi[a]!, p[a]!);
        }
      }
    out.set(id, [lo, hi]);
  }
  return out;
}

/** The truths that a measured map misses by more than `tol` mm, as readable lines. */
export function placedBoxMisses(
  truth: readonly { id: string; bbox_mm: ReferenceBoxMm }[],
  got: ReadonlyMap<string, ReferenceBoxMm>,
  tol = 0.001,
): string[] {
  const out: string[] = [];
  for (const t of truth) {
    const g = got.get(t.id);
    if (!g) {
      out.push(`${t.id}: missing`);
      continue;
    }
    for (let c = 0; c < 2; c++)
      for (let a = 0; a < 3; a++)
        if (Math.abs(g[c]![a]! - t.bbox_mm[c]![a]!) > tol)
          out.push(`${t.id}: ${c ? 'max' : 'min'}[${a}] ${g[c]![a]} vs ${t.bbox_mm[c]![a]}`);
  }
  return out;
}

/** A spec mirrored in frame L along x or y (the reflection a dropped sign would cause). */
export function mirrorPartSpec(spec: PartSpec, axis: 0 | 1): PartSpec {
  const E = spec.envelope[axis];
  const parts = spec.parts.map((p): PartSpecPart => {
    const b = partBoxMm(p)!;
    const at = [...p.frame.at] as Vec3;
    at[axis] = E - b.max[axis];
    const size = (p.ops[0] as { size: Vec3 }).size;
    const ops = p.ops.map((o) =>
      o.op === 'cut_box'
        ? {
            ...o,
            at: o.at.map((v, a) => (a === axis ? size[axis] - v - o.size[axis] : v)) as Vec3,
          }
        : o,
    );
    return { ...p, frame: { ...p.frame, at }, ops };
  });
  return { ...spec, parts };
}
