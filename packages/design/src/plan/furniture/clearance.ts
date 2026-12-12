import type { PlanFinding, PlanFurniture, PlanScene } from '@tatva/contracts';
import {
  footprint,
  localRectToPolygon,
  type LocalRect,
  overlaps,
  type Point,
  pointInPolygon,
  type Polygon,
  sector,
} from '../../geometry';
import { DEFAULT_RULES, type ClearanceRule, type RuleSet } from '../../rules';
import { DOUBLE_BED_MIN_WIDTH_MM, FLOOR_BLOCKING_MAX_ELEVATION_MM } from '../../validate';
import { analysePlan, type PlanAnalysis, pointAt, type RoomGeom } from '../analyse';
import { planLevel } from '../model';

/**
 * BF-090 furniture checks (D-BF-0901; REVIEW). Pure geometry on the plan, in millimetres. Four
 * kinds of problem, each a plain warning:
 * - `PL-FURN-01` two floor-standing pieces overlap (geometric);
 * - `PL-FURN-02` a piece crosses a wall or leaves its room (geometric);
 * - `PL-FURN-03` a piece stands in the sweep of a hinged door (geometric);
 * - `PL-FURN-04` the walking or opening space beside a piece is shorter than the rule (assumption).
 *
 * The clearance values are read from `DEFAULT_RULES` in `packages/design/src/rules.ts`, the room
 * designer's rule table, never retyped: bed sides (BED-01) and foot (BED-02), hinged doors
 * (WRD-01), drawers (WRD-02, on dressers and wardrobes, the room designer's rule), sliding doors
 * (WRD-03), sofa to coffee table (LIV-01), and the walking path (H5-PATH) in front of seats (and
 * on both long sides of a dining set). All are unverified assumptions, so `PL-FURN-04` is a
 * warning with basis `assumption` and the rule's own source on the finding.
 */

/** The step the clear depth is measured in (the room designer measures in 10 mm). */
export const FURNITURE_CLEARANCE_STEP_MM = 10;
/** Shapes touching or overlapping by less than this do not count (the geometry tolerance). */
const TOL = 1;

export const FURNITURE_FINDING_TITLES = {
  'PL-FURN-01': 'Two pieces overlap',
  'PL-FURN-02': 'A piece goes through a wall',
  'PL-FURN-03': 'A piece blocks a door',
  'PL-FURN-04': 'Not enough walking space',
} as const;
export type FurnitureRuleId = keyof typeof FURNITURE_FINDING_TITLES;

export type FurnitureProblemKind = 'overlap' | 'wall' | 'door' | 'clearance';

export interface FurnitureProblem {
  kind: FurnitureProblemKind;
  rule_id: FurnitureRuleId;
  /** The pieces (and, for a door, the opening). */
  element_ids: string[];
  message: string;
  /** For `clearance`: the rule, the clear depth found and the depth it asks for. */
  rule?: ClearanceRule;
  measured_mm?: number;
  required_mm?: number;
}

/** True for pieces that stand on the floor (rugs and wall-hung pieces do not). */
export function furnitureBlocksFloor(
  f: Pick<PlanFurniture, 'floor_layer' | 'elevation_mm'>,
): boolean {
  return !f.floor_layer && f.elevation_mm < FLOOR_BLOCKING_MAX_ELEVATION_MM;
}

/** A piece's footprint on the plan. */
export function furnitureFootprint(
  f: Pick<PlanFurniture, 'x_mm' | 'y_mm' | 'rotation_deg'> & {
    size: Pick<PlanFurniture['size'], 'width_mm' | 'depth_mm'>;
  },
): Polygon {
  return footprint({
    x_mm: f.x_mm,
    y_mm: f.y_mm,
    rotation_deg: f.rotation_deg,
    width_mm: f.size.width_mm,
    depth_mm: f.size.depth_mm,
  });
}

// ---------------------------------------------------------------------------------------------
// Rooms

/** The floor outline a piece must stay inside: inside the wall faces, or the centre line for a
 * room whose inside outline could not be built. */
function floorOf(g: RoomGeom): Point[] | null {
  if (g.inner_polygon.length >= 3) return g.inner_polygon;
  return g.polygon;
}

/** The room whose floor holds this point (not inside one of its holes), or null. */
export function roomAt(an: PlanAnalysis, p: Point): RoomGeom | null {
  for (const g of an.rooms) {
    const floor = floorOf(g);
    if (!floor || !pointInPolygon(p, floor)) continue;
    if (g.inner_holes.some((h) => pointInPolygon(p, h))) continue;
    return g;
  }
  return null;
}

function distToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function nearRing(p: Point, ring: readonly Point[], tol: number): boolean {
  for (let i = 0; i < ring.length; i++)
    if (distToSegment(p, ring[i]!, ring[(i + 1) % ring.length]!) <= tol) return true;
  return false;
}

/** Strictly inside a convex polygon by more than `tol`. */
function strictlyInside(p: Point, poly: Polygon, tol: number): boolean {
  return pointInPolygon(p, poly) && !nearRing(p, poly, tol);
}

function segmentsCross(a: Point, b: Point, c: Point, d: Point): boolean {
  // Signed distances (mm) of each end from the other segment's line, so the tolerance is a length.
  const side = (p: Point, q: Point, r: Point) => {
    const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    return ((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)) / len;
  };
  const d1 = side(c, d, a);
  const d2 = side(c, d, b);
  const d3 = side(a, b, c);
  const d4 = side(a, b, d);
  return (
    ((d1 > TOL && d2 < -TOL) || (d1 < -TOL && d2 > TOL)) &&
    ((d3 > TOL && d4 < -TOL) || (d3 < -TOL && d4 > TOL))
  );
}

/**
 * True when a convex shape lies inside the room's floor (within 1 mm) and clear of its holes and
 * columns: every corner inside, no edge crossing the outline, and no outline corner inside the
 * shape (an L-shaped room's inner corner).
 */
export function insideRoom(poly: Polygon, g: RoomGeom): boolean {
  const floor = floorOf(g);
  if (!floor) return false;
  for (const p of poly) if (!pointInPolygon(p, floor) && !nearRing(p, floor, TOL)) return false;
  if (floor.some((p) => strictlyInside(p, poly, TOL))) return false;
  for (let i = 0; i < poly.length; i++)
    for (let j = 0; j < floor.length; j++)
      if (
        segmentsCross(
          poly[i]!,
          poly[(i + 1) % poly.length]!,
          floor[j]!,
          floor[(j + 1) % floor.length]!,
        )
      )
        return false;
  for (const h of g.inner_holes) {
    if (h.length < 3) continue;
    if (h.some((p) => strictlyInside(p, poly, TOL))) return false;
    if (poly.some((p) => strictlyInside(p, h, TOL))) return false;
    for (let i = 0; i < poly.length; i++)
      for (let j = 0; j < h.length; j++)
        if (segmentsCross(poly[i]!, poly[(i + 1) % poly.length]!, h[j]!, h[(j + 1) % h.length]!))
          return false;
  }
  return true;
}

// ---------------------------------------------------------------------------------------------
// Doors

const angleOf = (v: Point) => (Math.atan2(v.y, v.x) * 180) / Math.PI;

/** The floor area each hinged door on the level sweeps (both rooms' doors), with its opening id. */
export function doorSweeps(an: PlanAnalysis): { id: string; poly: Polygon }[] {
  const out: { id: string; poly: Polygon }[] = [];
  for (const o of an.openings) {
    const op = o.opening;
    if (!o.wall || op.kind !== 'door' || (op.swing !== 'left' && op.swing !== 'right')) continue;
    const g = o.wall;
    const a = pointAt(g, op.offset_mm - op.width_mm / 2);
    const c = pointAt(g, op.offset_mm + op.width_mm / 2);
    const hinge = op.swing === 'left' ? a : c;
    const free = op.swing === 'left' ? c : a;
    const n = { x: -g.dir.y * op.side, y: g.dir.x * op.side };
    let a0 = angleOf({ x: free.x - hinge.x, y: free.y - hinge.y });
    let a1 = angleOf(n);
    if (a1 - a0 > 180) a1 -= 360;
    if (a0 - a1 > 180) a0 -= 360;
    out.push({ id: op.id, poly: sector(hinge, op.width_mm, a0, a1) });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Clearance zones

type Side = 'front' | 'back' | 'left' | 'right';

/** One space a piece needs beside it, from one rule. */
export interface ClearanceZone {
  rule: ClearanceRule;
  side: Side;
  /** How deep the zone must be (the rule value; a drawer adds the piece's depth). */
  need_mm: number;
  /** Along the side, in the piece's frame; whole side when absent. */
  span?: [number, number];
  /** Pieces whose category may stand in the zone (a desk's chair, a sofa's coffee table). */
  allow?: readonly string[];
  /** For a double bed, both sides must pass; otherwise, the best side of a group must. */
  group?: string;
}

function strip(
  f: PlanFurniture,
  z: Pick<ClearanceZone, 'side' | 'span'>,
  depth: number,
): LocalRect {
  const hw = f.size.width_mm / 2;
  const hd = f.size.depth_mm / 2;
  const [s0, s1] = z.span ?? (z.side === 'front' || z.side === 'back' ? [-hw, hw] : [-hd, hd]);
  switch (z.side) {
    case 'front':
      return { minX: s0, maxX: s1, minY: hd, maxY: hd + depth };
    case 'back':
      return { minX: s0, maxX: s1, minY: -hd - depth, maxY: -hd };
    case 'left':
      return { minX: -hw - depth, maxX: -hw, minY: s0, maxY: s1 };
    case 'right':
      return { minX: hw, maxX: hw + depth, minY: s0, maxY: s1 };
  }
}

/** The zone's polygon on the plan at `depth` (the full need by default). */
export function zonePolygon(f: PlanFurniture, z: ClearanceZone, depth = z.need_mm): Polygon {
  return localRectToPolygon(f, strip(f, z, depth));
}

const SEATS = new Set(['sofa', 'chair', 'bench', 'desk', 'dining_set']);

/**
 * The spaces a piece needs, all read from the rule table (`DEFAULT_RULES` unless a caller passes
 * overrides). Beds: each used side over the foot half (BED-01; both sides of a double bed, the
 * better side of a single) and the foot (BED-02). Fronts by `front_access`: hinged doors (WRD-01),
 * sliding doors (WRD-03), drawers on dressers and wardrobes (depth plus WRD-02). Seats: the
 * walking path in front (H5-PATH; a dining set on both long sides); a sofa's coffee table and a
 * desk's chair may stand in it, and a sofa with a coffee table in front asks LIV-01 to it.
 *
 * AHS-P04.6 (doc 20 section 4): `opts.front_swing_mm`, the room a modelled piece's own family says
 * its drawers or doors need in front (`FamilyGenerator.frontSwing`), adds one more front zone under
 * `FRONT_SWING_RULE` (AS-08). Without it the zones are exactly as before: no clearance value in the
 * rule table changes, and the swing zone is never read by PL-FURN-04.
 */
export function clearanceZones(
  f: PlanFurniture,
  rules: RuleSet = DEFAULT_RULES,
  opts: ClearanceZoneOptions = {},
): ClearanceZone[] {
  const out = baseClearanceZones(f, rules);
  const swing = opts.front_swing_mm ?? 0;
  if (swing > 0 && furnitureBlocksFloor(f))
    out.push({
      rule: { ...FRONT_SWING_RULE, value_mm: swing },
      side: 'front',
      need_mm: swing,
      allow: ['chair'],
    });
  return out;
}

export interface ClearanceZoneOptions {
  /** AHS-P04.6: the piece's own front swing in mm (from its part family); absent or 0 adds none. */
  front_swing_mm?: number;
}

/**
 * AHS-P04.6: the rule a front swing zone carries. Not in `DEFAULT_RULES` (the room designer's
 * table is unchanged); `value_mm` is set per piece from its family, every one an estimate.
 */
export const FRONT_SWING_RULE: ClearanceRule = Object.freeze({
  id: 'AS-08',
  title: 'Room to open the drawers or doors of a modelled piece',
  basis: 'assumption',
  severity: 'warning',
  value_mm: 0,
  source: 'AHS doc 21 section 8: front swing from the part family (estimate)',
});

function baseClearanceZones(f: PlanFurniture, rules: RuleSet): ClearanceZone[] {
  if (!furnitureBlocksFloor(f)) return [];
  const out: ClearanceZone[] = [];
  if (f.category === 'bed' || f.category === 'cot') {
    const span: [number, number] = [0, f.size.depth_mm / 2];
    const double = f.size.width_mm >= DOUBLE_BED_MIN_WIDTH_MM;
    for (const side of ['left', 'right'] as const)
      out.push({
        rule: rules.bed_side,
        side,
        need_mm: rules.bed_side.value_mm,
        span,
        group: double ? undefined : 'bed_side',
      });
    out.push({ rule: rules.bed_foot, side: 'front', need_mm: rules.bed_foot.value_mm });
    return out;
  }
  if (f.front_access === 'hinged_doors')
    out.push({
      rule: rules.wardrobe_hinged,
      side: 'front',
      need_mm: rules.wardrobe_hinged.value_mm,
    });
  else if (f.front_access === 'sliding_doors')
    out.push({
      rule: rules.wardrobe_sliding,
      side: 'front',
      need_mm: rules.wardrobe_sliding.value_mm,
    });
  else if (f.front_access === 'drawers' && (f.category === 'dresser' || f.category === 'wardrobe'))
    out.push({
      rule: rules.drawer_standing,
      side: 'front',
      need_mm: f.size.depth_mm + rules.drawer_standing.value_mm,
    });
  else if (f.front_access === 'seat' || SEATS.has(f.category)) {
    const allow = f.category === 'sofa' ? ['coffee_table', 'side_table'] : ['chair'];
    out.push({ rule: rules.path_width, side: 'front', need_mm: rules.path_width.value_mm, allow });
    if (f.category === 'dining_set')
      out.push({ rule: rules.path_width, side: 'back', need_mm: rules.path_width.value_mm, allow });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Checks

/** How deep the zone stays inside the room and clear of other floor-standing pieces, up to its need. */
export function furnitureClearDepth(
  f: PlanFurniture,
  z: ClearanceZone,
  room: RoomGeom,
  others: readonly { f: PlanFurniture; poly: Polygon }[],
): number {
  let clear = 0;
  for (let d = FURNITURE_CLEARANCE_STEP_MM; d <= z.need_mm; d += FURNITURE_CLEARANCE_STEP_MM) {
    const poly = zonePolygon(f, z, d);
    if (!insideRoom(poly, room)) break;
    if (others.some((o) => !z.allow?.includes(o.f.category) && overlaps(poly, o.poly))) break;
    clear = d;
  }
  return clear;
}

/** PL-FURN-04 for one floor-standing piece: each walking or opening space shorter than its rule. */
function clearanceShortfalls(
  p: { f: PlanFurniture; poly: Polygon },
  room: RoomGeom,
  others: readonly { f: PlanFurniture; poly: Polygon }[],
  rules: RuleSet,
): { z: ClearanceZone; clear: number }[] {
  const zones = clearanceZones(p.f, rules);
  const short: { z: ClearanceZone; clear: number }[] = [];
  const groups = new Map<string, { z: ClearanceZone; clear: number }[]>();
  for (const z of zones) {
    const clear = furnitureClearDepth(p.f, z, room, others);
    if (z.group) groups.set(z.group, [...(groups.get(z.group) ?? []), { z, clear }]);
    else if (clear < z.need_mm) short.push({ z, clear });
  }
  for (const list of groups.values()) {
    const best = list.reduce((x, y) => (y.clear > x.clear ? y : x));
    if (best.clear < best.z.need_mm) short.push(best);
  }
  // LIV-01: a sofa with a coffee table in front sits at least the rule's gap from it.
  if (p.f.category === 'sofa') {
    const tables = others.filter((o) => o.f.category === 'coffee_table');
    const z: ClearanceZone = { rule: rules.sofa_table_min, side: 'front', need_mm: 1_500 };
    const hits = tables.filter((t) => overlaps(zonePolygon(p.f, z), t.poly));
    if (hits.length) {
      let gap = 0;
      for (let d = FURNITURE_CLEARANCE_STEP_MM; d <= z.need_mm; d += FURNITURE_CLEARANCE_STEP_MM) {
        if (hits.some((t) => overlaps(zonePolygon(p.f, z, d), t.poly))) break;
        gap = d;
      }
      if (gap < rules.sofa_table_min.value_mm)
        short.push({ z: { ...z, need_mm: rules.sofa_table_min.value_mm }, clear: gap });
    }
  }
  return short;
}

/**
 * IE-M1c speed-up (29 Nov 2026): true when this one piece, standing in `scene` (it may or may not
 * be in `scene.furniture`), has a walking-space shortfall of its own. The same answer as filtering
 * `furnitureProblems` for PL-FURN-04 on this piece, without checking every other piece.
 */
export function pieceHasClearanceShortfall(
  scene: PlanScene,
  piece: PlanFurniture,
  analysis?: PlanAnalysis,
  rules: RuleSet = DEFAULT_RULES,
): boolean {
  if (!furnitureBlocksFloor(piece)) return false;
  const an = analysis ?? analysePlan(scene, piece.level_id);
  const room = roomAt(an, { x: piece.x_mm, y: piece.y_mm });
  if (!room) return false;
  const others = scene.furniture
    .filter((f) => f.level_id === piece.level_id && f.id !== piece.id && furnitureBlocksFloor(f))
    .map((f) => ({ f, poly: furnitureFootprint(f) }));
  return (
    clearanceShortfalls({ f: piece, poly: furnitureFootprint(piece) }, room, others, rules).length >
    0
  );
}

const mmText = (v: number) => Math.round(v).toLocaleString('en-IN');

/**
 * The furniture problems on one level (the lowest by default). `analysis` is that level's, when
 * the caller already has it. Pieces are taken in id order so the result does not depend on the
 * array order.
 */
export function furnitureProblems(
  scene: PlanScene,
  levelId?: string | null,
  analysis?: PlanAnalysis,
  rules: RuleSet = DEFAULT_RULES,
): FurnitureProblem[] {
  const level = planLevel(scene, levelId).id;
  const pieces = scene.furniture
    .filter((f) => f.level_id === level)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  if (!pieces.length) return [];
  const an = analysis ?? analysePlan(scene, level);
  const out: FurnitureProblem[] = [];
  const polys = pieces.map((f) => ({ f, poly: furnitureFootprint(f) }));
  const blocking = polys.filter((p) => furnitureBlocksFloor(p.f));
  // PL-FURN-01: overlap.
  for (let i = 0; i < blocking.length; i++)
    for (let j = i + 1; j < blocking.length; j++) {
      const a = blocking[i]!;
      const b = blocking[j]!;
      if (overlaps(a.poly, b.poly))
        out.push({
          kind: 'overlap',
          rule_id: 'PL-FURN-01',
          element_ids: [a.f.id, b.f.id],
          message: `${FURNITURE_FINDING_TITLES['PL-FURN-01']}: ${a.f.item.label} and ${b.f.item.label}.`,
        });
    }
  // PL-FURN-02: through a wall or out of its room.
  const roomOf = new Map<string, RoomGeom | null>();
  for (const p of polys) {
    const room = roomAt(an, { x: p.f.x_mm, y: p.f.y_mm });
    roomOf.set(p.f.id, room);
    if (!room || !insideRoom(p.poly, room))
      out.push({
        kind: 'wall',
        rule_id: 'PL-FURN-02',
        element_ids: [p.f.id],
        message: room
          ? `${FURNITURE_FINDING_TITLES['PL-FURN-02']}: the ${p.f.item.label} goes past the walls of ${room.room.name}.`
          : `${FURNITURE_FINDING_TITLES['PL-FURN-02']}: the ${p.f.item.label} is not inside a room.`,
      });
  }
  // PL-FURN-03: in a door's sweep.
  const sweeps = doorSweeps(an);
  for (const p of blocking)
    for (const s of sweeps)
      if (overlaps(p.poly, s.poly))
        out.push({
          kind: 'door',
          rule_id: 'PL-FURN-03',
          element_ids: [p.f.id, s.id],
          message: `${FURNITURE_FINDING_TITLES['PL-FURN-03']}: the ${p.f.item.label} is where a door opens.`,
        });
  // PL-FURN-04: walking and opening space from the rule table.
  for (const p of blocking) {
    const room = roomOf.get(p.f.id);
    if (!room) continue;
    const others = blocking.filter((o) => o.f.id !== p.f.id);
    const short = clearanceShortfalls(p, room, others, rules);
    for (const { z, clear } of short)
      out.push({
        kind: 'clearance',
        rule_id: 'PL-FURN-04',
        element_ids: [p.f.id],
        message: `${FURNITURE_FINDING_TITLES['PL-FURN-04']}: the ${p.f.item.label} has ${mmText(clear)} mm clear (${z.rule.title.toLowerCase()}); ${mmText(z.need_mm)} mm proposed.`,
        rule: z.rule,
        measured_mm: clear,
        required_mm: z.need_mm,
      });
  }
  return out;
}

/** The problems as plan findings (all warnings). `PL-FURN-04` carries its rule's own source. */
export function furnitureFindings(
  scene: PlanScene,
  levelId?: string | null,
  analysis?: PlanAnalysis,
): PlanFinding[] {
  return furnitureProblems(scene, levelId, analysis).map((p) =>
    p.kind === 'clearance'
      ? {
          rule_id: p.rule_id,
          severity: 'warning',
          basis: 'assumption',
          message: p.message,
          element_ids: p.element_ids,
          source: p.rule!.source,
        }
      : {
          rule_id: p.rule_id,
          severity: 'warning',
          basis: 'geometric',
          message: p.message,
          element_ids: p.element_ids,
          source: null,
        },
  );
}
