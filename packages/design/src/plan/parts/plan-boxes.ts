import { partBoxMm, type PlanFurniture } from '@tatva/contracts';
import { localRectToPolygon, type Polygon } from '../../geometry';

/** AHS-P05.2: one part of a modelled piece, placed on the plan (millimetres). */
export interface PartPlanBox {
  readonly part_id: string;
  /** The part's footprint on the plan (four corners, turned with the piece). */
  readonly polygon: Polygon;
  /** Bottom and top above the floor of the piece's level. */
  readonly z0: number;
  readonly z1: number;
  /** The part's own size, width by depth by height, from the spec (never from a mesh). */
  readonly size: readonly [number, number, number];
}

/**
 * AHS-P05.2: where each part of a modelled piece sits on the plan, from the plan's own part spec
 * (PlanScene is the one source of geometry; no mesh is read). A part box is in piece-local
 * millimetres with the origin at the piece's min corner (x width, y depth, z up, as `partBoxMm`
 * gives it); the piece's footprint is centred on `x_mm`, `y_mm`, so the box shifts by half the
 * piece's size and then turns with the piece. Parts with no solid are left out. Empty for a piece
 * without a part spec.
 */
export function partPlanBoxes(
  f: Pick<PlanFurniture, 'x_mm' | 'y_mm' | 'rotation_deg' | 'elevation_mm' | 'size' | 'part_spec'>,
): PartPlanBox[] {
  const spec = f.part_spec;
  if (!spec) return [];
  const hw = f.size.width_mm / 2;
  const hd = f.size.depth_mm / 2;
  const out: PartPlanBox[] = [];
  for (const p of spec.parts) {
    const b = partBoxMm(p);
    if (!b) continue;
    out.push({
      part_id: p.id,
      polygon: localRectToPolygon(f, {
        minX: b.min[0] - hw,
        maxX: b.max[0] - hw,
        minY: b.min[1] - hd,
        maxY: b.max[1] - hd,
      }),
      z0: f.elevation_mm + b.min[2],
      z1: f.elevation_mm + b.max[2],
      size: [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]],
    });
  }
  return out;
}
