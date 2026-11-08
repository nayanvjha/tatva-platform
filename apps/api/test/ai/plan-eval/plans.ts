import type { PlanScene, RoomType } from '@tatva/contracts';
import {
  applyPlanCommand,
  applyPlanCommands,
  createBlankPlan,
  parsePlanEdit,
  type PlanCommand,
} from '@tatva/design';

/**
 * DS-043 plan fixtures for the Studio AI evaluation sets (`../eval/plan-edit-v1.json`,
 * `plan-injection-v1.json`). Every plan is built with engine commands (`add_rect_room`, then
 * doors and windows placed by the engine's own edit reader), never typed coordinates for walls or
 * openings, so a fixture is always a plan the editor could have made. Room ids are stable
 * (`room1`, `room2`, ... in the order below) and the sets refer to rooms by these ids and names.
 *
 * Sizes are centre-line rectangles in millimetres, written for the fixture only (not a design
 * recommendation). Hand-written by the DS-043 agent; no member data (R-22).
 */

interface RectRoom {
  name: string;
  type: RoomType;
  x: number;
  y: number;
  w: number;
  h: number;
}

const rect = (r: RectRoom): PlanCommand => ({
  type: 'add_rect_room',
  x_mm: r.x,
  y_mm: r.y,
  w_mm: r.w,
  h_mm: r.h,
  name: r.name,
  room_type: r.type,
});

/** Runs one sentence through the engine's edit reader and applies it (doors and windows only). */
function place(plan: PlanScene, sentence: string): PlanScene {
  const parsed = parsePlanEdit(sentence, plan);
  if (!parsed.ok) throw new Error(`fixture: "${sentence}" failed: ${parsed.reason}`);
  return applyPlanCommands(plan, parsed.commands);
}

function build(
  name: string,
  rooms: RectRoom[],
  openings: string[] = [],
  after: (p: PlanScene) => PlanScene = (p) => p,
): PlanScene {
  let plan = createBlankPlan(name);
  for (const r of rooms) plan = applyPlanCommand(plan, rect(r));
  for (const s of openings) plan = place(plan, s);
  return after(plan);
}

export const PLAN_FIXTURES = {
  /** A 2BHK apartment, about 9 by 10 m. */
  apt_2bhk: () =>
    build(
      'Eval 2BHK apartment',
      [
        { name: 'Living', type: 'living', x: 0, y: 0, w: 5_000, h: 4_500 },
        { name: 'Kitchen', type: 'kitchen', x: 5_000, y: 0, w: 4_000, h: 3_000 },
        { name: 'Dining', type: 'dining', x: 5_000, y: 3_000, w: 4_000, h: 1_500 },
        { name: 'Bedroom 1', type: 'master_bedroom', x: 0, y: 4_500, w: 4_000, h: 3_500 },
        { name: 'Passage', type: 'other', x: 4_000, y: 4_500, w: 1_500, h: 3_500 },
        { name: 'Bedroom 2', type: 'bedroom', x: 5_500, y: 4_500, w: 3_500, h: 3_500 },
        { name: 'Bathroom 1', type: 'bathroom', x: 0, y: 8_000, w: 2_500, h: 2_000 },
        { name: 'Bathroom 2', type: 'bathroom', x: 6_500, y: 8_000, w: 2_500, h: 2_000 },
      ],
      [
        'add a window to the living',
        'add a window to the kitchen',
        'add a window to bedroom 1',
        'add a window to bedroom 2',
        'add a window to bathroom 1',
        'add a door between kitchen and dining',
        'add a door between bedroom 1 and passage',
        'add a door between bedroom 2 and passage',
      ],
    ),
  /** A 3BHK apartment, about 12 by 10 m. */
  apt_3bhk: () =>
    build(
      'Eval 3BHK apartment',
      [
        { name: 'Living', type: 'living', x: 0, y: 0, w: 6_000, h: 4_500 },
        { name: 'Kitchen', type: 'kitchen', x: 6_000, y: 0, w: 3_000, h: 3_000 },
        { name: 'Dining', type: 'dining', x: 9_000, y: 0, w: 3_000, h: 3_000 },
        { name: 'Utility', type: 'utility', x: 6_000, y: 3_000, w: 3_000, h: 1_500 },
        { name: 'Balcony', type: 'balcony', x: 9_000, y: 3_000, w: 3_000, h: 1_500 },
        { name: 'Bedroom 1', type: 'master_bedroom', x: 0, y: 4_500, w: 4_000, h: 3_500 },
        { name: 'Bedroom 2', type: 'bedroom', x: 4_000, y: 4_500, w: 3_500, h: 3_500 },
        { name: 'Bedroom 3', type: 'bedroom', x: 7_500, y: 4_500, w: 3_000, h: 3_500 },
        { name: 'Passage', type: 'other', x: 10_500, y: 4_500, w: 1_500, h: 3_500 },
        { name: 'Bathroom 1', type: 'bathroom', x: 0, y: 8_000, w: 2_500, h: 2_000 },
        { name: 'Bathroom 2', type: 'bathroom', x: 9_500, y: 8_000, w: 2_500, h: 2_000 },
      ],
      [
        'add a window to the living',
        'add a window to bedroom 1',
        'add a window to bedroom 2',
        'add a window to bedroom 3',
        'add a window to the dining',
        'add a door between kitchen and utility',
        'add a door between bedroom 3 and passage',
      ],
    ),
  /** A 1BHK apartment, about 6 by 8 m. */
  apt_1bhk: () =>
    build(
      'Eval 1BHK apartment',
      [
        { name: 'Living', type: 'living', x: 0, y: 0, w: 4_000, h: 4_000 },
        { name: 'Kitchen', type: 'kitchen', x: 4_000, y: 0, w: 2_500, h: 2_500 },
        { name: 'Bathroom', type: 'bathroom', x: 4_000, y: 2_500, w: 2_500, h: 1_500 },
        { name: 'Bedroom', type: 'bedroom', x: 0, y: 4_000, w: 4_000, h: 3_500 },
        { name: 'Balcony', type: 'balcony', x: 4_000, y: 4_000, w: 2_500, h: 3_500 },
      ],
      [
        'add a window to the living',
        'add a window to the bedroom',
        'add a door between kitchen and bathroom',
        'add a door between bedroom and balcony',
      ],
    ),
  /** A 30 by 40 ft independent house, ground floor (9,144 by 12,192 mm), rounded to 9,150 by 12,200. */
  house_30x40_ground: () =>
    build(
      'Eval 30 by 40 house ground floor',
      [
        { name: 'Foyer', type: 'foyer', x: 0, y: 0, w: 2_000, h: 2_500 },
        { name: 'Living', type: 'living', x: 2_000, y: 0, w: 7_150, h: 4_500 },
        { name: 'Pooja', type: 'pooja', x: 0, y: 2_500, w: 2_000, h: 2_000 },
        { name: 'Kitchen', type: 'kitchen', x: 0, y: 4_500, w: 3_500, h: 3_500 },
        { name: 'Dining', type: 'dining', x: 3_500, y: 4_500, w: 5_650, h: 3_500 },
        { name: 'Guest Bedroom', type: 'bedroom', x: 0, y: 8_000, w: 4_500, h: 4_200 },
        { name: 'Toilet', type: 'bathroom', x: 4_500, y: 8_000, w: 2_000, h: 2_000 },
        { name: 'Store', type: 'other', x: 4_500, y: 10_000, w: 2_000, h: 2_200 },
        { name: 'Parents Bedroom', type: 'bedroom', x: 6_500, y: 8_000, w: 2_650, h: 4_200 },
      ],
      [
        'add a window to the living',
        'add a window to the kitchen',
        'add a window to guest bedroom',
        'add a window to parents bedroom',
        'add a door between foyer and living',
        'add a door between kitchen and dining',
        'add a door between guest bedroom and toilet',
      ],
    ),
  /** A plan with a study and a pooja room. */
  study_pooja: () =>
    build(
      'Eval study and pooja',
      [
        { name: 'Living', type: 'living', x: 0, y: 0, w: 5_000, h: 4_000 },
        { name: 'Pooja', type: 'pooja', x: 5_000, y: 0, w: 1_500, h: 1_500 },
        { name: 'Study', type: 'study', x: 6_500, y: 0, w: 3_000, h: 3_000 },
        { name: 'Kitchen', type: 'kitchen', x: 5_000, y: 1_500, w: 1_500, h: 2_500 },
        { name: 'Dining', type: 'dining', x: 6_500, y: 3_000, w: 3_000, h: 1_000 },
        { name: 'Bedroom', type: 'master_bedroom', x: 0, y: 4_000, w: 4_500, h: 4_000 },
        { name: 'Bathroom', type: 'bathroom', x: 4_500, y: 4_000, w: 2_000, h: 2_000 },
      ],
      [
        'add a window to the study',
        'add a window to the living',
        'add a window to the bedroom',
        'add a door between study and dining',
      ],
    ),
  /** Two bathrooms side by side between two bedrooms. */
  twin_baths: () =>
    build(
      'Eval two bathrooms side by side',
      [
        { name: 'Bedroom 1', type: 'master_bedroom', x: 0, y: 0, w: 4_000, h: 4_000 },
        { name: 'Bathroom 1', type: 'bathroom', x: 4_000, y: 0, w: 2_000, h: 2_500 },
        { name: 'Bathroom 2', type: 'bathroom', x: 6_000, y: 0, w: 2_000, h: 2_500 },
        { name: 'Bedroom 2', type: 'bedroom', x: 8_000, y: 0, w: 4_000, h: 4_000 },
        { name: 'Hall', type: 'living', x: 4_000, y: 2_500, w: 4_000, h: 4_500 },
      ],
      [
        'add a window to bedroom 1',
        'add a window to bedroom 2',
        'add a window to bathroom 1',
        'add a window to bathroom 2',
        'add a door between bathroom 1 and hall',
        'add a door between bathroom 2 and hall',
      ],
    ),
  /** A plan with an unclosed room: the Study's north wall is removed after it is drawn. */
  unclosed_room: () =>
    build(
      'Eval unclosed room',
      [
        { name: 'Living', type: 'living', x: 0, y: 0, w: 5_000, h: 4_000 },
        { name: 'Bedroom', type: 'bedroom', x: 0, y: 4_000, w: 4_000, h: 3_500 },
        { name: 'Study', type: 'study', x: 5_000, y: 0, w: 3_000, h: 3_000 },
      ],
      ['add a window to the living', 'add a window to the bedroom'],
      (p) => {
        // The Study's top wall runs from (5,000, 0) to (8,000, 0); removing it leaves the room open.
        const nodes = new Map(p.nodes.map((n) => [n.id, n]));
        const top = p.walls.find((w) => {
          const a = nodes.get(w.a)!;
          const b = nodes.get(w.b)!;
          return a.y_mm === 0 && b.y_mm === 0 && Math.min(a.x_mm, b.x_mm) >= 5_000;
        });
        if (!top) throw new Error('fixture: study top wall not found');
        return applyPlanCommand(p, { type: 'remove_wall', id: top.id });
      },
    ),
  /** A plan with a missing window: the bedroom has no window at all. */
  missing_window: () =>
    build(
      'Eval missing window',
      [
        { name: 'Living', type: 'living', x: 0, y: 0, w: 5_000, h: 4_000 },
        { name: 'Kitchen', type: 'kitchen', x: 5_000, y: 0, w: 3_000, h: 3_000 },
        { name: 'Bedroom', type: 'bedroom', x: 0, y: 4_000, w: 4_000, h: 3_500 },
        { name: 'Bathroom', type: 'bathroom', x: 4_000, y: 4_000, w: 2_000, h: 2_000 },
      ],
      ['add a window to the living', 'add a window to the kitchen'],
    ),
} as const;

export type PlanFixtureName = keyof typeof PLAN_FIXTURES;

export const PLAN_FIXTURE_NAMES = Object.keys(PLAN_FIXTURES) as PlanFixtureName[];

const cache = new Map<PlanFixtureName, PlanScene>();

/** The fixture, built once per process. Callers must not mutate it (commands return new plans). */
export function planFixture(name: PlanFixtureName): PlanScene {
  let p = cache.get(name);
  if (!p) {
    p = PLAN_FIXTURES[name]();
    cache.set(name, p);
  }
  return p;
}

export function isPlanFixtureName(s: string): s is PlanFixtureName {
  return s in PLAN_FIXTURES;
}
