import type {
  DesignSceneAny,
  DesignSceneV2,
  ExecutionReadiness,
  MeasurementState,
  Opening,
  SceneObject,
  ValidationFinding,
  ValidationReport,
} from '@tatva/contracts';
import {
  type LocalRect,
  type Point,
  type Polygon,
  bounds,
  distanceToPolygon,
  footprint,
  localRectToPolygon,
  overlaps,
  polygonInsideRect,
  sector,
  GEOMETRIC_TOLERANCE_MM,
} from './geometry';
import {
  beamRect,
  beamsOf,
  columnRect,
  columnsOf,
  notchRects,
  outlineArea,
  rectPolygon,
  servicesOf,
  solidPolygons,
  upgradeScene,
  wallSpan,
} from './outline';
import {
  type ClearanceRule,
  ROOM_MINIMUMS,
  RULES_VERSION,
  type RuleSet,
  rulesForScene,
} from './rules';

/** TB-8 (D-TB-60): validator 2 reads v1 and v2 scenes; v1 findings are unchanged. */
export const ENGINE = 'tatva-design-validator-2';

/** Objects whose base is at or above this height leave the floor free (wall shelves, lights). */
export const FLOOR_BLOCKING_MAX_ELEVATION_MM = 1_000;
/** A double bed needs access on both sides (24/research/06 BED-01); narrower beds on one. */
export const DOUBLE_BED_MIN_WIDTH_MM = 1_200;
/** Circulation grid (24/04 §6.3: "a 50 mm grid flood fill is the simple first version"). */
export const CIRCULATION_GRID_MM = 50;
const CLEARANCE_STEP_MM = 10;

const STATE_RANK: Record<MeasurementState, number> = {
  estimated: 0,
  calibrated: 1,
  site_verified: 2,
};

export function weakestState(states: MeasurementState[]): MeasurementState | null {
  if (!states.length) return null;
  return states.reduce((a, b) => (STATE_RANK[b] < STATE_RANK[a] ? b : a));
}

interface Ctx {
  scene: DesignSceneV2;
  rules: RuleSet;
  W: number;
  D: number;
  planState: MeasurementState | null;
  blockers: { obj: SceneObject; poly: Polygon }[];
  /** Notches and columns (TB-8): floor nothing stands on. Empty for a v1 scene. */
  solids: Polygon[];
  findings: ValidationFinding[];
}

/** What `clearDepth` and `circulation` need; `solids` is left out by v1 callers. */
export interface FloorCtx {
  W: number;
  D: number;
  blockers: { obj: SceneObject; poly: Polygon }[];
  solids?: Polygon[];
}

function push(
  ctx: Ctx,
  f: Omit<ValidationFinding, 'depends_on_state' | 'measured_mm' | 'required_mm'> &
    Partial<Pick<ValidationFinding, 'depends_on_state' | 'measured_mm' | 'required_mm'>>,
) {
  ctx.findings.push({
    measured_mm: null,
    required_mm: null,
    depends_on_state: ctx.planState,
    ...f,
  });
}

function fromRule(rule: ClearanceRule) {
  return { rule_id: rule.id, severity: rule.severity, basis: rule.basis, source: rule.source };
}

function blocksFloor(o: SceneObject) {
  return !o.floor_layer && o.elevation_mm < FLOOR_BLOCKING_MAX_ELEVATION_MM;
}

// ---------------------------------------------------------------------------------------------
// Clear depth of a strip beside an object

type Side = 'front' | 'left' | 'right';

function strip(o: SceneObject, side: Side, depth: number, span?: [number, number]): LocalRect {
  const hw = o.width_mm / 2;
  const hd = o.depth_mm / 2;
  const [s0, s1] = span ?? (side === 'front' ? [-hw, hw] : [-hd, hd]);
  if (side === 'front') return { minX: s0, maxX: s1, minY: hd, maxY: hd + depth };
  if (side === 'left') return { minX: -hw - depth, maxX: -hw, minY: s0, maxY: s1 };
  return { minX: hw, maxX: hw + depth, minY: s0, maxY: s1 };
}

/**
 * How deep a strip beside `o` stays inside the room and clear of other floor-blocking objects,
 * up to `max`. `ignore` lists objects allowed in the strip (side tables beside a bed's head).
 */
export function clearDepth(
  ctx: FloorCtx,
  o: SceneObject,
  side: Side,
  max: number,
  span?: [number, number],
  only?: (other: SceneObject) => boolean,
): number {
  let clear = 0;
  for (let d = CLEARANCE_STEP_MM; d <= max; d += CLEARANCE_STEP_MM) {
    const poly = localRectToPolygon(o, strip(o, side, d, span));
    if (!polygonInsideRect(poly, ctx.W, ctx.D)) break;
    if (ctx.solids?.some((s) => overlaps(poly, s))) break;
    const hit = ctx.blockers.some(
      (b) => b.obj.id !== o.id && (!only || only(b.obj)) && overlaps(poly, b.poly),
    );
    if (hit) break;
    clear = d;
  }
  return clear;
}

function accessPoint(o: SceneObject, side: Side, offset: number, span?: [number, number]): Point {
  const r = strip(o, side, offset * 2, span);
  const local = { x: (r.minX + r.maxX) / 2, y: (r.minY + r.maxY) / 2 };
  const [p] = localRectToPolygon(o, { minX: local.x, maxX: local.x, minY: local.y, maxY: local.y });
  return p!;
}

// ---------------------------------------------------------------------------------------------
// Openings

interface WallFrame {
  origin: Point;
  u: Point;
  n: Point;
}

export function wallFrame(wall: Opening['wall'], W: number, D: number): WallFrame {
  switch (wall) {
    case 'north':
      return { origin: { x: 0, y: 0 }, u: { x: 1, y: 0 }, n: { x: 0, y: 1 } };
    case 'south':
      return { origin: { x: 0, y: D }, u: { x: 1, y: 0 }, n: { x: 0, y: -1 } };
    case 'west':
      return { origin: { x: 0, y: 0 }, u: { x: 0, y: 1 }, n: { x: 1, y: 0 } };
    case 'east':
      return { origin: { x: W, y: 0 }, u: { x: 0, y: 1 }, n: { x: -1, y: 0 } };
  }
}

const along = (f: WallFrame, t: number, inward = 0): Point => ({
  x: f.origin.x + f.u.x * t + f.n.x * inward,
  y: f.origin.y + f.u.y * t + f.n.y * inward,
});

const angleOf = (v: Point) => (Math.atan2(v.y, v.x) * 180) / Math.PI;

/** The floor area a hinged door leaf sweeps inside the room, or null for out-swing and sliding. */
export function doorSweep(op: Opening, W: number, D: number): Polygon | null {
  if (op.kind !== 'door' || (op.swing !== 'in_left' && op.swing !== 'in_right')) return null;
  const f = wallFrame(op.wall, W, D);
  const w = op.width.value_mm;
  const hingeAtStart = op.swing === 'in_left';
  const pivot = along(f, hingeAtStart ? op.offset_mm : op.offset_mm + w);
  const closed = hingeAtStart ? f.u : { x: -f.u.x, y: -f.u.y };
  let a0 = angleOf(closed);
  let a1 = angleOf(f.n);
  if (a1 - a0 > 180) a1 -= 360;
  if (a0 - a1 > 180) a0 -= 360;
  return sector(pivot, w, a0, a1);
}

/** Band in front of a window, `depth` deep, across the window's width. */
export function windowZone(op: Opening, W: number, D: number, depth = 300): Polygon {
  const f = wallFrame(op.wall, W, D);
  const a = op.offset_mm;
  const b = op.offset_mm + op.width.value_mm;
  return [along(f, a), along(f, b), along(f, b, depth), along(f, a, depth)];
}

export function openingPolygon(op: Opening, W: number, D: number, thickness = 120): Polygon {
  const f = wallFrame(op.wall, W, D);
  const a = op.offset_mm;
  const b = op.offset_mm + op.width.value_mm;
  return [along(f, a, -thickness), along(f, b, -thickness), along(f, b), along(f, a)];
}

// ---------------------------------------------------------------------------------------------
// Checks

function checkOpeningsFit(ctx: Ctx) {
  const { room } = ctx.scene;
  for (const op of room.openings) {
    const wallLen = op.wall === 'north' || op.wall === 'south' ? ctx.W : ctx.D;
    if (op.offset_mm + op.width.value_mm > wallLen + 1) {
      push(ctx, {
        rule_id: 'GEO-02',
        severity: 'error',
        basis: 'geometric',
        message: `The ${op.kind} on the ${op.wall} wall runs past the end of the wall.`,
        object_ids: [op.id],
        measured_mm: op.offset_mm + op.width.value_mm,
        required_mm: wallLen,
        source: 'Geometry: an opening must fit on its wall (24/04 §5.3 opening fit)',
        depends_on_state: weakestState([op.width.state, ctx.planState ?? 'estimated']),
      });
    }
    // OPN-03 (TB-8): the opening sits on wall length a notch removes.
    const span = wallSpan(ctx.scene, op.wall);
    const a = op.offset_mm;
    const b = op.offset_mm + op.width.value_mm;
    const intoStart = span.from_mm - a;
    const intoEnd = b - span.to_mm;
    if (intoStart > GEOMETRIC_TOLERANCE_MM || intoEnd > GEOMETRIC_TOLERANCE_MM) {
      const notches = notchRects(ctx.scene).map((n) => n.notch);
      push(ctx, {
        rule_id: 'OPN-03',
        severity: 'error',
        basis: 'geometric',
        message: `The ${op.kind} on the ${op.wall} wall sits where the cut-out corner removes the wall.`,
        object_ids: [op.id],
        measured_mm: intoStart > GEOMETRIC_TOLERANCE_MM ? a : b,
        required_mm: intoStart > GEOMETRIC_TOLERANCE_MM ? span.from_mm : span.to_mm,
        source: 'Geometry: an opening must sit on solid wall, not on a notch (D-TB-60)',
        depends_on_state: weakestState([
          op.width.state,
          ...notches.flatMap((n) => [n.width.state, n.depth.state]),
        ]),
      });
    }
  }
}

function checkBoundsAndCollisions(ctx: Ctx) {
  const objs = ctx.scene.objects;
  for (const o of objs) {
    if (!polygonInsideRect(footprint(o), ctx.W, ctx.D)) {
      push(ctx, {
        rule_id: 'GEO-01',
        severity: 'error',
        basis: 'geometric',
        message: `${o.label} goes through a wall.`,
        object_ids: [o.id],
        source: 'Geometry: every object must sit inside the room',
      });
    }
    // GEO-03 (TB-8): nothing may stand in a notch (outside the room) or inside a column.
    const poly = footprint(o);
    for (const { notch, rect } of notchRects(ctx.scene)) {
      if (overlaps(poly, rectPolygon(rect))) {
        push(ctx, {
          rule_id: 'GEO-03',
          severity: 'error',
          basis: 'geometric',
          message: `${o.label} stands in the cut-out corner (${notch.corner}), outside the room.`,
          object_ids: [o.id],
          source: 'Geometry: every object must sit on the room floor, not in a notch (D-TB-60)',
          depends_on_state: weakestState([notch.width.state, notch.depth.state]),
        });
      }
    }
    for (const c of columnsOf(ctx.scene)) {
      if (overlaps(poly, rectPolygon(columnRect(c)))) {
        push(ctx, {
          rule_id: 'GEO-03',
          severity: 'error',
          basis: 'geometric',
          message: `${o.label} overlaps a column.`,
          object_ids: [o.id, c.id],
          source: 'Geometry: an object cannot share space with a column (D-TB-60)',
          depends_on_state: weakestState([c.width.state, c.depth.state]),
        });
      }
    }
  }
  for (let i = 0; i < objs.length; i++) {
    for (let j = i + 1; j < objs.length; j++) {
      const a = objs[i]!;
      const b = objs[j]!;
      if (a.floor_layer || b.floor_layer) continue;
      const verticalOverlap =
        a.elevation_mm < b.elevation_mm + b.height_mm &&
        b.elevation_mm < a.elevation_mm + a.height_mm;
      if (!verticalOverlap) continue;
      if (overlaps(footprint(a), footprint(b))) {
        push(ctx, {
          rule_id: 'COL-01',
          severity: 'error',
          basis: 'geometric',
          message: `${a.label} and ${b.label} overlap.`,
          object_ids: [a.id, b.id],
          source: 'Geometry: two solid objects cannot share space (24/04 §6.2 H2)',
        });
      }
    }
  }
}

function checkOpenings(ctx: Ctx) {
  const { room } = ctx.scene;
  for (const op of room.openings) {
    const sweep = doorSweep(op, ctx.W, ctx.D);
    if (sweep) {
      for (const b of ctx.blockers) {
        if (overlaps(sweep, b.poly)) {
          push(ctx, {
            rule_id: 'OPN-01',
            severity: 'error',
            basis: 'geometric',
            message: `${b.obj.label} is in the way of the door as it opens.`,
            object_ids: [b.obj.id, op.id],
            source: 'Geometry: the door leaf sweep must stay clear (24/04 §6.2 H3)',
          });
        }
      }
    }
    if (op.kind === 'window') {
      const zone = windowZone(op, ctx.W, ctx.D);
      for (const o of ctx.scene.objects) {
        if (o.floor_layer) continue;
        if (
          o.elevation_mm + o.height_mm > op.sill_mm &&
          o.elevation_mm < op.sill_mm + op.height_mm
        ) {
          if (overlaps(zone, footprint(o))) {
            push(ctx, {
              rule_id: 'OPN-02',
              severity: 'warning',
              basis: 'geometric',
              message: `${o.label} stands in front of the window and is taller than its sill.`,
              object_ids: [o.id, op.id],
              measured_mm: o.elevation_mm + o.height_mm,
              required_mm: op.sill_mm,
              source:
                'Geometry: object top against window sill height, 300 mm band in front of the window',
            });
          }
        }
      }
    }
  }
}

function checkClearances(ctx: Ctx) {
  const r = ctx.rules;
  for (const o of ctx.scene.objects) {
    if (!blocksFloor(o)) continue;
    if (o.category === 'bed') {
      // Measured along the foot half of the bed, where people get in; side tables at the head
      // half are allowed.
      const span: [number, number] = [0, o.depth_mm / 2];
      const max = r.bed_side.preferred_mm ?? r.bed_side.value_mm;
      const left = clearDepth(ctx, o, 'left', max, span);
      const right = clearDepth(ctx, o, 'right', max, span);
      const double = o.width_mm >= DOUBLE_BED_MIN_WIDTH_MM;
      const sides = double ? [left, right] : [Math.max(left, right)];
      for (const clear of sides) {
        if (clear < r.bed_side.value_mm) {
          push(ctx, {
            ...fromRule(r.bed_side),
            message: double
              ? `${o.label}: one side has ${clear} mm to get in; ${r.bed_side.value_mm} mm proposed (${r.bed_side.preferred_mm} preferred).`
              : `${o.label}: neither side has ${r.bed_side.value_mm} mm to get in (best ${clear} mm).`,
            object_ids: [o.id],
            measured_mm: clear,
            required_mm: r.bed_side.value_mm,
          });
        }
      }
      const foot = clearDepth(ctx, o, 'front', r.bed_foot.value_mm);
      if (foot < r.bed_foot.value_mm) {
        push(ctx, {
          ...fromRule(r.bed_foot),
          message: `${o.label}: ${foot} mm at the foot; ${r.bed_foot.value_mm} mm proposed.`,
          object_ids: [o.id],
          measured_mm: foot,
          required_mm: r.bed_foot.value_mm,
        });
      }
    }
    const front =
      o.front_access === 'hinged_doors'
        ? { rule: r.wardrobe_hinged, need: r.wardrobe_hinged.value_mm }
        : o.front_access === 'sliding_doors'
          ? { rule: r.wardrobe_sliding, need: r.wardrobe_sliding.value_mm }
          : o.front_access === 'drawers' && (o.category === 'dresser' || o.category === 'wardrobe')
            ? { rule: r.drawer_standing, need: o.depth_mm + r.drawer_standing.value_mm }
            : null;
    if (front) {
      const clear = clearDepth(ctx, o, 'front', front.need);
      if (clear < front.need) {
        push(ctx, {
          ...fromRule(front.rule),
          message: `${o.label}: ${clear} mm clear in front; ${front.need} mm needed to open and stand.`,
          object_ids: [o.id],
          measured_mm: clear,
          required_mm: front.need,
        });
      }
    }
    if (o.category === 'sofa') {
      const tables = ctx.scene.objects.filter((t) => t.category === 'coffee_table');
      if (tables.length) {
        const gap = clearDepth(
          ctx,
          o,
          'front',
          1_500,
          undefined,
          (b) => b.category === 'coffee_table',
        );
        if (gap < r.sofa_table_min.value_mm) {
          push(ctx, {
            ...fromRule(r.sofa_table_min),
            message: `${o.label}: ${gap} mm to the coffee table; ${r.sofa_table_min.value_mm} to ${r.sofa_table_min.preferred_mm} mm proposed.`,
            object_ids: [o.id, ...tables.map((t) => t.id)],
            measured_mm: gap,
            required_mm: r.sofa_table_min.value_mm,
          });
        }
      }
    }
  }
}

/**
 * Circulation (24/04 §6.3): grid cells whose centre is at least half the path width from every
 * wall and floor-blocking object are walkable; flood fill from inside each door; every access
 * point (bed sides, wardrobe and drawer fronts, desk front) must be within half a path width of a
 * reachable cell, so a person on the path can step into it.
 */
export function circulation(
  ctx: FloorCtx & { scene: Pick<DesignSceneAny, 'room' | 'objects'>; rules: RuleSet },
) {
  const r = ctx.rules.path_width.value_mm / 2;
  const step = CIRCULATION_GRID_MM;
  const cols = Math.max(1, Math.floor(ctx.W / step));
  const rows = Math.max(1, Math.floor(ctx.D / step));
  const centre = (c: number, rr: number): Point => ({ x: (c + 0.5) * step, y: (rr + 0.5) * step });
  const free = new Uint8Array(cols * rows);
  for (let rr = 0; rr < rows; rr++) {
    for (let c = 0; c < cols; c++) {
      const p = centre(c, rr);
      if (p.x < r || p.y < r || ctx.W - p.x < r || ctx.D - p.y < r) continue;
      if (ctx.blockers.some((b) => distanceToPolygon(p, b.poly) < r)) continue;
      // Notches and columns (TB-8) are walls too.
      if (ctx.solids?.some((s) => distanceToPolygon(p, s) < r)) continue;
      free[rr * cols + c] = 1;
    }
  }
  const reach = new Uint8Array(cols * rows);
  const queue: number[] = [];
  const blockedDoors: string[] = [];
  for (const op of ctx.scene.room.openings) {
    if (op.kind !== 'door') continue;
    const f = wallFrame(op.wall, ctx.W, ctx.D);
    const entry = along(f, op.offset_mm + op.width.value_mm / 2, r + step / 2);
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < free.length; i++) {
      if (!free[i]) continue;
      const p = centre(i % cols, Math.floor(i / cols));
      const d = Math.hypot(p.x - entry.x, p.y - entry.y);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    if (best < 0 || bestD > step * 2) {
      blockedDoors.push(op.id);
      continue;
    }
    if (!reach[best]) {
      reach[best] = 1;
      queue.push(best);
    }
  }
  while (queue.length) {
    const i = queue.pop()!;
    const c = i % cols;
    const rr = Math.floor(i / cols);
    const next = [
      c > 0 ? i - 1 : -1,
      c < cols - 1 ? i + 1 : -1,
      rr > 0 ? i - cols : -1,
      rr < rows - 1 ? i + cols : -1,
    ];
    for (const n of next) {
      if (n >= 0 && free[n] && !reach[n]) {
        reach[n] = 1;
        queue.push(n);
      }
    }
  }
  const reachable = (p: Point) => {
    for (let i = 0; i < reach.length; i++) {
      if (!reach[i]) continue;
      const q = centre(i % cols, Math.floor(i / cols));
      if (Math.hypot(q.x - p.x, q.y - p.y) <= r * 2) return true;
    }
    return false;
  };
  const unreachable: SceneObject[] = [];
  for (const o of ctx.scene.objects) {
    if (!blocksFloor(o)) continue;
    const points: Point[] = [];
    if (o.category === 'bed') {
      const span: [number, number] = [0, o.depth_mm / 2];
      points.push(accessPoint(o, 'left', 150, span), accessPoint(o, 'right', 150, span));
    } else if (o.category === 'side_table') {
      continue; // reached from the bed side, which BED-01 covers
    } else if (o.front_access !== 'none' || o.category === 'desk') {
      points.push(accessPoint(o, 'front', 150));
    } else continue;
    const ok =
      o.category === 'bed' && o.width_mm < DOUBLE_BED_MIN_WIDTH_MM
        ? points.some(reachable)
        : points.every(reachable);
    if (!ok) unreachable.push(o);
  }
  return {
    blockedDoors,
    unreachable,
    freeCells: free.reduce((a, b) => a + b, 0),
    reachCells: reach.reduce((a, b) => a + b, 0),
  };
}

function checkCirculation(ctx: Ctx) {
  const hasDoor = ctx.scene.room.openings.some((o) => o.kind === 'door');
  const rule = ctx.rules.path_width;
  if (!hasDoor) {
    push(ctx, {
      rule_id: 'H5-PATH',
      severity: 'info',
      basis: rule.basis,
      message: 'Add the room door to check walking paths.',
      object_ids: [],
      source: rule.source,
    });
    return;
  }
  const { blockedDoors, unreachable } = circulation(ctx);
  for (const id of blockedDoors) {
    push(ctx, {
      ...fromRule(rule),
      message: `There is no ${rule.value_mm} mm wide space to step into the room from this door.`,
      object_ids: [id],
      required_mm: rule.value_mm,
    });
  }
  for (const o of unreachable) {
    push(ctx, {
      ...fromRule(rule),
      message: `${o.label} cannot be reached from the door by a ${rule.value_mm} mm path.`,
      object_ids: [o.id],
      required_mm: rule.value_mm,
    });
  }
}

function checkRoom(ctx: Ctx) {
  const { room, ceiling } = ctx.scene;
  const minimum = ROOM_MINIMUMS[room.room_type];
  const heightState = room.ceiling_height.state;
  if (ceiling.style !== 'none') {
    if (ceiling.band_mm * 2 >= Math.min(ctx.W, ctx.D)) {
      push(ctx, {
        rule_id: 'CEIL-02',
        severity: 'error',
        basis: 'geometric',
        message:
          'The false ceiling band is wider than half the room, so it would close over the centre.',
        object_ids: [],
        measured_mm: ceiling.band_mm,
        required_mm: Math.floor(Math.min(ctx.W, ctx.D) / 2) - 1,
        source: 'Geometry: perimeter band against room size',
      });
    }
    if (ceiling.corner_radius_mm > ceiling.band_mm && ceiling.style === 'rounded_corners') {
      push(ctx, {
        rule_id: 'CEIL-03',
        severity: 'warning',
        basis: 'geometric',
        message: 'The corner radius is larger than the band, so the curve leaves the band.',
        object_ids: [],
        measured_mm: ceiling.corner_radius_mm,
        required_mm: ceiling.band_mm,
        source: 'Geometry: inner corner radius against band width',
      });
    }
    const beams = beamsOf(ctx.scene);
    // TB-8: a beam deeper than the drop breaks through the false ceiling unless it is boxed in.
    for (const b of beams) {
      if (b.depth_below.value_mm > ceiling.drop_mm) {
        push(ctx, {
          rule_id: 'CEIL-04',
          severity: 'warning',
          basis: 'geometric',
          message: `A beam hangs ${b.depth_below.value_mm} mm below the slab, more than the ${ceiling.drop_mm} mm drop: box it in or deepen the false ceiling.`,
          object_ids: [b.id],
          measured_mm: b.depth_below.value_mm,
          required_mm: ceiling.drop_mm,
          source: 'Geometry: beam depth below the slab against the false ceiling drop (D-TB-60)',
          depends_on_state: b.depth_below.state,
        });
      }
    }
    push(ctx, {
      rule_id: 'CEIL-04',
      severity: 'info',
      basis: 'geometric',
      message: beams.length
        ? 'Beams are checked against the drop; ceiling services (AC ducts, wiring, lights, access panels) are not modelled yet. Check them on site before fixing the drop.'
        : 'Services (AC ducts, wiring, lights, access panels) are not modelled yet. Check them on site before fixing the drop.',
      object_ids: [],
      source: beams.length
        ? 'Master prompt §8: flag service conflicts; ceiling services are not in the v2 scene'
        : 'Master prompt §8: flag service conflicts; services are not in the v1 scene',
    });
  }
  if (!minimum) return;
  const finished = room.ceiling_height.value_mm - (ceiling.style === 'none' ? 0 : ceiling.drop_mm);
  // TB-8: notches and columns are not floor area.
  const area =
    outlineArea(ctx.scene) -
    columnsOf(ctx.scene).reduce((a, c) => a + c.width.value_mm * c.depth.value_mm, 0);
  // The narrowest leg of an L-shaped room counts as its width; for a rectangle this is min(W, D).
  const narrowest = Math.min(
    ctx.W,
    ctx.D,
    ...notchRects(ctx.scene).flatMap(({ notch }) => [
      ctx.W - notch.width.value_mm,
      ctx.D - notch.depth.value_mm,
    ]),
  );
  const regulation = {
    rule_id: minimum.id,
    severity: 'warning' as const,
    basis: 'regulation' as const,
    source: minimum.source,
  };
  if (area < minimum.min_area_mm2) {
    push(ctx, {
      ...regulation,
      message: `Room area ${(area / 1e6).toFixed(2)} m² is below ${(minimum.min_area_mm2 / 1e6).toFixed(1)} m². Flag for professional review.`,
      object_ids: [room.id],
    });
  }
  if (narrowest < minimum.min_width_mm) {
    push(ctx, {
      ...regulation,
      message: `Room width is below ${minimum.min_width_mm} mm. Flag for professional review.`,
      object_ids: [room.id],
      measured_mm: narrowest,
      required_mm: minimum.min_width_mm,
    });
  }
  const needed =
    room.air_conditioned && minimum.ac_min_height_mm
      ? minimum.ac_min_height_mm
      : minimum.min_height_mm;
  if (finished < needed) {
    push(ctx, {
      ...regulation,
      rule_id: ceiling.style === 'none' ? minimum.id : 'CEIL-01',
      message: `Finished ceiling height ${finished} mm is below ${needed} mm${ceiling.style === 'none' ? '' : ' once the false ceiling drops'}. Flag for professional review.`,
      object_ids: [room.id],
      measured_mm: finished,
      required_mm: needed,
      depends_on_state: heightState,
    });
  }
}

// BEAM-01 and SRV-01 (TB-8, D-TB-60): Tatva assumptions, warnings only (F-11).

function checkBeams(ctx: Ctx) {
  const rule = ctx.rules.beam_clear;
  const H = ctx.scene.room.ceiling_height;
  for (const b of beamsOf(ctx.scene)) {
    const strip = rectPolygon(beamRect(ctx.scene, b));
    const clear = H.value_mm - b.depth_below.value_mm - rule.value_mm;
    for (const o of ctx.scene.objects) {
      const top = o.elevation_mm + o.height_mm;
      if (top <= clear || !overlaps(footprint(o), strip)) continue;
      push(ctx, {
        ...fromRule(rule),
        message: `${o.label} is ${top} mm tall under a beam with ${clear} mm clear below it.`,
        object_ids: [o.id, b.id],
        measured_mm: top,
        required_mm: clear,
        depends_on_state: weakestState([H.state, b.depth_below.state]),
      });
    }
  }
}

const SERVICE_LABEL: Record<string, string> = {
  switch_board: 'switch board',
  water: 'water point',
  drain: 'drain',
  ac_drain: 'AC drain',
  gas: 'gas point',
};

function checkServices(ctx: Ctx) {
  const rule = ctx.rules.service_gap;
  for (const s of servicesOf(ctx.scene)) {
    const t = s.position.value_mm;
    for (const o of ctx.scene.objects) {
      if (o.floor_layer) continue;
      if (s.height_mm < o.elevation_mm || s.height_mm > o.elevation_mm + o.height_mm) continue;
      const b = bounds(footprint(o));
      const across = s.wall === 'north' || s.wall === 'south';
      const gap =
        s.wall === 'north'
          ? b.minY
          : s.wall === 'south'
            ? ctx.D - b.maxY
            : s.wall === 'west'
              ? b.minX
              : ctx.W - b.maxX;
      const [lo, hi] = across ? [b.minX, b.maxX] : [b.minY, b.maxY];
      if (gap > rule.value_mm || t <= lo || t >= hi) continue;
      push(ctx, {
        ...fromRule(rule),
        message: `${o.label} covers the ${SERVICE_LABEL[s.kind] ?? s.kind} on the ${s.wall} wall.`,
        object_ids: [o.id, s.id],
        depends_on_state: s.position.state,
      });
    }
  }
}

function measurementStates(scene: DesignSceneV2) {
  const { room } = scene;
  const dims: { label: string; state: MeasurementState }[] = [
    { label: 'room width', state: room.width.state },
    { label: 'room depth', state: room.depth.state },
    { label: 'ceiling height', state: room.ceiling_height.state },
    ...room.openings.map((o) => ({ label: `${o.kind} width (${o.wall})`, state: o.width.state })),
    // TB-8: every v2 measurement counts for readiness (D-TB-60).
    ...room.notches.flatMap((n) => [
      { label: `cut-out width (${n.corner})`, state: n.width.state },
      { label: `cut-out depth (${n.corner})`, state: n.depth.state },
    ]),
    ...scene.structure.flatMap((e) =>
      e.kind === 'column'
        ? [
            { label: 'column width', state: e.width.state },
            { label: 'column depth', state: e.depth.state },
          ]
        : [{ label: 'beam depth', state: e.depth_below.state }],
    ),
    ...scene.services.map((s) => ({
      label: `${SERVICE_LABEL[s.kind] ?? s.kind} position (${s.wall})`,
      state: s.position.state,
    })),
  ];
  return dims;
}

function readiness(scene: DesignSceneV2, errors: number): ExecutionReadiness {
  const states = measurementStates(scene).map((d) => d.state);
  if (states.includes('estimated')) return 'concept_only';
  if (states.some((s) => s !== 'site_verified') || errors > 0) return 'needs_site_verification';
  return 'ready_for_review';
}

export interface ValidateOptions {
  /** The rule set to use as it is. Left out, the defaults with the scene's own allowed overrides
   * (`rulesForScene`). */
  rules?: RuleSet;
}

/**
 * Deterministic validation of a v1 or v2 scene. Same scene and rules, same report. A v1 scene is
 * upgraded first (lossless), so its findings are exactly the ones validator 1 gave (D-TB-58).
 */
export function validateScene(
  input: DesignSceneAny,
  options: ValidateOptions = {},
): ValidationReport {
  const scene = upgradeScene(input);
  const W = scene.room.width.value_mm;
  const D = scene.room.depth.value_mm;
  const ctx: Ctx = {
    scene,
    rules: options.rules ?? rulesForScene(scene),
    W,
    D,
    planState: weakestState([scene.room.width.state, scene.room.depth.state]),
    blockers: scene.objects.filter(blocksFloor).map((obj) => ({ obj, poly: footprint(obj) })),
    solids: solidPolygons(scene),
    findings: [],
  };
  checkOpeningsFit(ctx);
  checkBoundsAndCollisions(ctx);
  checkOpenings(ctx);
  checkClearances(ctx);
  checkCirculation(ctx);
  checkRoom(ctx);
  checkBeams(ctx);
  checkServices(ctx);
  const estimated = measurementStates(scene).filter((d) => d.state === 'estimated');
  if (estimated.length) {
    push(ctx, {
      rule_id: 'MEAS-01',
      severity: 'info',
      basis: 'geometric',
      message: `Estimated, not measured: ${estimated.map((d) => d.label).join(', ')}. This layout is a concept, not for ordering or building.`,
      object_ids: [],
      source:
        'TATVA-DOCS/24-AI-DESIGN-INTELLIGENCE/04 §5: no estimated dimension may drive anything cut, ordered or built',
      depends_on_state: 'estimated',
    });
  }
  const errors = ctx.findings.filter((f) => f.severity === 'error').length;
  const warnings = ctx.findings.filter((f) => f.severity === 'warning').length;
  return {
    engine: ENGINE,
    rules_version: RULES_VERSION,
    errors,
    warnings,
    findings: ctx.findings,
    readiness: readiness(scene, errors),
  };
}
