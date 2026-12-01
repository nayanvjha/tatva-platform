import type {
  BoardBriefField,
  HomeRequirements,
  PlanBrief,
  PlanScene,
  RoomType,
} from '@tatva/contracts';
import { applyFurnitureCommand } from './furniture/commands';
import { furnishRoom } from './furniture/furnish';
import { createBlankPlan, EXTERIOR_WALL_MM, provenance } from './model';
import { briefFromRequirements, emptyRequirements } from './requirements';

/**
 * Scenario 2 W2.04: a structured Plan Studio start from an approved board brief. Pure: it never
 * invents a measurement. Every size comes from the project (its requirement plot) or from what the
 * person typed (`user` provenance); anything missing is returned as a question with a plain reason.
 * Furniture named on the board is placed only by the deterministic furnish rules (generic pieces).
 * Nothing here is `ai_estimate`: a board is not a measurement.
 */
export type BoardPlanMode = 'whole_home' | 'one_room';

export interface BoardPlanMeasurements {
  plot_width_mm?: number;
  plot_depth_mm?: number;
  room?: { type: RoomType; length_mm: number; width_mm: number };
}

export interface BoardPlanMissing {
  field:
    | 'plot_width_mm'
    | 'plot_depth_mm'
    | 'room_type'
    | 'room_length_mm'
    | 'room_width_mm'
    | 'requirements';
  reason: string;
}

export type BoardPlanStart =
  | { status: 'needs_measurements'; missing: BoardPlanMissing[] }
  | {
      status: 'whole_home';
      brief: PlanBrief;
      /** Brief fields filled from defaults, not from the person or the project. */
      assumed: string[];
      plot_source: 'project' | 'typed';
    }
  | {
      status: 'one_room';
      scene: PlanScene;
      /** Generic pieces placed for furniture named on the board. */
      placed: string[];
      /** Furniture named on the board that the rules did not place, with why. */
      left_out: { words: string; reason: string }[];
    };

const REASONS: Record<BoardPlanMissing['field'], string> = {
  plot_width_mm: 'The plot width is needed to fit the rooms.',
  plot_depth_mm: 'The plot depth is needed to fit the rooms.',
  room_type: 'Say which room this is, so the right furniture can be placed.',
  room_length_mm: 'The room length is needed to draw its walls.',
  room_width_mm: 'The room width is needed to draw its walls.',
  requirements:
    'Some requirements do not fit together (for example the number of floors). Check the requirement list, or start with just one room.',
};
const missing = (fields: BoardPlanMissing['field'][]): BoardPlanStart => ({
  status: 'needs_measurements',
  missing: fields.map((field) => ({ field, reason: REASONS[field] })),
});

/** Words on a board furniture line, matched to the generic furniture families they name. */
const FAMILIES: readonly [RegExp, string][] = [
  [/\b(sofa|couch|settee)s?\b/i, 'sofa_'],
  [/\barm ?chairs?\b/i, 'armchair'],
  [/\bcoffee tables?\b/i, 'coffee_table'],
  [/\b(tv|television)\b/i, 'tv_unit'],
  [/\bbeds?\b/i, 'bed_'],
  [/\b(wardrobes?|almirah|cupboards?)\b/i, 'wardrobe_'],
  [/\bdining\b/i, 'dining_'],
  [/\b(book ?shel(f|ves)|book ?cases?)\b/i, 'bookshelf'],
  [/\b(study|desk)\b/i, 'study_'],
  [/\bside tables?\b/i, 'side_table'],
  [/\bdressers?\b/i, 'dresser'],
  [/\bpooja\b/i, 'pooja_unit'],
  [/\bshoe\b/i, 'shoe_rack'],
];

/** The furniture families named by the kept furniture lines, each with the words it came from. */
export function furnitureFamilies(
  fields: readonly Pick<BoardBriefField, 'kind' | 'text' | 'kept'>[],
): { family: string; words: string }[] {
  const out: { family: string; words: string }[] = [];
  for (const f of fields) {
    if (!f.kept || f.kind !== 'furniture') continue;
    for (const [re, family] of FAMILIES)
      if (re.test(f.text) && !out.some((o) => o.family === family))
        out.push({ family, words: f.text.slice(0, 120) });
  }
  return out;
}

/** One closed rectangular room whose clear inside size is what the person typed. */
export function oneRoomScene(
  name: string,
  room: { type: RoomType; length_mm: number; width_mm: number },
): PlanScene {
  const t = EXTERIOR_WALL_MM;
  const L = Math.round(room.length_mm) + t;
  const W = Math.round(room.width_mm) + t;
  const scene = createBlankPlan(name, null);
  const level = scene.levels[0]!.id;
  const corners: [number, number][] = [
    [0, 0],
    [L, 0],
    [L, W],
    [0, W],
  ];
  scene.nodes = corners.map(([x, y], i) => ({
    id: `n${i + 1}`,
    level_id: level,
    x_mm: x,
    y_mm: y,
  }));
  scene.walls = corners.map((_, i) => ({
    id: `w${i + 1}`,
    a: `n${i + 1}`,
    b: `n${((i + 1) % 4) + 1}`,
    thickness_mm: t,
    kind: 'exterior' as const,
    length: provenance('user', i % 2 === 0 ? room.length_mm : room.width_mm, {
      note: 'Typed by you (inside size)',
    }),
  }));
  scene.rooms = [
    {
      id: 'r1',
      level_id: level,
      name: ROOM_NAMES[room.type] ?? 'Room',
      type: room.type,
      anchor: { x_mm: Math.round(L / 2), y_mm: Math.round(W / 2) },
      finishes: null,
    },
  ];
  return scene;
}

const ROOM_NAMES: Partial<Record<RoomType, string>> = {
  living: 'Living room',
  bedroom: 'Bedroom',
  master_bedroom: 'Main bedroom',
  kids_bedroom: "Children's bedroom",
  kitchen: 'Kitchen',
  dining: 'Dining',
  study: 'Study',
  pooja: 'Pooja room',
  foyer: 'Foyer',
};

export function boardPlanStart(input: {
  mode: BoardPlanMode;
  name: string;
  fields: readonly Pick<BoardBriefField, 'kind' | 'text' | 'kept'>[];
  requirements: HomeRequirements | null;
  measurements?: BoardPlanMeasurements;
}): BoardPlanStart {
  const m = input.measurements ?? {};
  if (input.mode === 'one_room') {
    const r = m.room;
    const gaps: BoardPlanMissing['field'][] = [];
    if (!r?.type) gaps.push('room_type');
    if (!r?.length_mm) gaps.push('room_length_mm');
    if (!r?.width_mm) gaps.push('room_width_mm');
    if (gaps.length || !r) return missing(gaps);
    let scene = oneRoomScene(input.name, r);
    const wanted = furnitureFamilies(input.fields);
    const placed: string[] = [];
    const left_out: { words: string; reason: string }[] = [];
    if (wanted.length) {
      const res = furnishRoom(scene, 'r1', 'standard');
      for (const c of res.commands) {
        if (c.type !== 'add_furniture' || !c.key) continue;
        if (!wanted.some((w) => c.key!.startsWith(w.family))) continue;
        scene = applyFurnitureCommand(scene, c);
        placed.push(c.key);
      }
      for (const w of wanted)
        if (!placed.some((k) => k.startsWith(w.family)))
          left_out.push({
            words: w.words,
            reason: res.unplaced.some((u) => u.item.key.startsWith(w.family))
              ? (res.unplaced.find((u) => u.item.key.startsWith(w.family))?.reason ??
                'It does not fit.')
              : 'It is not part of the furniture set for this room. Add it in Plan Studio.',
          });
    }
    return { status: 'one_room', scene, placed, left_out };
  }

  const req = input.requirements ?? emptyRequirements();
  const typed = m.plot_width_mm && m.plot_depth_mm;
  const plot = typed
    ? { width_mm: Math.round(m.plot_width_mm!), depth_mm: Math.round(m.plot_depth_mm!) }
    : req.plot;
  if (!plot) {
    const gaps: BoardPlanMissing['field'][] = [];
    if (!m.plot_width_mm) gaps.push('plot_width_mm');
    if (!m.plot_depth_mm) gaps.push('plot_depth_mm');
    return missing(gaps);
  }
  const brief = briefFromRequirements({ ...req, plot });
  if (!brief.ok) return missing(['requirements']);
  return {
    status: 'whole_home',
    brief: brief.brief,
    assumed: brief.assumed.map(String),
    plot_source: typed ? 'typed' : 'project',
  };
}
