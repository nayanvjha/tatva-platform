import type { PlanScene } from '@tatva/contracts';
import type { Point } from '../geometry';
import { project, type Face } from '../view3d';
import { analysePlan, type PlanAnalysis } from './analyse';
import { wallBoxes, type Box3 } from './outputs';

/**
 * DS-041 item 8, run by BF-151 (D-DS-041a, REVIEW): the phone app's simple 3D view of a whole home
 * plan. Pure: an isometric massing view built from the same wall pieces as the web's PS-1 boxes
 * (`wallBoxes`, with sills, lintels and window glass) and the traced room floors, drawn with the
 * room designer's projection (`view3d.ts` `project`) and painter's ordering, turnable by quarter
 * turns. No light, texture or shadow: it is a massing view for a phone, not a render.
 *
 * The phone draws every face as one SVG polygon, so the count is capped (`PLAN_ISO_FACE_CAP`, an
 * estimate to be adjusted only from the founder's phone walk). A plan over the cap gives no faces
 * and `over_cap: true`, and the app shows the "too large" message instead.
 */

/** Most faces the phone draws (estimate, DS-041 item 9; adjust only from the phone walk). */
export const PLAN_ISO_FACE_CAP = 3_000;

/** Faces per wall piece: four sides and a top. */
const FACES_PER_BOX = 5;

/** Massing colours (the room designer's defaults in `view3d.ts`, plus window glass). */
export const PLAN_ISO_FILLS = {
  floor: '#E9E3D7',
  wall: '#F2ECDF',
  glass: '#BFD7E0',
} as const;

export interface PlanIsoResult {
  /** Back to front: draw in this order. Empty when over the cap or when there is nothing to draw. */
  faces: Face[];
  /** Faces the plan needs (counted before any is built). */
  count: number;
  over_cap: boolean;
}

/** The four plan corners of one wall piece, in plan millimetres. */
function boxCorners(b: Box3): Point[] {
  const ux = Math.cos(b.angle);
  const uy = Math.sin(b.angle);
  const hl = b.length / 2;
  const ht = b.thickness / 2;
  return [
    { x: b.cx - ux * hl + uy * ht, y: b.cy - uy * hl - ux * ht },
    { x: b.cx + ux * hl + uy * ht, y: b.cy + uy * hl - ux * ht },
    { x: b.cx + ux * hl - uy * ht, y: b.cy + uy * hl + ux * ht },
    { x: b.cx - ux * hl - uy * ht, y: b.cy - uy * hl + ux * ht },
  ];
}

/** How many faces `planIsometricFaces` would draw for this level, without building any. */
export function planIsoFaceCount(
  plan: PlanScene,
  levelId?: string | null,
  analysis?: PlanAnalysis,
): number {
  const an = analysis ?? analysePlan(plan, levelId);
  const floors = an.rooms.filter((r) => r.polygon && r.polygon.length >= 3).length;
  return floors + wallBoxes(plan, an, levelId).length * FACES_PER_BOX;
}

/**
 * The isometric faces of one level of a plan, turned by `turn` quarter turns. Floors first (they
 * sit under every wall), then each wall piece from the back of the view to the front, each with
 * its far sides first and its top last.
 */
export function planIsometricFaces(
  plan: PlanScene,
  turn = 0,
  levelId?: string | null,
  cap: number = PLAN_ISO_FACE_CAP,
): PlanIsoResult {
  const an = analysePlan(plan, levelId);
  const boxes = wallBoxes(plan, an, levelId);
  const floors = an.rooms.filter(
    (r): r is typeof r & { polygon: Point[] } => !!r.polygon && r.polygon.length >= 3,
  );
  const count = floors.length + boxes.length * FACES_PER_BOX;
  if (count > cap) return { faces: [], count, over_cap: true };
  if (count === 0) return { faces: [], count, over_cap: false };

  const corners = boxes.map(boxCorners);
  const all = [...corners.flat(), ...floors.flatMap((r) => r.polygon)];
  const minX = Math.min(...all.map((p) => p.x));
  const minY = Math.min(...all.map((p) => p.y));
  const W = Math.max(...all.map((p) => p.x)) - minX;
  const D = Math.max(...all.map((p) => p.y)) - minY;
  const q = ((turn % 4) + 4) % 4;
  const pr = (p: Point, z: number) => project({ x: p.x - minX, y: p.y - minY, z }, W, D, q);
  const depth = (p: Point) => pr(p, 0).y;

  const faces: Face[] = [];
  const floorOrder = floors
    .map((r) => ({ r, key: Math.max(...r.polygon.map(depth)) }))
    .sort((a, b) => a.key - b.key);
  for (const { r } of floorOrder)
    faces.push({
      object_id: r.room.id,
      points: r.polygon.map((p) => pr(p, 0)),
      fill: PLAN_ISO_FILLS.floor,
      shade: 0,
    });

  const order = boxes
    .map((b, i) => ({ b, poly: corners[i]!, key: Math.max(...corners[i]!.map(depth)) }))
    .sort((a, b) => a.key - b.key);
  for (const { b, poly } of order) {
    const z0 = b.cz - b.height / 2;
    const z1 = b.cz + b.height / 2;
    const fill = b.kind === 'glass' ? PLAN_ISO_FILLS.glass : PLAN_ISO_FILLS.wall;
    const sides = poly
      .map((a, i) => [a, poly[(i + 1) % poly.length]!] as const)
      .sort(
        (s, t) =>
          depth({ x: (s[0].x + s[1].x) / 2, y: (s[0].y + s[1].y) / 2 }) -
          depth({ x: (t[0].x + t[1].x) / 2, y: (t[0].y + t[1].y) / 2 }),
      );
    for (const [a, c] of sides)
      faces.push({
        object_id: b.wall_id,
        points: [pr(a, z0), pr(c, z0), pr(c, z1), pr(a, z1)],
        fill,
        shade: Math.abs(a.x - c.x) > Math.abs(a.y - c.y) ? 0.18 : 0.3,
      });
    faces.push({ object_id: b.wall_id, points: poly.map((p) => pr(p, z1)), fill, shade: 0 });
  }
  return { faces, count, over_cap: false };
}
