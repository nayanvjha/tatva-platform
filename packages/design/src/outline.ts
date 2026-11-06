import {
  DESIGN_SCENE_V2_SCHEMA_VERSION,
  type DesignScene,
  type DesignSceneAny,
  type DesignSceneV2,
  type RoomCorner,
  type RoomNotch,
  type ServicePoint,
  type StructureBeam,
  type StructureColumn,
  type WallSide,
} from '@tatva/contracts';
import {
  GEOMETRIC_TOLERANCE_MM,
  type LocalRect,
  type Point,
  type Polygon,
  overlaps,
  polygonInsideRect,
} from './geometry';

/**
 * Scene v2 (TB-8, D-TB-55, D-TB-59): the room is the v1 rectangle with up to four corner notches
 * cut out, so every shape here is still an axis-aligned rectangle and the convex SAT in geometry.ts
 * still answers every test. Coordinates as in v1: origin at the north-west inner corner, x east,
 * y south, millimetres.
 */

/** v1 to v2, lossless and pure (D-TB-58): a rectangle with no notches, structure, services or
 * overrides. A v2 scene comes back as it is. */
export function upgradeScene(scene: DesignSceneAny): DesignSceneV2 {
  if (scene.schema_version === DESIGN_SCENE_V2_SCHEMA_VERSION) return scene;
  return {
    schema_version: DESIGN_SCENE_V2_SCHEMA_VERSION,
    units: scene.units,
    room: { ...scene.room, shape: 'rectangle', notches: [], wall_thickness_mm: null },
    ceiling: scene.ceiling,
    objects: scene.objects,
    structure: [],
    services: [],
    rule_overrides: [],
    origin: scene.origin,
  };
}

/** True when the scene uses anything a v1 scene cannot hold. */
export function usesV2Parts(scene: DesignSceneAny): boolean {
  if (scene.schema_version !== DESIGN_SCENE_V2_SCHEMA_VERSION) return false;
  return (
    scene.room.shape !== 'rectangle' ||
    scene.room.notches.length > 0 ||
    scene.room.wall_thickness_mm !== null ||
    scene.structure.length > 0 ||
    scene.services.length > 0 ||
    scene.rule_overrides.length > 0
  );
}

/** v2 to v1 when nothing v2-only is used (D-TB-56), else null. A v1 scene comes back as it is. */
export function downgradeScene(scene: DesignSceneAny): DesignScene | null {
  if (scene.schema_version !== DESIGN_SCENE_V2_SCHEMA_VERSION) return scene;
  if (usesV2Parts(scene)) return null;
  const { notches: _n, wall_thickness_mm: _t, shape: _s, ...room } = scene.room;
  return {
    schema_version: 1,
    units: scene.units,
    room: { ...room, shape: 'rectangle' },
    ceiling: scene.ceiling,
    objects: scene.objects,
    origin: scene.origin,
  };
}

// ---------------------------------------------------------------------------------------------
// Parts of a v2 scene, empty for v1

export function notchesOf(scene: DesignSceneAny): readonly RoomNotch[] {
  return scene.schema_version === DESIGN_SCENE_V2_SCHEMA_VERSION ? scene.room.notches : [];
}
export function columnsOf(scene: DesignSceneAny): StructureColumn[] {
  return scene.schema_version === DESIGN_SCENE_V2_SCHEMA_VERSION
    ? scene.structure.filter((s): s is StructureColumn => s.kind === 'column')
    : [];
}
export function beamsOf(scene: DesignSceneAny): StructureBeam[] {
  return scene.schema_version === DESIGN_SCENE_V2_SCHEMA_VERSION
    ? scene.structure.filter((s): s is StructureBeam => s.kind === 'beam')
    : [];
}
export function servicesOf(scene: DesignSceneAny): readonly ServicePoint[] {
  return scene.schema_version === DESIGN_SCENE_V2_SCHEMA_VERSION ? scene.services : [];
}

export const rectPolygon = (r: LocalRect): Polygon => [
  { x: r.minX, y: r.minY },
  { x: r.maxX, y: r.minY },
  { x: r.maxX, y: r.maxY },
  { x: r.minX, y: r.maxY },
];

/** The rectangle a notch removes, in plan coordinates. */
export function notchRect(scene: DesignSceneAny, n: RoomNotch): LocalRect {
  const W = scene.room.width.value_mm;
  const D = scene.room.depth.value_mm;
  const w = n.width.value_mm;
  const d = n.depth.value_mm;
  const west = n.corner === 'nw' || n.corner === 'sw';
  const north = n.corner === 'nw' || n.corner === 'ne';
  return {
    minX: west ? 0 : W - w,
    maxX: west ? w : W,
    minY: north ? 0 : D - d,
    maxY: north ? d : D,
  };
}

export function notchRects(scene: DesignSceneAny): { notch: RoomNotch; rect: LocalRect }[] {
  return notchesOf(scene).map((notch) => ({ notch, rect: notchRect(scene, notch) }));
}

export function columnRect(c: StructureColumn): LocalRect {
  const hw = c.width.value_mm / 2;
  const hd = c.depth.value_mm / 2;
  return { minX: c.x_mm - hw, maxX: c.x_mm + hw, minY: c.y_mm - hd, maxY: c.y_mm + hd };
}

/** The plan strip under a beam, across the whole room. */
export function beamRect(scene: DesignSceneAny, b: StructureBeam): LocalRect {
  const half = b.width_mm / 2;
  return b.axis === 'x'
    ? {
        minX: 0,
        maxX: scene.room.width.value_mm,
        minY: b.offset_mm - half,
        maxY: b.offset_mm + half,
      }
    : {
        minX: b.offset_mm - half,
        maxX: b.offset_mm + half,
        minY: 0,
        maxY: scene.room.depth.value_mm,
      };
}

/** Floor nothing may stand on: notches (outside the room) and columns. Empty for v1. */
export function solidPolygons(scene: DesignSceneAny): Polygon[] {
  return [
    ...notchRects(scene).map((n) => rectPolygon(n.rect)),
    ...columnsOf(scene).map((c) => rectPolygon(columnRect(c))),
  ];
}

const CORNER_ORDER: RoomCorner[] = ['nw', 'ne', 'se', 'sw'];

/**
 * The room outline: clockwise on the plan (x east, y south), starting at the north-west corner.
 * Four points for a rectangle; each notch replaces its corner point with three.
 */
export function roomOutline(scene: DesignSceneAny): Polygon {
  const W = scene.room.width.value_mm;
  const D = scene.room.depth.value_mm;
  const by = new Map(notchesOf(scene).map((n) => [n.corner, n]));
  const out: Point[] = [];
  for (const corner of CORNER_ORDER) {
    const n = by.get(corner);
    const w = n?.width.value_mm ?? 0;
    const d = n?.depth.value_mm ?? 0;
    switch (corner) {
      case 'nw':
        out.push(...(n ? [p(0, d), p(w, d), p(w, 0)] : [p(0, 0)]));
        break;
      case 'ne':
        out.push(...(n ? [p(W - w, 0), p(W - w, d), p(W, d)] : [p(W, 0)]));
        break;
      case 'se':
        out.push(...(n ? [p(W, D - d), p(W - w, D - d), p(W - w, D)] : [p(W, D)]));
        break;
      case 'sw':
        out.push(...(n ? [p(w, D), p(w, D - d), p(0, D - d)] : [p(0, D)]));
        break;
    }
  }
  return out;
}
const p = (x: number, y: number): Point => ({ x, y });

/** Floor area inside the outline (the bounding rectangle less its notches), mm². */
export function outlineArea(scene: DesignSceneAny): number {
  const W = scene.room.width.value_mm;
  const D = scene.room.depth.value_mm;
  return W * D - notchesOf(scene).reduce((a, n) => a + n.width.value_mm * n.depth.value_mm, 0);
}

/**
 * Usable floor: inside the bounding rectangle, not inside any notch and not inside any column.
 * Touching a notch wall or a column face is allowed (the 1 mm tolerance of v1).
 */
export function polygonOnUsableFloor(poly: Polygon, scene: DesignSceneAny): boolean {
  if (!polygonInsideRect(poly, scene.room.width.value_mm, scene.room.depth.value_mm)) return false;
  return !solidPolygons(scene).some((s) => overlaps(poly, s, GEOMETRIC_TOLERANCE_MM));
}

/** The point test for the same floor. */
export function pointOnUsableFloor(pt: Point, scene: DesignSceneAny): boolean {
  const W = scene.room.width.value_mm;
  const D = scene.room.depth.value_mm;
  if (pt.x < 0 || pt.y < 0 || pt.x > W || pt.y > D) return false;
  const inside = (r: LocalRect) => pt.x > r.minX && pt.x < r.maxX && pt.y > r.minY && pt.y < r.maxY;
  return (
    !notchRects(scene).some((n) => inside(n.rect)) &&
    !columnsOf(scene).some((c) => inside(columnRect(c)))
  );
}

/**
 * The solid stretch of a wall of the bounding rectangle, in mm from the wall's start (north and
 * south walls start at x 0, east and west walls at y 0). A notch at either end of the wall removes
 * its length there; for v1 it is the whole wall.
 */
export function wallSpan(
  scene: DesignSceneAny,
  wall: WallSide,
): { from_mm: number; to_mm: number } {
  const W = scene.room.width.value_mm;
  const D = scene.room.depth.value_mm;
  const len = wall === 'north' || wall === 'south' ? W : D;
  const by = new Map(notchesOf(scene).map((n) => [n.corner, n]));
  const [startCorner, endCorner]: [RoomCorner, RoomCorner] =
    wall === 'north'
      ? ['nw', 'ne']
      : wall === 'south'
        ? ['sw', 'se']
        : wall === 'west'
          ? ['nw', 'sw']
          : ['ne', 'se'];
  const cut = (n: RoomNotch | undefined) =>
    n ? (wall === 'north' || wall === 'south' ? n.width.value_mm : n.depth.value_mm) : 0;
  return { from_mm: cut(by.get(startCorner)), to_mm: len - cut(by.get(endCorner)) };
}
