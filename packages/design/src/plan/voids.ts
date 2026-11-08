import type { PlanFinding, PlanScene, PlanSource, PlanVoid, PlanVoidKind } from '@tatva/contracts';
import type { Point } from '../geometry';
import { pointInPolygon } from '../geometry';
import { analysePlan, type PlanAnalysis } from './analyse';
import { PlanCommandError } from './errors';
import { nextPlanId, planLevel, provenance } from './model';
import { polygonOverlapArea, ringArea } from './offset';

/**
 * Voids (DS-015 sub-task 6): openings in a level's floor. A stair's opening is made and kept by
 * the stair commands (`stairs.ts`); these commands are for double-height spaces, shafts,
 * courtyards and cut-outs drawn by the person. A void inside a room takes its area out of that
 * room's floor and carpet area (`analysePlan`, `void_area_mm2`).
 */

export type VoidCommand =
  | {
      type: 'add_void';
      level_id: string;
      outline: { x_mm: number; y_mm: number }[];
      kind?: Exclude<PlanVoidKind, 'stair_well'>;
      source?: PlanSource;
      id?: string;
    }
  | { type: 'update_void'; id: string; outline: { x_mm: number; y_mm: number }[] }
  | { type: 'remove_void'; id: string };

/** Vertex bounds, as the contract (`PlanVoid.outline`). */
export const VOID_VERTICES = [3, 64] as const;
/** The smallest void the commands accept: 100 mm by 100 mm (Tatva assumption, D-DS-136). */
export const VOID_MIN_AREA_MM2 = 10_000;

const r = Math.round;

function checkOutline(outline: { x_mm: number; y_mm: number }[]) {
  if (outline.length < VOID_VERTICES[0] || outline.length > VOID_VERTICES[1])
    throw new PlanCommandError('An opening needs 3 to 64 corners.');
  if (outline.some((p) => !Number.isFinite(p.x_mm) || !Number.isFinite(p.y_mm)))
    throw new PlanCommandError('An opening corner is not a number.');
  const area = Math.abs(ringArea(outline.map((p) => ({ x: p.x_mm, y: p.y_mm }))));
  if (area < VOID_MIN_AREA_MM2)
    throw new PlanCommandError('An opening must be at least 100 mm by 100 mm.');
}

export function applyVoidCommand(plan: PlanScene, c: VoidCommand): PlanScene {
  switch (c.type) {
    case 'add_void': {
      let level_id: string;
      try {
        level_id = planLevel(plan, c.level_id).id;
      } catch {
        throw new PlanCommandError(`No level ${c.level_id}.`);
      }
      if (plan.voids.length >= 24) throw new PlanCommandError('A plan can hold up to 24 openings.');
      checkOutline(c.outline);
      const outline = c.outline.map((p) => ({ x_mm: r(p.x_mm), y_mm: r(p.y_mm) }));
      const xs = outline.map((p) => p.x_mm);
      const ys = outline.map((p) => p.y_mm);
      const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
      const v: PlanVoid = {
        id: c.id ?? nextPlanId(plan, 'void'),
        level_id,
        kind: c.kind ?? 'double_height',
        outline,
        stair_id: null,
        provenance: provenance(c.source === 'site_verified' ? 'user' : (c.source ?? 'user'), span),
      };
      return { ...plan, voids: [...plan.voids, v] };
    }
    case 'update_void': {
      const v = plan.voids.find((x) => x.id === c.id);
      if (!v) throw new PlanCommandError(`No opening ${c.id}.`);
      if (v.stair_id !== null)
        throw new PlanCommandError("A stair's opening follows its stair; move the stair instead.");
      checkOutline(c.outline);
      return {
        ...plan,
        voids: plan.voids.map((x) =>
          x.id === c.id
            ? { ...x, outline: c.outline.map((p) => ({ x_mm: r(p.x_mm), y_mm: r(p.y_mm) })) }
            : x,
        ),
      };
    }
    case 'remove_void': {
      const v = plan.voids.find((x) => x.id === c.id);
      if (!v) throw new PlanCommandError(`No opening ${c.id}.`);
      if (v.stair_id !== null)
        throw new PlanCommandError("A stair's opening goes when its stair is removed.");
      return { ...plan, voids: plan.voids.filter((x) => x.id !== c.id) };
    }
  }
}

export const voidPolygon = (v: Pick<PlanVoid, 'outline'>): Point[] =>
  v.outline.map((p) => ({ x: p.x_mm, y: p.y_mm }));

/** Voids on one level. */
export const levelVoids = (plan: Pick<PlanScene, 'voids'>, levelId: string) =>
  plan.voids.filter((v) => v.level_id === levelId);

/**
 * PL-VOID-02 (warning): an opening that crosses a room's walls (part of it over a room's floor and
 * part outside that room); an opening wholly inside one room is part of that room (D-DS-136).
 * PL-VOID-03 (warning): an opening outside the level's outer walls. Both name the void's level.
 */
export function voidFindings(
  plan: PlanScene,
  levelId: string,
  analysis?: PlanAnalysis,
): PlanFinding[] {
  const voids = levelVoids(plan, levelId);
  if (!voids.length) return [];
  const an = analysis ?? analysePlan(plan, levelId);
  const out: PlanFinding[] = [];
  for (const v of voids) {
    const poly = voidPolygon(v);
    const area = Math.abs(ringArea(poly));
    const slack = Math.max(1, area * 0.001);
    if (an.outlines.length > 0) {
      const inside = an.outlines.some((o) => polygonOverlapArea(o.polygon, poly) >= area - slack);
      if (!inside)
        out.push({
          rule_id: 'PL-VOID-03',
          severity: 'warning',
          basis: 'geometric',
          message: 'This floor opening is not inside the outer walls of its floor.',
          element_ids: [v.id],
          source: null,
          level_id: levelId,
        });
    }
    for (const g of an.rooms) {
      const floor = g.inner_polygon.length >= 3 ? g.inner_polygon : g.polygon;
      if (!floor) continue;
      const overlap = polygonOverlapArea(floor, poly);
      if (overlap > slack && overlap < area - slack)
        out.push({
          rule_id: 'PL-VOID-02',
          severity: 'warning',
          basis: 'geometric',
          message: `A floor opening crosses the walls of ${g.room.name}.`,
          element_ids: [v.id, g.room.id],
          source: null,
          level_id: levelId,
        });
    }
  }
  return out;
}

/** True when the point is inside any void on the level (for picking on the canvas). */
export function voidAt(plan: PlanScene, levelId: string, p: Point): PlanVoid | null {
  for (const v of levelVoids(plan, levelId)) if (pointInPolygon(p, voidPolygon(v))) return v;
  return null;
}
