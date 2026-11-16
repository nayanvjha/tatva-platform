import type { Facing, PlanScene } from '@tatva/contracts';
import { type Point, pointInPolygon } from '../geometry';
import { interiorPoint, type PlanAnalysis, type RoomGeom } from './analyse';
import { roomSize, type SimpleUnits } from './display-units';
import { planNorth } from './model';

/**
 * BF-100 (D-BF-1000, REVIEW): the five 3D view presets of the simple workspace, worked out from the
 * same plan and `analysePlan` result as the 2D view. Pure: no three.js. Every camera is in scene
 * metres (scene x is plan x, scene z is plan y, y is up). An orbit camera sits `distance` from its
 * `target` at `yaw` (the direction from the target to the camera, measured from +z towards +x) and
 * `pitch` above level. A walk camera stands at `eye` looking along `yaw` (the look direction,
 * measured the same way), tilted by `pitch`.
 */

export type ViewPresetId = 'above' | 'front' | 'living' | 'bedroom' | 'walk';

export const VIEW_PRESET_IDS: readonly ViewPresetId[] = [
  'above',
  'front',
  'living',
  'bedroom',
  'walk',
] as const;

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface PresetCamera {
  kind: 'orbit' | 'walk';
  /** Orbit: the point turned about. Walk: the point looked at, for reference. */
  target: Vec3;
  yaw: number;
  pitch: number;
  /** Orbit only: metres from the target. */
  distance?: number;
  /** Walk only: where the eye stands. */
  eye?: Vec3;
  /** Orbit only: the distance is for a square view; a tall (phone) view moves back to fit. */
  fit?: boolean;
}

export type PresetResult = { camera: PresetCamera; roomId?: string } | { unavailable: string };

export interface BedroomChoice {
  roomId: string;
  name: string;
  camera: PresetCamera;
}

/** A room's label in 3D: its name and size at the floor's inside point. */
export interface RoomLabel3D {
  roomId: string;
  name: string;
  /** Width by depth in the person's units, as the 2D labels say it. */
  size: string;
  /** Floor area, for label priority (larger rooms first). */
  area_mm2: number;
  x: number;
  z: number;
}

export interface ViewPresets {
  above: PresetResult;
  front: PresetResult;
  living: PresetResult;
  /** The default bedroom (the master bedroom, else the first by name). */
  bedroom: PresetResult;
  /** Every bedroom by name, each with its camera (a choice shows when there are two or more). */
  bedrooms: BedroomChoice[];
  walk: PresetResult;
  labels: RoomLabel3D[];
}

/** The reasons a preset cannot be shown, word for word (copy deck `view3d.*`). */
export const VIEW_PRESET_REASONS = {
  noFront: 'Tell Tatva which way the front of the house faces to see the front view.',
  noLiving: 'This design has no living room.',
  noBedroom: 'This design has no bedroom.',
  emptyFloor: 'This floor has no rooms yet.',
} as const;

/**
 * D-BF-1001 (estimates, REVIEW): camera numbers. Eye height is the existing walk height. The rest
 * are Tatva working values chosen by eye on generated homes, not from a source.
 */
export const VIEW_PRESET_NUMBERS = {
  /** Eye height in metres (the walk view's 1,600 mm). */
  eyeHeightM: 1.6,
  /** "From above": about 83 degrees down (straight down hides the walls' height). */
  abovePitch: 1.45,
  /** "From above": distance per metre of the floor's larger side, so the floor fits a 45 degree view. */
  aboveFit: 1.4,
  /** "Front": the least distance from the front face, metres. */
  frontMinM: 4,
  /** "Front": half the walk view's 70 degree height, for fitting the front's width. */
  frontHalfFovRad: (35 * Math.PI) / 180,
  /** Room views: how far in front of the opposite wall the eye stands, metres. */
  wallGapM: 0.6,
  /** Walk: how far inside the main door the eye starts, metres. */
  doorStepM: 0.8,
  /** A main door is at least this wide (the existing walk rule). */
  mainDoorMm: 1_000,
} as const;

const BEDROOM_TYPES = new Set(['bedroom', 'master_bedroom', 'kids_bedroom']);
const K = 1 / 1_000;

const unit = (p: Point): Point => {
  const l = Math.hypot(p.x, p.y);
  return l > 1e-9 ? { x: p.x / l, y: p.y / l } : { x: 0, y: 1 };
};
/** The yaw of a direction on the sheet (x right, y down), as the 3D view measures it. */
const yawOf = (d: Point) => Math.atan2(d.x, d.y);

/** A compass direction as a unit vector on the sheet, given true north's bearing from the top. */
export function compassOnSheet(dir: Facing, northBearingDeg: number): Point {
  const b = (northBearingDeg * Math.PI) / 180;
  const n = { x: Math.sin(b), y: -Math.cos(b) };
  const e = { x: -n.y, y: n.x };
  switch (dir) {
    case 'north':
      return n;
    case 'east':
      return e;
    case 'south':
      return { x: -n.x, y: -n.y };
    default:
      return { x: -e.x, y: -e.y };
  }
}

/** The main entrance door: a door at least 1,000 mm wide, on an outside wall when there is one. */
function mainDoor(an: PlanAnalysis) {
  const wide = an.openings.filter(
    (o) =>
      o.opening.kind === 'door' &&
      o.opening.width_mm >= VIEW_PRESET_NUMBERS.mainDoorMm &&
      o.centre &&
      o.wall,
  );
  return wide.find((o) => o.sides[0] === null || o.sides[1] === null) ?? wide[0] ?? null;
}

/** The wall normal at an opening, pointing away from `inside`. */
function outwardAt(o: { centre: Point | null; wall: { dir: Point } | null }, inside: Point): Point {
  const d = o.wall!.dir;
  const n = { x: -d.y, y: d.x };
  const c = o.centre!;
  return n.x * (inside.x - c.x) + n.y * (inside.y - c.y) > 0 ? { x: -n.x, y: -n.y } : n;
}

/** The nearest distance from `p` along `d` to the polygon's edge (Infinity if none). */
function rayToEdge(p: Point, d: Point, poly: readonly Point[]): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const den = d.x * ey - d.y * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = ((a.x - p.x) * ey - (a.y - p.y) * ex) / den;
    const s = ((a.x - p.x) * d.y - (a.y - p.y) * d.x) / den;
    if (t > 1 && s >= 0 && s <= 1 && t < best) best = t;
  }
  return best;
}

const floorOf = (r: RoomGeom): Point[] =>
  r.inner_polygon.length >= 3 ? r.inner_polygon : (r.polygon ?? []);

/**
 * A room view: the eye 1.6 m up, near the wall opposite the room's largest window or door, looking
 * back across the room towards it. Without openings: from one end of the room's longer side.
 */
function roomCamera(r: RoomGeom, an: PlanAnalysis): PresetCamera {
  const N = VIEW_PRESET_NUMBERS;
  // Rays run on the centre-line outline (an opening's centre lies on it); the eye must end up on
  // the floor inside the wall faces.
  const floor = floorOf(r);
  const outline = r.polygon ?? floor;
  const mid = interiorPoint(floor);
  const opening = an.openings
    .filter((o) => o.centre && o.wall && (o.sides[0] === r.room.id || o.sides[1] === r.room.id))
    .sort((a, b) => b.opening.width_mm - a.opening.width_mm)[0];
  let eye: Point = mid;
  let look: Point = { x: 0, y: 1 };
  if (opening) {
    // `outwardAt` points away from the room's middle, so its reverse points into the room.
    const away = outwardAt(opening, mid);
    const into = { x: -away.x, y: -away.y };
    const c = opening.centre!;
    const t = rayToEdge(c, into, outline);
    if (Number.isFinite(t)) {
      const back = Math.max(t * 0.5, t - N.wallGapM * 1_000);
      eye = { x: c.x + into.x * back, y: c.y + into.y * back };
      look = { x: -into.x, y: -into.y };
    }
  } else if (outline.length >= 3) {
    const xs = outline.map((p) => p.x);
    const ys = outline.map((p) => p.y);
    const w = Math.max(...xs) - Math.min(...xs);
    const h = Math.max(...ys) - Math.min(...ys);
    const along = w >= h ? { x: 1, y: 0 } : { x: 0, y: 1 };
    const t = rayToEdge(mid, { x: -along.x, y: -along.y }, outline);
    if (Number.isFinite(t)) {
      const back = Math.max(0, t - N.wallGapM * 1_000);
      eye = { x: mid.x - along.x * back, y: mid.y - along.y * back };
      look = along;
    }
  }
  if (floor.length >= 3 && !pointInPolygon(eye, floor)) eye = mid;
  return {
    kind: 'walk',
    eye: { x: eye.x * K, y: N.eyeHeightM, z: eye.y * K },
    target: { x: mid.x * K, y: N.eyeHeightM, z: mid.y * K },
    yaw: yawOf(look),
    pitch: 0,
  };
}

/**
 * The five presets for the floor shown. `facing` is the way the front of the house faces (the
 * person's answer, else the plan's own); it is placed on the sheet with the plan's north. When
 * either is unknown, the side with the main entrance door is the front.
 */
export function viewPresets(
  plan: PlanScene,
  an: PlanAnalysis,
  facing: Facing | null,
  units: SimpleUnits,
): ViewPresets {
  const N = VIEW_PRESET_NUMBERS;
  const rooms = an.rooms.filter((r) => r.polygon && r.polygon.length >= 3);
  const labels: RoomLabel3D[] = rooms.map((r) => {
    const poly = r.polygon!;
    const p = interiorPoint(poly);
    const xs = poly.map((q) => q.x);
    const ys = poly.map((q) => q.y);
    return {
      roomId: r.room.id,
      name: r.room.name,
      size: roomSize(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), units),
      area_mm2: r.net_area_mm2,
      x: p.x * K,
      z: p.y * K,
    };
  });
  if (!rooms.length || !plan.nodes.length) {
    const none = { unavailable: VIEW_PRESET_REASONS.emptyFloor };
    return {
      above: none,
      front: none,
      living: none,
      bedroom: none,
      bedrooms: [],
      walk: none,
      labels,
    };
  }

  // The floor's box from its wall nodes (the 3D view frames the same box).
  const xs = plan.nodes.map((n) => n.x_mm);
  const ys = plan.nodes.map((n) => n.y_mm);
  const c = {
    x: (Math.min(...xs) + Math.max(...xs)) / 2,
    y: (Math.min(...ys) + Math.max(...ys)) / 2,
  };
  const spanM = Math.max(
    (Math.max(...xs) - Math.min(...xs)) * K,
    (Math.max(...ys) - Math.min(...ys)) * K,
    4,
  );

  // The front: the facing on the sheet, else the main door's outside.
  const north = planNorth(plan);
  const door = mainDoor(an);
  let front: Point | null = null;
  if (facing && north) front = compassOnSheet(facing, north.bearing_deg);
  else if (door) front = outwardAt(door, c);

  const above: PresetResult = {
    camera: {
      kind: 'orbit',
      target: { x: c.x * K, y: 0, z: c.y * K },
      // With a front, it is at the bottom of the screen; else the sheet's own way up.
      yaw: front ? yawOf(front) : 0,
      pitch: N.abovePitch,
      distance: spanM * N.aboveFit,
      fit: true,
    },
  };

  let frontPreset: PresetResult = { unavailable: VIEW_PRESET_REASONS.noFront };
  if (front) {
    const f = unit(front);
    const side = { x: -f.y, y: f.x };
    let depth = -Infinity;
    let lo = Infinity;
    let hi = -Infinity;
    for (const n of plan.nodes) {
      const dx = n.x_mm - c.x;
      const dy = n.y_mm - c.y;
      depth = Math.max(depth, dx * f.x + dy * f.y);
      const s = dx * side.x + dy * side.y;
      lo = Math.min(lo, s);
      hi = Math.max(hi, s);
    }
    const widthM = (hi - lo) * K;
    const face = { x: c.x + f.x * depth, y: c.y + f.y * depth };
    const stand = Math.max(N.frontMinM, (widthM / 2 / Math.tan(N.frontHalfFovRad)) * 1.1);
    frontPreset = {
      camera: {
        kind: 'walk',
        eye: { x: face.x * K + f.x * stand, y: N.eyeHeightM, z: face.y * K + f.y * stand },
        target: { x: face.x * K, y: N.eyeHeightM, z: face.y * K },
        yaw: yawOf({ x: -f.x, y: -f.y }),
        pitch: 0,
      },
    };
  }

  const living = rooms
    .filter((r) => r.room.type === 'living')
    .sort((a, b) => b.net_area_mm2 - a.net_area_mm2)[0];
  const livingPreset: PresetResult = living
    ? { camera: roomCamera(living, an), roomId: living.room.id }
    : { unavailable: VIEW_PRESET_REASONS.noLiving };

  const byName = (a: RoomGeom, b: RoomGeom) =>
    a.room.name.localeCompare(b.room.name, 'en', { numeric: true });
  const beds = rooms.filter((r) => BEDROOM_TYPES.has(r.room.type)).sort(byName);
  const largest = (list: RoomGeom[]) =>
    [...list].sort((a, b) => b.net_area_mm2 - a.net_area_mm2)[0];
  const master =
    largest(beds.filter((r) => r.room.type === 'master_bedroom')) ??
    largest(beds.filter((r) => /\bmaster\b/i.test(r.room.name))) ??
    beds[0];
  const bedrooms: BedroomChoice[] = beds.map((r) => ({
    roomId: r.room.id,
    name: r.room.name,
    camera: roomCamera(r, an),
  }));
  const bedroomPreset: PresetResult = master
    ? {
        camera: bedrooms.find((b) => b.roomId === master.room.id)!.camera,
        roomId: master.room.id,
      }
    : { unavailable: VIEW_PRESET_REASONS.noBedroom };

  // Walk: from just inside the main door, looking in; else from the middle of the largest room.
  let walkEye: Point;
  let walkLook: Point = { x: 0, y: 1 };
  if (door) {
    const out = outwardAt(door, c);
    const step = N.doorStepM * 1_000;
    walkEye = { x: door.centre!.x - out.x * step, y: door.centre!.y - out.y * step };
    walkLook = { x: -out.x, y: -out.y };
  } else {
    walkEye = interiorPoint(floorOf(largest(rooms)!));
  }
  const walk: PresetResult = {
    camera: {
      kind: 'walk',
      eye: { x: walkEye.x * K, y: N.eyeHeightM, z: walkEye.y * K },
      target: { x: c.x * K, y: N.eyeHeightM, z: c.y * K },
      yaw: yawOf(walkLook),
      pitch: 0,
    },
  };

  return {
    above,
    front: frontPreset,
    living: livingPreset,
    bedroom: bedroomPreset,
    bedrooms,
    walk,
    labels,
  };
}
