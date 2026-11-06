import type { DesignSceneAny } from '@tatva/contracts';
import { footprint, type Point, type Polygon } from './geometry';
import { libraryMaterial } from './library';
import { beamRect, beamsOf, columnRect, columnsOf, rectPolygon, roomOutline } from './outline';

/**
 * A 3D view computed from the same scene graph as the plan (master prompt §10: "2D and 3D
 * consistent within supported scope"). Each object is an extruded footprint drawn in a fixed
 * isometric projection with painter's ordering; walls are drawn at their real height. It is a
 * massing view, not a render: no textures, light or shadows (that is the visualisation stage).
 */

export interface Face {
  object_id: string | null;
  points: Point[];
  fill: string;
  shade: number;
}

const COS = Math.cos(Math.PI / 6);
const SIN = Math.sin(Math.PI / 6);

/** Isometric projection of a plan point at height z, after turning the room by `turn` quarter turns. */
export function project(
  p: { x: number; y: number; z: number },
  W: number,
  D: number,
  turn = 0,
): Point {
  let x = p.x;
  let y = p.y;
  for (let i = 0; i < turn % 4; i++) {
    const nx = (i % 2 === 0 ? D : W) - y;
    y = x;
    x = nx;
  }
  return { x: (x - y) * COS, y: (x + y) * SIN - p.z };
}

/** Columns and beams (TB-8, D-TB-65) are drawn as plain boxes in the structure colour; their faces
 * carry the element's id as `object_id`. */
export const STRUCTURE_FILL = '#D8D2C6';

export function isometricFaces(scene: DesignSceneAny, turn = 0): Face[] {
  const W = scene.room.width.value_mm;
  const D = scene.room.depth.value_mm;
  const H = scene.room.ceiling_height.value_mm;
  const pr = (x: number, y: number, z: number) => project({ x, y, z }, W, D, turn);
  const faces: Face[] = [];
  const floor = libraryMaterial(scene.room.floor_material_id)?.swatch_hex ?? '#E9E3D7';
  const wall = libraryMaterial(scene.room.wall_material_id)?.swatch_hex ?? '#F2ECDF';
  faces.push({
    object_id: null,
    // The outline: the rectangle, less any notches (TB-8).
    points: roomOutline(scene).map((p) => pr(p.x, p.y, 0)),
    fill: floor,
    shade: 0,
  });
  // The two back walls for the current view direction stay visible; the near two are left open.
  const corners = [
    { x: 0, y: 0 },
    { x: W, y: 0 },
    { x: W, y: D },
    { x: 0, y: D },
  ];
  const at = (i: number) => corners[(((i - turn) % 4) + 4) % 4]!;
  const back: [Point, Point][] = [
    [at(3), at(0)],
    [at(0), at(1)],
  ];
  for (const [a, b] of back) {
    faces.push({
      object_id: null,
      points: [pr(a.x, a.y, 0), pr(b.x, b.y, 0), pr(b.x, b.y, H), pr(a.x, a.y, H)],
      fill: wall,
      shade: 0.06,
    });
  }
  const depthKey = (x: number, y: number) => project({ x, y, z: 0 }, W, D, turn).y;
  const solids: {
    id: string;
    poly: Polygon;
    z0: number;
    z1: number;
    fill: string;
    low: boolean;
  }[] = [
    ...scene.objects.map((o) => ({
      id: o.id,
      poly: footprint(o),
      z0: o.elevation_mm,
      z1: o.elevation_mm + o.height_mm,
      fill: libraryMaterial(o.material_id)?.swatch_hex ?? '#BDB5A6',
      low: o.floor_layer,
    })),
    ...columnsOf(scene).map((c) => ({
      id: c.id,
      poly: rectPolygon(columnRect(c)),
      z0: 0,
      z1: H,
      fill: STRUCTURE_FILL,
      low: false,
    })),
    ...beamsOf(scene).map((b) => ({
      id: b.id,
      poly: rectPolygon(beamRect(scene, b)),
      z0: Math.max(0, H - b.depth_below.value_mm),
      z1: H,
      fill: STRUCTURE_FILL,
      low: false,
    })),
  ];
  const boxes = solids
    .map((s) => {
      const key = Math.max(...s.poly.map((p) => depthKey(p.x, p.y))) + (s.low ? -1e6 : 0);
      return { s, key };
    })
    .sort((a, b) => a.key - b.key);
  for (const { s: box } of boxes) {
    const { poly, fill, z0, z1 } = box;
    const sides = poly
      .map((a, i) => [a, poly[(i + 1) % poly.length]!] as const)
      .sort(
        (s, t) =>
          depthKey((s[0].x + s[1].x) / 2, (s[0].y + s[1].y) / 2) -
          depthKey((t[0].x + t[1].x) / 2, (t[0].y + t[1].y) / 2),
      );
    for (const [a, b] of sides) {
      faces.push({
        object_id: box.id,
        points: [pr(a.x, a.y, z0), pr(b.x, b.y, z0), pr(b.x, b.y, z1), pr(a.x, a.y, z1)],
        fill,
        shade: Math.abs(a.x - b.x) > Math.abs(a.y - b.y) ? 0.18 : 0.3,
      });
    }
    faces.push({ object_id: box.id, points: poly.map((p) => pr(p.x, p.y, z1)), fill, shade: 0 });
  }
  return faces;
}
