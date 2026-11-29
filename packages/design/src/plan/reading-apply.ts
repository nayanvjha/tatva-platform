import type { PlanScene } from '@tatva/contracts';
import { applyPlanCommand, type PlanCommand } from './commands';
import { roomTypeHint, type PlanReading } from './reading';

/**
 * G-21: a reading in millimetres placed into a plan. Walls go in with provenance `extracted` and their
 * confidence (the plan contract's own fields, so `plan-2` is unchanged); doors and windows follow on
 * the walls they were found on; rooms the walls close get a name and type from a room word written
 * inside them. Pieces the plan refuses (too short, off the sheet) are skipped and counted, never
 * forced. The drawing is moved so its top-left corner sits `margin_mm` from the origin.
 */
export interface ApplyReadingResult {
  plan: PlanScene;
  walls: number;
  openings: number;
  named: number;
  skipped: number;
}

export function applyPlanReading(
  base: PlanScene,
  reading: PlanReading,
  o: { levelId?: string; margin_mm?: number } = {},
): ApplyReadingResult {
  const margin = o.margin_mm ?? 1000;
  const xs = reading.walls.flatMap((w) => [w.a.x, w.b.x]);
  const ys = reading.walls.flatMap((w) => [w.a.y, w.b.y]);
  const dx = xs.length ? margin - Math.min(...xs) : 0;
  const dy = ys.length ? margin - Math.min(...ys) : 0;
  const at = (p: { x: number; y: number }) => ({
    x: Math.round(p.x + dx),
    y: Math.round(p.y + dy),
  });
  const level = o.levelId ? { level_id: o.levelId } : {};

  let plan = base;
  let walls = 0;
  let skipped = 0;
  const outer = edgeTest(reading);
  for (const w of reading.walls) {
    const cmd: PlanCommand = {
      type: 'add_wall',
      a: at(w.a),
      b: at(w.b),
      thickness_mm: Math.max(75, Math.min(450, Math.round(w.thickness / 5) * 5)),
      kind: outer(w) ? 'exterior' : 'interior',
      source: 'extracted',
      confidence: w.confidence,
      snap_mm: Math.max(20, Math.round(w.thickness)),
      ...level,
    };
    try {
      plan = applyPlanCommand(plan, cmd);
      walls++;
    } catch {
      skipped++;
    }
  }

  let openings = 0;
  for (const op of reading.openings) {
    const rw = reading.walls[op.wall];
    if (!rw) continue;
    const L = Math.hypot(rw.b.x - rw.a.x, rw.b.y - rw.a.y);
    const c = at({
      x: rw.a.x + ((rw.b.x - rw.a.x) * op.offset) / L,
      y: rw.a.y + ((rw.b.y - rw.a.y) * op.offset) / L,
    });
    const hit = nearestWall(plan, c);
    if (!hit || op.width < 300) continue;
    try {
      plan = applyPlanCommand(plan, {
        type: 'add_opening',
        opening: {
          wall_id: hit.id,
          kind: op.kind,
          offset_mm: Math.max(0, Math.round(hit.offset)),
          width_mm: Math.min(6000, Math.round(op.width)),
          height_mm: op.kind === 'window' ? 1200 : 2100,
          sill_mm: op.kind === 'window' ? 900 : 0,
          swing: op.kind === 'door' ? 'left' : 'none',
          side: 1,
          source: 'extracted',
        },
      });
      openings++;
    } catch {
      skipped++;
    }
  }

  let named = 0;
  for (const label of reading.labels) {
    const type = roomTypeHint(label.text);
    if (!type) continue;
    const p = at(label.at);
    const room = plan.rooms
      .filter((r) => !o.levelId || r.level_id === o.levelId)
      .map((r) => ({ r, d: Math.hypot(r.anchor.x_mm - p.x, r.anchor.y_mm - p.y) }))
      .sort((a, b) => a.d - b.d)[0];
    if (!room || room.d > 3000) continue;
    try {
      plan = applyPlanCommand(plan, {
        type: 'update_room',
        id: room.r.id,
        name: label.text.slice(0, 40),
        room_type: type,
      });
      named++;
    } catch {
      /* a name the plan refuses: kept as it was */
    }
  }
  return { plan, walls, openings, named, skipped };
}

/** Walls on the outer edge of everything read are taken as outer walls (as the wall finder does). */
function edgeTest(reading: PlanReading) {
  const xs = reading.walls.flatMap((w) => [w.a.x, w.b.x]);
  const ys = reading.walls.flatMap((w) => [w.a.y, w.b.y]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return (w: PlanReading['walls'][number]) => {
    const tol = w.thickness * 1.5;
    const vertical = Math.abs(w.a.x - w.b.x) < Math.abs(w.a.y - w.b.y);
    return vertical
      ? Math.abs(w.a.x - x0) < tol || Math.abs(w.a.x - x1) < tol
      : Math.abs(w.a.y - y0) < tol || Math.abs(w.a.y - y1) < tol;
  };
}

function nearestWall(
  plan: PlanScene,
  p: { x: number; y: number },
): { id: string; offset: number } | null {
  const node = new Map(plan.nodes.map((n) => [n.id, n]));
  let best: { id: string; offset: number; d: number } | null = null;
  for (const w of plan.walls) {
    const a = node.get(w.a);
    const b = node.get(w.b);
    if (!a || !b) continue;
    const L = Math.hypot(b.x_mm - a.x_mm, b.y_mm - a.y_mm);
    if (!L) continue;
    const ux = (b.x_mm - a.x_mm) / L;
    const uy = (b.y_mm - a.y_mm) / L;
    const t = (p.x - a.x_mm) * ux + (p.y - a.y_mm) * uy;
    if (t < 0 || t > L) continue;
    const d = Math.abs(-uy * (p.x - a.x_mm) + ux * (p.y - a.y_mm));
    if (d > w.thickness_mm) continue;
    if (!best || d < best.d) best = { id: w.id, offset: t, d };
  }
  return best ? { id: best.id, offset: best.offset } : null;
}
