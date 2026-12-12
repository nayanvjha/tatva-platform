import type { PlanFurniture, PlanScene } from '@tatva/contracts';
import {
  analysePlan,
  FURNITURE_RESIZE_MAX_MM,
  FURNITURE_RESIZE_MIN_MM,
  furnitureFootprint,
  isFixedSize,
  type PlanCommand,
} from '@tatva/design';

/**
 * AHS-P05.3 (doc 23 sections 4.3 and 4.4): what a 3D gizmo release means as plan commands. Pure
 * functions, no three.js, so the mapping is tested without WebGL. The plan's axes: x to the right,
 * y down the sheet, millimetres. The 3D scene puts plan x on scene x and plan y on scene z
 * (`View3D`: "plan y becomes scene z"), so a gizmo move of (sx, sz) metres is (sx, sz) * 1000 mm.
 * A turn about the scene's vertical axis by `yaw` radians is a plan turn of minus `yaw` (the model
 * placement uses `rotation_y = -rotation_deg`, `furniture/models.ts`).
 */

/** The three gizmo actions. `select` shows no handles. */
export type GizmoMode = 'select' | 'move' | 'turn' | 'size';

/**
 * Snapping steps in millimetres (doc 23 section 4.3, proposals): 10 in Professional, 50 in Simple
 * (the phone nudge is 50, `FURNITURE_SNAP_MM`).
 */
export const SNAP_STEP_MM = { advanced: 10, simple: 50 } as const;

/**
 * How close a piece's side must come to a wall face or another piece's side to snap onto it (mm).
 * A Tatva choice (an estimate), not a standard: about a hand's width.
 */
export const SNAP_FACE_MM = 100;

/** An axis-aligned box on the plan (mm). */
export interface PlanRect {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/**
 * A face a piece can snap to: a line at `at` across the plan axis `axis` (an `x` face is a line of
 * constant x), running from `from` to `to` along the other axis. `kind` says what it belongs to.
 */
export interface SnapFace {
  axis: 'x' | 'y';
  at: number;
  from: number;
  to: number;
  kind: 'wall' | 'piece';
}

export function rectOf(points: readonly { x: number; y: number }[]): PlanRect {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
  };
}

/** The piece's footprint box on the plan. */
export const pieceRect = (f: PlanFurniture): PlanRect => rectOf(furnitureFootprint(f));

/**
 * The faces a piece can snap to on its floor: the inside faces of the room walls that run along
 * the plan axes, and the sides of every other piece on the same floor.
 */
export function snapFaces(plan: PlanScene, pieceId: string): SnapFace[] {
  const f = plan.furniture.find((x) => x.id === pieceId);
  if (!f) return [];
  const faces: SnapFace[] = [];
  const an = analysePlan(plan, f.level_id);
  for (const r of an.rooms) {
    const poly = r.inner_polygon.length >= 3 ? r.inner_polygon : (r.polygon ?? []);
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i]!;
      const b = poly[(i + 1) % poly.length]!;
      if (Math.abs(a.x - b.x) < 1)
        faces.push({
          axis: 'x',
          at: a.x,
          from: Math.min(a.y, b.y),
          to: Math.max(a.y, b.y),
          kind: 'wall',
        });
      else if (Math.abs(a.y - b.y) < 1)
        faces.push({
          axis: 'y',
          at: a.y,
          from: Math.min(a.x, b.x),
          to: Math.max(a.x, b.x),
          kind: 'wall',
        });
    }
  }
  for (const o of plan.furniture) {
    if (o.id === pieceId || o.level_id !== f.level_id) continue;
    const r = pieceRect(o);
    faces.push(
      { axis: 'x', at: r.minX, from: r.minY, to: r.maxY, kind: 'piece' },
      { axis: 'x', at: r.maxX, from: r.minY, to: r.maxY, kind: 'piece' },
      { axis: 'y', at: r.minY, from: r.minX, to: r.maxX, kind: 'piece' },
      { axis: 'y', at: r.maxY, from: r.minX, to: r.maxX, kind: 'piece' },
    );
  }
  return faces;
}

export interface SnapInput {
  /** The piece's footprint before the move. */
  rect: PlanRect;
  /** The raw move from the drag (mm, plan axes). */
  dx: number;
  dy: number;
  faces: readonly SnapFace[];
  step: number;
  /** False while Alt is held: whole millimetres only. */
  snap: boolean;
  /** Keep the move on one plan axis (G then X or Y, or a single-axis handle). */
  axis?: 'x' | 'y' | null;
}

export interface SnapResult {
  dx: number;
  dy: number;
  /** What the piece snapped onto, if anything (for the words under the toolbar). */
  to: 'wall' | 'piece' | null;
}

function snapAxis(
  d: number,
  lo: number,
  hi: number,
  across: [number, number],
  faces: readonly SnapFace[],
  axis: 'x' | 'y',
  step: number,
): { d: number; to: 'wall' | 'piece' | null } {
  let best: { d: number; gap: number; kind: 'wall' | 'piece' } | null = null;
  for (const f of faces) {
    if (f.axis !== axis) continue;
    // The face must run beside the piece (overlap along the other axis).
    if (f.to < across[0] || f.from > across[1]) continue;
    for (const edge of [lo + d, hi + d]) {
      const gap = Math.abs(f.at - edge);
      if (gap <= SNAP_FACE_MM && (!best || gap < best.gap))
        best = { d: d + (f.at - edge), gap, kind: f.kind };
    }
  }
  if (best) return { d: Math.round(best.d), to: best.kind };
  return { d: Math.round(d / step) * step, to: null };
}

/**
 * The move a release applies: onto a wall face or another piece's side within `SNAP_FACE_MM`,
 * else to the grid step; whole millimetres with snapping off. An axis lock zeroes the other axis.
 */
export function snapMove(i: SnapInput): SnapResult {
  let dx = i.axis === 'y' ? 0 : i.dx;
  let dy = i.axis === 'x' ? 0 : i.dy;
  if (!i.snap) return { dx: Math.round(dx), dy: Math.round(dy), to: null };
  const sx = snapAxis(
    dx,
    i.rect.minX,
    i.rect.maxX,
    [i.rect.minY + dy, i.rect.maxY + dy],
    i.faces,
    'x',
    i.step,
  );
  dx = i.axis === 'y' ? 0 : sx.d;
  const sy = snapAxis(
    dy,
    i.rect.minY,
    i.rect.maxY,
    [i.rect.minX + dx, i.rect.maxX + dx],
    i.faces,
    'y',
    i.step,
  );
  dy = i.axis === 'x' ? 0 : sy.d;
  const to = (i.axis !== 'y' ? sx.to : null) ?? (i.axis !== 'x' ? sy.to : null);
  // `+ 0` turns a negative zero into zero, so a command never carries -0.
  return { dx: dx + 0, dy: dy + 0, to };
}

/** Scene metres (x, z) to a plan move in mm (x, y). */
export const sceneToPlan = (sx: number, sz: number) => ({ dx: sx * 1000, dy: sz * 1000 });

/** A plan move in mm to scene metres (x, z). */
export const planToScene = (dx: number, dy: number) => ({ sx: dx / 1000, sz: dy / 1000 });

/** The move as a command, or null when it moves nothing. */
export function moveCommand(id: string, dx: number, dy: number): PlanCommand | null {
  const x = Math.round(dx) + 0;
  const y = Math.round(dy) + 0;
  if (x === 0 && y === 0) return null;
  return { type: 'move_furniture', id, by: { dx_mm: x, dy_mm: y } };
}

/** Quarter turns (clockwise on the plan) for a scene yaw in radians (counterclockwise from above). */
export function quarterTurnsOfYaw(yaw: number): number {
  return Math.round(-yaw / (Math.PI / 2)) + 0;
}

/** The turn as a command, or null when it ends where it started. */
export function turnCommand(f: PlanFurniture, quarters: number): PlanCommand | null {
  const q = ((Math.round(quarters) % 4) + 4) % 4;
  if (q === 0) return null;
  const to = (((f.rotation_deg + q * 90) % 360) + 360) % 360;
  return { type: 'rotate_furniture', id: f.id, rotation_deg: to as 0 | 90 | 180 | 270 };
}

/**
 * Which plan axis (scene x or scene z) the piece's width runs along. A quarter or three-quarter
 * turn puts the width along plan y.
 */
export const widthAlongY = (f: PlanFurniture) =>
  ((Math.round(f.rotation_deg / 90) % 2) + 2) % 2 === 1;

/** Why a piece cannot be sized with the handles, or null when it can. */
export function sizeRefusal(f: PlanFurniture): string | null {
  if (f.part_spec) return 'This piece is made of parts. Change its sizes in Details.';
  if (isFixedSize(f)) return 'This piece keeps its listed or measured size.';
  return null;
}

/** A width or depth on the step, inside the resize range. */
export function snapSize(mm: number, step: number, snap: boolean): number {
  const v = snap ? Math.round(mm / step) * step : Math.round(mm);
  return Math.max(FURNITURE_RESIZE_MIN_MM, Math.min(FURNITURE_RESIZE_MAX_MM, v));
}

/**
 * The size a scale drag gives: the scene x and z factors mapped onto the piece's own width and
 * depth (swapped for a quarter turn), snapped and kept in range.
 */
export function sizeOfScale(
  f: PlanFurniture,
  scaleX: number,
  scaleZ: number,
  step: number,
  snap: boolean,
): { width_mm: number; depth_mm: number } {
  const [fw, fd] = widthAlongY(f) ? [scaleZ, scaleX] : [scaleX, scaleZ];
  return {
    width_mm: snapSize(f.size.width_mm * fw, step, snap),
    depth_mm: snapSize(f.size.depth_mm * fd, step, snap),
  };
}

/** The scene x and z factors that show a size (the inverse of `sizeOfScale`). */
export function scaleOfSize(
  f: PlanFurniture,
  size: { width_mm: number; depth_mm: number },
): { sx: number; sz: number } {
  const w = size.width_mm / f.size.width_mm;
  const d = size.depth_mm / f.size.depth_mm;
  return widthAlongY(f) ? { sx: d, sz: w } : { sx: w, sz: d };
}

/** The size as a command, or null when unchanged. */
export function sizeCommand(
  f: PlanFurniture,
  size: { width_mm: number; depth_mm: number },
): PlanCommand | null {
  if (size.width_mm === f.size.width_mm && size.depth_mm === f.size.depth_mm) return null;
  return { type: 'resize_furniture', id: f.id, ...size };
}

/** Why the selected piece shows no handles, or null when it may be moved. */
export function gizmoRefusal(f: PlanFurniture | undefined): string | null {
  if (!f) return null;
  if (f.locked) return `${f.item.label} is locked. Unlock it to move it.`;
  return null;
}

/**
 * Typed values (Blender pattern, doc 23 section 4.3): during G (move) or E (turn), digits, a minus
 * sign and Backspace build a whole number; Enter applies it. Returns the next text, or null for a
 * key that is not part of a number.
 */
export function typedNext(text: string, key: string): string | null {
  if (/^[0-9]$/.test(key)) return text.length >= 6 ? text : text + key;
  if (key === '-') return text.startsWith('-') ? text.slice(1) : `-${text}`;
  if (key === 'Backspace') return text.slice(0, -1);
  return null;
}

/** The typed number, or null when there is none yet. */
export function typedValue(text: string): number | null {
  if (!/^-?[0-9]+$/.test(text)) return null;
  return Number(text) + 0;
}

/** A typed move along one plan axis (mm). */
export function typedMove(id: string, axis: 'x' | 'y', mm: number): PlanCommand | null {
  return axis === 'x' ? moveCommand(id, mm, 0) : moveCommand(id, 0, mm);
}

/** A typed turn in degrees: quarter turns only, clockwise on the plan for a positive number. */
export function typedTurn(
  f: PlanFurniture,
  degrees: number,
): { cmd: PlanCommand | null } | { refused: string } {
  if (degrees % 90 !== 0)
    return { refused: 'A piece turns in quarter turns only: 90, 180 or 270.' };
  return { cmd: turnCommand(f, degrees / 90) };
}
