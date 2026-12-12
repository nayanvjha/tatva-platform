import type { PlanScene } from '@tatva/contracts';
import type { PlanAnalysis, PresetCamera } from '@tatva/design';

/**
 * AHS-P05.8 (doc 23 section 5.11): a camera that brings what a finding is about into view in 3D,
 * through the editor's existing preset channel (`View3D`'s `preset`). The box is read from the
 * plan as it is (pieces, rooms, walls and doors or windows); the turn is kept, the camera looks
 * down at the box's centre from far enough to see all of it. Null when nothing named is on the
 * floor shown. Plan millimetres map to three's metres as the presets do (x to x, y to z).
 */
const K = 0.001;
/** Pitch (radians) of a framed view: well above the floor, an estimate that reads a room. */
export const FRAME_PITCH = 0.9;
/** Never closer than this (metres), so a small piece is seen with its surroundings. */
export const FRAME_MIN_DISTANCE_M = 3;

export function frameBox(
  plan: PlanScene,
  analysis: PlanAnalysis,
  ids: readonly string[],
): { minX: number; minY: number; maxX: number; maxY: number } | null {
  const xs: number[] = [];
  const ys: number[] = [];
  const add = (x: number, y: number) => {
    xs.push(x);
    ys.push(y);
  };
  const nodes = new Map(plan.nodes.map((n) => [n.id, n]));
  for (const id of ids) {
    const f = plan.furniture.find((p) => p.id === id);
    if (f) {
      const r = Math.hypot(f.size.width_mm, f.size.depth_mm) / 2;
      add(f.x_mm - r, f.y_mm - r);
      add(f.x_mm + r, f.y_mm + r);
      continue;
    }
    const room = analysis.rooms.find((g) => g.room.id === id);
    if (room?.polygon) {
      for (const p of room.polygon) add(p.x, p.y);
      continue;
    }
    const wall = plan.walls.find((w) => w.id === id);
    const opening = wall ? null : plan.openings.find((o) => o.id === id);
    const w = wall ?? (opening ? plan.walls.find((x) => x.id === opening.wall_id) : undefined);
    if (w) {
      const a = nodes.get(w.a);
      const b = nodes.get(w.b);
      if (a && b) {
        add(a.x_mm, a.y_mm);
        add(b.x_mm, b.y_mm);
      }
    }
  }
  if (!xs.length) return null;
  return {
    minX: Math.min(...xs),
    minY: Math.min(...ys),
    maxX: Math.max(...xs),
    maxY: Math.max(...ys),
  };
}

export function frameCamera(
  plan: PlanScene,
  analysis: PlanAnalysis,
  ids: readonly string[],
  yaw: number,
): PresetCamera | null {
  const b = frameBox(plan, analysis, ids);
  if (!b) return null;
  const spanM = Math.max(b.maxX - b.minX, b.maxY - b.minY) * K;
  return {
    kind: 'orbit',
    target: { x: ((b.minX + b.maxX) / 2) * K, y: 0, z: ((b.minY + b.maxY) / 2) * K },
    yaw,
    pitch: FRAME_PITCH,
    distance: Math.max(FRAME_MIN_DISTANCE_M, spanM * 1.8),
    fit: true,
  };
}
