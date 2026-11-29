// Writes the fixed benchmark home (W0.07, WP-06; extended by W1.02):
//   src/plan/fixtures/benchmark-home.json, from the built engine. Run with
//   `pnpm --filter @tatva/design build && node packages/design/scripts/benchmark-home.mjs`.
// A 30 by 40 ft plot (9,144 by 12,192 mm), a 2BHK with a TV wall in the living room, a wardrobe
// wall in the main bedroom, an L-shaped kitchen and one custom piece (the person's own item).
// Every room, wall and piece is made through the engine's own commands, so the file is a scene
// the editor itself could have saved. It holds no personal data.
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const design = require('../dist/index.js');
const { PlanScene } = require('@tatva/contracts');

const out = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'src',
  'plan',
  'fixtures',
  'benchmark-home.json',
);

let plan = design.createBlankPlan('Tatva benchmark home (30x40 ft, 2BHK)');
const apply = (c) => (plan = design.applyPlanCommand(plan, c));
const furnish = (c) => (plan = design.applyFurnitureCommand(plan, c));

apply({ type: 'set_plot', width_mm: 9_144, depth_mm: 12_192, source: 'user' });

// Rooms, in millimetres from the plot's top-left corner (front setback 1,500 mm, side 600 mm).
const rooms = [
  ['Living room', 'living', 600, 1_500, 4_200, 4_500],
  ['Kitchen', 'kitchen', 4_800, 1_500, 3_600, 3_300],
  ['Passage', 'other', 4_800, 4_800, 3_600, 1_200],
  ['Main bedroom', 'master_bedroom', 600, 6_000, 4_200, 3_600],
  ['Bedroom 2', 'bedroom', 4_800, 6_000, 3_600, 3_600],
  ['Bathroom 1', 'bathroom', 2_400, 9_600, 2_400, 1_800],
  ['Bathroom 2', 'bathroom', 4_800, 9_600, 2_100, 1_800],
];
for (const [name, room_type, x_mm, y_mm, w_mm, h_mm] of rooms) {
  apply({ type: 'add_rect_room', name, room_type, x_mm, y_mm, w_mm, h_mm, source: 'user' });
}

const node = (id) => plan.nodes.find((n) => n.id === id);
/** The wall that runs through both points (axis-aligned walls only, as every wall here is). */
function wallThrough(p, q) {
  const on = (w, pt) => {
    const a = node(w.a);
    const b = node(w.b);
    const minX = Math.min(a.x_mm, b.x_mm);
    const maxX = Math.max(a.x_mm, b.x_mm);
    const minY = Math.min(a.y_mm, b.y_mm);
    const maxY = Math.max(a.y_mm, b.y_mm);
    return (
      (a.x_mm === b.x_mm && pt.x === a.x_mm && pt.y >= minY && pt.y <= maxY) ||
      (a.y_mm === b.y_mm && pt.y === a.y_mm && pt.x >= minX && pt.x <= maxX)
    );
  };
  const w = plan.walls.find((wall) => on(wall, p) && on(wall, q));
  if (!w) throw new Error(`no wall through ${JSON.stringify([p, q])}`);
  const a = node(w.a);
  const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
  return { wall: w, offset: Math.abs(mid.x - a.x_mm) + Math.abs(mid.y - a.y_mm) };
}
function opening(kind, p, q, width_mm, extra = {}) {
  const { wall, offset } = wallThrough(p, q);
  apply({
    type: 'add_opening',
    opening: {
      wall_id: wall.id,
      kind,
      offset_mm: Math.round(offset),
      width_mm,
      height_mm: kind === 'window' ? 1_200 : 2_100,
      sill_mm: kind === 'window' ? 900 : 0,
      swing: kind === 'door' ? 'left' : 'none',
      side: 1,
      source: 'user',
      ...extra,
    },
  });
}

const DOOR_SIDE = -1;
const BATH_SIDE = -1;
// Doors: main door, kitchen, passage, both bedrooms, both bathrooms.
opening('door', { x: 1_800, y: 1_500 }, { x: 2_800, y: 1_500 }, 1_000);
// The two doors in the living room's east wall open away from it (into the kitchen and the
// passage), which leaves that wall free for the TV.
opening('door', { x: 4_800, y: 2_400 }, { x: 4_800, y: 3_300 }, 900, { side: DOOR_SIDE });
opening('door', { x: 4_800, y: 5_000 }, { x: 4_800, y: 5_900 }, 900, { side: DOOR_SIDE });
opening('door', { x: 1_200, y: 6_000 }, { x: 2_100, y: 6_000 }, 900);
opening('door', { x: 6_000, y: 6_000 }, { x: 6_900, y: 6_000 }, 900);
// Bathroom doors open into the bathrooms, which leaves the main bedroom's back wall for the wardrobe.
opening('door', { x: 3_000, y: 9_600 }, { x: 3_750, y: 9_600 }, 750, { side: BATH_SIDE });
opening('door', { x: 5_400, y: 9_600 }, { x: 6_150, y: 9_600 }, 750, { side: BATH_SIDE });
// Windows on the outer walls.
opening('window', { x: 600, y: 3_000 }, { x: 600, y: 4_500 }, 1_500);
opening('window', { x: 6_000, y: 1_500 }, { x: 7_200, y: 1_500 }, 1_200);
opening('window', { x: 600, y: 7_200 }, { x: 600, y: 8_700 }, 1_500);
opening('window', { x: 8_400, y: 7_200 }, { x: 8_400, y: 8_700 }, 1_500);

const roomId = (name) => plan.rooms.find((r) => r.name === name).id;
/** The room's inside outline (wall faces), as a box. */
function inside(name) {
  const g = design.analysePlan(plan).rooms.find((x) => x.room.id === roomId(name));
  const xs = g.inner_polygon.map((p) => p.x);
  const ys = g.inner_polygon.map((p) => p.y);
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
  };
}
/** A generic piece with its back to the wall facing `against`, nearest to `near` (the engine's own
 * placement, so the footprint is inside the room and clear of door sweeps and other pieces). */
function against(key, name, id, dir, near) {
  const item = design.genericFurniture(key);
  const at = design.placeFurniture(plan, item, roomId(name), undefined, { against: dir, near });
  if (!at.ok) throw new Error(`${id}: ${at.message}`);
  const { x_mm, y_mm, rotation_deg } = at;
  furnish({
    type: 'add_furniture',
    key,
    room_id: roomId(name),
    id,
    at: { x_mm, y_mm, rotation_deg },
  });
}
const EAST = { x: 1, y: 0 };
const WEST = { x: -1, y: 0 };
const NORTH = { x: 0, y: -1 };
const SOUTH = { x: 0, y: 1 };
// TV wall: the TV unit on the living room's east wall, and the sofa facing it on the west wall.
const living = inside('Living room');
against('tv_unit', 'Living room', 'bm_tv_unit', EAST, {
  x: living.maxX,
  y: (living.minY + living.maxY) / 2,
});
against('sofa_3seat', 'Living room', 'bm_sofa', WEST, {
  x: living.minX,
  y: (living.minY + living.maxY) / 2,
});
// Wardrobe wall: a sliding wardrobe along the main bedroom's back wall (the bathroom side).
const bed = inside('Main bedroom');
against('wardrobe_sliding', 'Main bedroom', 'bm_wardrobe', SOUTH, {
  x: bed.minX,
  y: bed.maxY,
});
furnish({ type: 'add_furniture', key: 'bed_queen', room_id: roomId('Main bedroom'), id: 'bm_bed' });
// L-shaped kitchen: two base runs meeting in the kitchen's outer corner (front and side walls).
const kitchen = inside('Kitchen');
const corner = { x: kitchen.maxX, y: kitchen.minY };
against('kitchen_base_run', 'Kitchen', 'bm_kitchen_run_front', NORTH, corner);
against('kitchen_base_run', 'Kitchen', 'bm_kitchen_run_side', EAST, corner);
// The custom piece: the person's own item, at a size they typed.
furnish({
  type: 'add_furniture',
  own: {
    label: 'Carved teak swing (own item)',
    category: 'other',
    width_mm: 1_500,
    depth_mm: 700,
    height_mm: 2_100,
  },
  room_id: roomId('Bedroom 2'),
  id: 'bm_custom_swing',
});

writeFileSync(out, `${JSON.stringify(PlanScene.parse(plan), null, 2)}\n`);
console.log(
  `Wrote ${out}: ${plan.rooms.length} rooms, ${plan.walls.length} walls, ${plan.openings.length} openings, ${plan.furniture.length} pieces`,
);
