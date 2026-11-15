import type { PlanScene } from '@tatva/contracts';
import type { Polygon } from '../../geometry';
import { planLevel } from '../model';
import { furnitureFootprint } from './clearance';

/** One piece as a 3D box: its footprint on the plan and its bottom and top in millimetres. */
export interface FurnitureBox {
  id: string;
  label: string;
  generic: boolean;
  polygon: Polygon;
  z0: number;
  z1: number;
  width_mm: number;
  depth_mm: number;
  height_mm: number;
}

/**
 * BF-090: the furniture on one level as boxes of their true width, depth and height, built from
 * the same plan the 2D view draws (sub-task 13). The 3D view extrudes each footprint.
 */
export function furnitureBoxes(plan: PlanScene, levelId?: string | null): FurnitureBox[] {
  const level = planLevel(plan, levelId).id;
  return plan.furniture
    .filter((f) => f.level_id === level)
    .map((f) => ({
      id: f.id,
      label: f.item.label,
      generic: f.item.kind === 'generic',
      polygon: furnitureFootprint(f),
      z0: f.elevation_mm,
      z1: f.elevation_mm + f.size.height_mm,
      width_mm: f.size.width_mm,
      depth_mm: f.size.depth_mm,
      height_mm: f.size.height_mm,
    }));
}
