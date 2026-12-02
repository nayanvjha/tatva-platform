import type { PlanFurniture } from '@tatva/contracts';

/**
 * W2.09: how a real 3D model of a catalogue variant is placed in the plan's 3D view.
 *
 * Frames:
 * - Plan: millimetres, a piece's local frame has its centre at the origin and +y towards its
 *   front; `rotation_deg` turns it with `rotatePoint` (x c - y s, x s + y c), as the 2D footprint.
 * - Scene (three.js and glTF): metres, y up. Plan (x, y, elevation) maps to (x k, elevation k,
 *   y k) with k = 1 / 1000, the mapping the 3D view uses for walls, floors and boxes.
 * - Model: glTF, metres, y up, front towards +Z (glTF 2.0 section 3.4). Its width runs along X,
 *   its depth along Z and its height along Y.
 *
 * The model is stretched to the piece's own width, depth and height, so its bounding box is the
 * box the 2D footprint and the clearance checks use (the mesh never changes the footprint).
 */

/** The catalogue variant ids a plan's pieces name (any size source), sorted and deduplicated. */
export function planVariantIds(scene: { furniture: readonly PlanFurniture[] }): string[] {
  const ids = new Set<string>();
  for (const f of scene.furniture)
    if (f.item.kind === 'catalogue' && f.item.variant_ref) ids.add(f.item.variant_ref);
  return [...ids].sort();
}

/** The model's own bounding box in its file's units (metres), from the loaded scene. */
export interface ModelBounds {
  min: { x: number; y: number; z: number };
  max: { x: number; y: number; z: number };
}

/** The transform that puts a model where the piece's box is: apply offset, then scale, then
 * rotation about the vertical, then position (three.js order for a nested inner and outer group). */
export interface ModelPlacement {
  /** Moves the model so its base centre sits at the origin (inner group position, metres). */
  offset: { x: number; y: number; z: number };
  /** Stretches the model to the piece's size (inner group scale). */
  scale: { x: number; y: number; z: number };
  /** Turn about the vertical, radians (outer group rotation.y). */
  rotation_y: number;
  /** Where the base centre goes (outer group position, metres). */
  position: { x: number; y: number; z: number };
}

const K = 1 / 1000;

/** The smallest side length (metres) a model may have before it is treated as flat. */
const MIN_SIDE_M = 1e-6;

/** Null when the model is flat or empty on any axis (it cannot be stretched to a box). */
export function modelPlacement(
  f: Pick<PlanFurniture, 'x_mm' | 'y_mm' | 'rotation_deg' | 'elevation_mm'> & {
    size: Pick<PlanFurniture['size'], 'width_mm' | 'depth_mm' | 'height_mm'>;
  },
  b: ModelBounds,
): ModelPlacement | null {
  const sx = b.max.x - b.min.x;
  const sy = b.max.y - b.min.y;
  const sz = b.max.z - b.min.z;
  if (![sx, sy, sz].every((v) => Number.isFinite(v) && v > MIN_SIDE_M)) return null;
  return {
    offset: { x: -(b.min.x + b.max.x) / 2, y: -b.min.y, z: -(b.min.z + b.max.z) / 2 },
    scale: {
      x: (f.size.width_mm * K) / sx,
      y: (f.size.height_mm * K) / sy,
      z: (f.size.depth_mm * K) / sz,
    },
    // Plan turns (x, y) by +deg; three.js turns (x, z) about +Y by -deg for the same result.
    // (+ 0 turns -0 into 0 for an unturned piece.)
    rotation_y: -((f.rotation_deg * Math.PI) / 180) + 0,
    position: { x: f.x_mm * K, y: f.elevation_mm * K, z: f.y_mm * K },
  };
}

/** Where a point of the model ends up in the scene (metres), using the placement above. The 3D
 * view and the GLB export both apply the same steps, so tests check this one function. */
export function placePoint(
  p: { x: number; y: number; z: number },
  t: ModelPlacement,
): { x: number; y: number; z: number } {
  const x = (p.x + t.offset.x) * t.scale.x;
  const y = (p.y + t.offset.y) * t.scale.y;
  const z = (p.z + t.offset.z) * t.scale.z;
  const c = Math.cos(t.rotation_y);
  const s = Math.sin(t.rotation_y);
  // three.js Y rotation: x' = x c + z s, z' = -x s + z c.
  return { x: x * c + z * s + t.position.x, y: y + t.position.y, z: -x * s + z * c + t.position.z };
}

/**
 * The size check between a model's measured box (W0.06 validation, millimetres) and the variant's
 * listed size. A model more than this fraction off on any side is not shown; the box is drawn and
 * staff see the finding (D-S2-2901: no tolerance is stored per asset, so one shared figure is used;
 * an ESTIMATE, to be tuned with real supplier files).
 */
export const MODEL_SIZE_TOLERANCE = 0.1;

export function modelSizeMismatch(
  bbox: { width_mm: number; depth_mm: number; height_mm: number },
  size: { width_mm: number; depth_mm: number; height_mm: number },
  tolerance = MODEL_SIZE_TOLERANCE,
): string | null {
  const sides = [
    ['width', bbox.width_mm, size.width_mm],
    ['depth', bbox.depth_mm, size.depth_mm],
    ['height', bbox.height_mm, size.height_mm],
  ] as const;
  for (const [name, got, want] of sides) {
    if (want <= 0 || Math.abs(got - want) / want > tolerance)
      return `The model's ${name} is ${got} mm; the product lists ${want} mm.`;
  }
  return null;
}
