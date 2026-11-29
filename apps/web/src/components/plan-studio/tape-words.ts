import type { MeasurementState } from '@tatva/contracts';
import {
  clearBetweenWalls,
  type PlanAnalysis,
  shapeAreaMm2,
  WALL_CLEAR_WORDS,
  weakestWallState,
} from '@tatva/design';
import { area, lenBoth, STATE_LABEL } from './format';

type Pt = { x: number; y: number };

/**
 * G-22 (`features.plan_tape_measure`): the tape measure extras in words. Two points on two parallel
 * walls give the clear distance between their faces; three or more points give the area of the
 * shape they draw, closed back to the first point. Every line says how sure the plan's walls are.
 */
export const TAPE_EXTRAS_HINT =
  'Click on two parallel walls for the clear distance between them. Shift-click round a shape for its area.';

const SURE: Record<MeasurementState, string> = {
  estimated: 'measured on the plan. Check on site before anything is made.',
  calibrated: 'measured on a scaled plan. Check on site before anything is made.',
  site_verified: 'from walls verified on site.',
};

/** "Estimated: measured on the plan. ..." for the weakest wall state of the plan. */
export function tapePrecision(an: Pick<PlanAnalysis, 'walls'>): string {
  const s = weakestWallState(an);
  return `${STATE_LABEL[s]}: ${SURE[s]}`;
}

export interface TapeExtras {
  /** The clear distance line, or why two walls could not be measured (null: not on two walls). */
  clear: string | null;
  /** The area line for three or more points. */
  area: string | null;
  precision: string;
}

export function tapeExtras(an: Pick<PlanAnalysis, 'walls'>, points: readonly Pt[]): TapeExtras {
  let clear: string | null = null;
  if (points.length === 2) {
    const r = clearBetweenWalls(an, points[0]!, points[1]!);
    if (r.ok) clear = `Clear between the walls, face to face: ${lenBoth(r.clear_mm)}`;
    else if (r.reason !== 'no_wall') clear = WALL_CLEAR_WORDS[r.reason];
  }
  const a = points.length >= 3 ? shapeAreaMm2(points) : null;
  return {
    clear,
    area:
      a === null
        ? null
        : `Area of the shape: ${area(a, 'metric')} (${area(a, 'imperial')}), closed back to the first point`,
    precision: tapePrecision(an),
  };
}
