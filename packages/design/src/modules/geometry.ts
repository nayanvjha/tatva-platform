import type { PlanCabinetModule, PlanCabinetRun } from '@tatva/contracts';
import type { Point } from '../geometry';
import type { PlanAnalysis, WallGeom } from '../plan/analyse';
import { moduleSize } from './library';

/**
 * Scenario 2 W3.03: where a stored cabinet run stands. A run is attached to a wall face (TATVA-
 * ROADMAP/02 section 4.2): the wall's a to b line moved half the wall's thickness to the run's
 * side, from `start_mm` along the wall. Resolved through the plan analysis on every read; a wall
 * that is gone (or on another level) gives null, and the run becomes an orphan finding.
 */

export interface RunAxis {
  wall: WallGeom;
  /** The face point at `start_mm`. */
  o: Point;
  dir: Point;
  /** Into the room, away from the wall. */
  inward: Point;
}

export function runAxis(run: PlanCabinetRun, analysis: PlanAnalysis): RunAxis | null {
  const wall = analysis.walls.get(run.wall_id);
  if (!wall) return null;
  const { dir } = wall;
  const inward = run.side === 'left' ? { x: -dir.y, y: dir.x } : { x: dir.y, y: -dir.x };
  const h = wall.wall.thickness_mm / 2;
  return {
    wall,
    o: {
      x: wall.a.x + dir.x * run.start_mm + inward.x * h,
      y: wall.a.y + dir.y * run.start_mm + inward.y * h,
    },
    dir,
    inward,
  };
}

export const alongRun = (ax: RunAxis, t: number, n: number): Point => ({
  x: ax.o.x + ax.dir.x * t + ax.inward.x * n,
  y: ax.o.y + ax.dir.y * t + ax.inward.y * n,
});

export interface PlacedModule {
  module: PlanCabinetModule;
  run: PlanCabinetRun;
  index: number;
  /** Along the run from its start (mm). */
  start_mm: number;
  end_mm: number;
  height_mm: number;
  depth_mm: number;
  bottom_mm: number;
  /** Plan footprint (wall face first, then the front); empty for an orphan run. */
  poly: Point[];
}

/** Every module of a run at its place along the run (positions are the sums of the widths). */
export function placeModules(run: PlanCabinetRun, ax: RunAxis | null): PlacedModule[] {
  let t = 0;
  return run.modules.map((module, index) => {
    const size = moduleSize(module.kind, run.tier, run);
    const s = t;
    t += module.width_mm;
    return {
      module,
      run,
      index,
      start_mm: s,
      end_mm: t,
      ...size,
      poly: ax
        ? [
            alongRun(ax, s, 0),
            alongRun(ax, t, 0),
            alongRun(ax, t, size.depth_mm),
            alongRun(ax, s, size.depth_mm),
          ]
        : [],
    };
  });
}

/**
 * The plan footprints of every module on one level, for the 2D canvas: floor units as filled
 * rectangles, wall units as outlines. An orphan run draws nothing (its finding says why).
 */
export function cabinetFootprints(
  runs: readonly PlanCabinetRun[],
  analysis: PlanAnalysis,
  levelId: string,
): {
  run_id: string;
  module_id: string;
  kind: PlanCabinetModule['kind'];
  tier: PlanCabinetRun['tier'];
  width_mm: number;
  poly: Point[];
}[] {
  return runs
    .filter((r) => r.level_id === levelId)
    .flatMap((run) => {
      const ax = runAxis(run, analysis);
      if (!ax) return [];
      return placeModules(run, ax)
        .filter((p) => p.module.kind !== 'open' && p.poly.length === 4)
        .map((p) => ({
          run_id: run.id,
          module_id: p.module.id,
          kind: p.module.kind,
          tier: run.tier,
          width_mm: p.module.width_mm,
          poly: p.poly,
        }));
    });
}
