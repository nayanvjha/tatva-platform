import type { PlanCamera, PlanScene } from '@tatva/contracts';
import { pointInPolygon } from '../../geometry';
import { analysePlan, polygonCentroid } from '../analyse';
import { sceneLineImage, type LineImage } from '../scene-lines';
import type { BenchRoomSpec } from './index';
import { buildBenchPlan } from './index';

/**
 * IE-M5 step 2: one saved camera per benchmark room, and the room facts the arm runner's prompts
 * use. Pure and deterministic. The bench rooms carry no saved camera, so one is made by a fixed rule
 * rather than chosen by hand: a walk camera at eye height in the room the test product is for,
 * standing on the far side of the room from its first door (by id) and looking at that door, so the
 * picture shows the door and the walls either side of it. A room with no door looks along plan -y
 * from its centre. Every fact comes from the plan; nothing is measured by hand.
 */

/** Eye height of the benchmark camera: 1.5 m, the walk camera's standing height in the viewer. */
export const BENCH_EYE_MM = 1_500;
/** How far across the room from the door the eye stands, as a share of door-to-centre doubled. */
const ACROSS = 0.9;

export interface BenchGuideRoom {
  id: string;
  room_class: string;
  room_id: string;
  room_type: string;
  /** Inside size of the room (its inner floor outline's bounding box). */
  width_mm: number;
  depth_mm: number;
  wall_height_mm: number;
  doors: number;
  windows: number;
  camera: PlanCamera;
  camera_note: string;
  plan: PlanScene;
  /** The visible-line drawing from `camera` at a pixel size (the guide and the scoring reference). */
  draw: (size: { width_px: number; height_px: number }) => LineImage;
}

const compass = (dx: number, dy: number) =>
  Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'east' : 'west') : dy > 0 ? 'south' : 'north';

/** The benchmark camera and room facts for one bench room spec. */
export function benchGuideRoom(spec: BenchRoomSpec): BenchGuideRoom {
  const plan = buildBenchPlan(spec);
  const an = analysePlan(plan);
  const room =
    plan.rooms.find((r) => r.name === spec.product_room) ??
    plan.rooms.find((r) => r.type === 'master_bedroom') ??
    plan.rooms[0];
  if (!room) throw new Error(`${spec.id}: no room`);
  const geom = an.rooms.find((r) => r.room.id === room.id);
  const ring = geom && geom.inner_polygon.length >= 3 ? geom.inner_polygon : (geom?.polygon ?? []);
  if (ring.length < 3) throw new Error(`${spec.id}: room ${room.name} has no outline`);
  const xs = ring.map((p) => p.x);
  const ys = ring.map((p) => p.y);
  const centre = polygonCentroid(ring);
  const mine = an.openings
    .filter((o) => o.sides.includes(room.id) && o.centre)
    .sort((a, b) => (a.opening.id < b.opening.id ? -1 : 1));
  const doors = mine.filter((o) => o.opening.kind !== 'window');
  const door = doors[0];
  let eye = centre;
  let yaw = 180;
  let note: string;
  if (door?.centre) {
    const c = door.centre;
    const across = {
      x: c.x + 2 * ACROSS * (centre.x - c.x),
      y: c.y + 2 * ACROSS * (centre.y - c.y),
    };
    eye = pointInPolygon(across, ring) ? across : centre;
    const dx = c.x - eye.x;
    const dy = c.y - eye.y;
    yaw = Math.round(((Math.atan2(dx, dy) * 180) / Math.PI) * 10) / 10;
    note =
      `eye level (${BENCH_EYE_MM / 1000} m), standing ${(Math.hypot(dx, dy) / 1000).toFixed(1)} m ` +
      `from the door on the ${compass(dx, dy)} side, looking straight at it`;
  } else {
    note = `eye level (${BENCH_EYE_MM / 1000} m), standing in the middle of the room, looking north`;
  }
  const camera: PlanCamera = {
    name: 'IE-M5 bench',
    level_id: room.level_id,
    kind: 'walk',
    target: { x_mm: Math.round(eye.x), y_mm: Math.round(eye.y), z_mm: BENCH_EYE_MM },
    yaw_deg: yaw,
    pitch_deg: 0,
    distance_mm: null,
    eye: { x_mm: Math.round(eye.x), y_mm: Math.round(eye.y), z_mm: BENCH_EYE_MM },
  };
  return {
    id: spec.id,
    room_class: spec.room_class,
    room_id: room.id,
    room_type: room.type,
    width_mm: Math.round(Math.max(...xs) - Math.min(...xs)),
    depth_mm: Math.round(Math.max(...ys) - Math.min(...ys)),
    wall_height_mm: plan.wall_height.value_mm,
    doors: doors.length,
    windows: mine.length - doors.length,
    camera,
    camera_note: note,
    plan,
    draw: (size) => sceneLineImage(plan, camera, { ...size, mode: 'visible' }),
  };
}
