import type { PlanScene } from '@tatva/contracts';
import {
  floorOutline,
  kitchenLayoutCandidates,
  kitchenModuleFootprints,
  kitchenModuleGrid,
  type KitchenModuleKind,
  type KitchenLayoutKind,
  type PlanAnalysis,
  wetClusters,
  type WorkPoint,
} from '@tatva/design';

/**
 * DS-052: what the "Wet areas" overlay draws on the 2D canvas. Computed from the engine's own
 * geometry on every render and never stored: wet rooms (tinted), the walls they share (the
 * likely service walls) and, when a kitchen layout card is picked, that layout's counter runs and
 * work points. Layout guidance only.
 */

type Pt = { x: number; y: number };

export interface WetDrawing {
  rooms: { id: string; poly: Pt[] }[];
  walls: { id: string; a: Pt; b: Pt }[];
  kitchen: {
    kind: KitchenLayoutKind;
    runs: Pt[][];
    points: WorkPoint[];
    /** IE-M1g: the base-module footprints of the picked layout (empty when the grid is refused). */
    modules: { kind: KitchenModuleKind; poly: Pt[] }[];
  } | null;
}

export interface KitchenPick {
  roomId: string;
  kind: KitchenLayoutKind;
}

export function wetDrawing(
  plan: PlanScene,
  analysis: PlanAnalysis,
  show: boolean,
  pick: KitchenPick | null,
): WetDrawing | null {
  let kitchen: WetDrawing['kitchen'] = null;
  if (pick) {
    const c = kitchenLayoutCandidates(plan, analysis, pick.roomId).candidates.find(
      (x) => x.kind === pick.kind && x.fits,
    );
    if (c)
      kitchen = {
        kind: c.kind,
        runs: c.runs.map((r) => r.poly),
        points: c.points,
        modules: kitchenModuleFootprints(c, kitchenModuleGrid(c)).map((m) => ({
          kind: m.kind,
          poly: m.poly,
        })),
      };
  }
  if (!show && !kitchen) return null;
  if (!show) return { rooms: [], walls: [], kitchen };
  const c = wetClusters(plan, analysis);
  const walls = [...new Set(c.shared.map((s) => s.wall_id))].flatMap((id) => {
    const w = analysis.walls.get(id);
    return w ? [{ id, a: w.a, b: w.b }] : [];
  });
  return {
    rooms: c.rooms.map((g) => ({ id: g.room.id, poly: floorOutline(g) })),
    walls,
    kitchen,
  };
}

export const WORK_POINT_LABEL: Record<WorkPoint['kind'], string> = {
  sink: 'Sink',
  hob: 'Hob',
  fridge: 'Fridge',
};
