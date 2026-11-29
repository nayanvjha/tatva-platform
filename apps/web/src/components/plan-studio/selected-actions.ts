import {
  type PlanScene,
  type PlanSide,
  type PlanStatedLength,
  type PlanToolCall,
  PlanToolName,
} from '@tatva/contracts';
import {
  analysePlan,
  DOOR_WIDTH,
  feetInches,
  FURNITURE_COMMAND_TYPES,
  metres,
  simpleFinishes,
  type FinishInfo,
  type PlanCommand,
  quoteStatesLength,
  roomSize,
  type SelectionItem,
  TRUSTED_SOURCES,
  wallGeoms,
} from '@tatva/design';
import type { Units } from './format';

/**
 * BF-061 (D-BF-0610 to D-BF-0615, REVIEW): what the selected-thing card offers for one selected
 * room, door, window or piece of furniture. Pure: `actionsFor` returns the steps; each step either
 * builds a change (a BF-071 tool call, or engine commands for door and window changes that have no
 * tool), opens more choices, offers "Type a size", or explains the room. Nothing here applies a
 * change: the card shows every change as a proposal first, and only Apply runs it.
 */

/** The card's words, by their copy deck key (`design-sheets/copy.md`). */
export const SELECTED_COPY = {
  'action.room.bigger': 'Make bigger',
  'action.room.smaller': 'Make smaller',
  'action.room.shape': 'Change shape',
  'action.room.furniture': 'Add furniture',
  'action.room.finish': "Change this room's finish",
  'action.room.finish.floor': 'Floor',
  'action.room.finish.wall': 'Walls',
  'action.room.explain': 'Explain this room',
  'action.door.move': 'Move',
  'action.door.direction': 'Change direction',
  'action.door.width': 'Change width',
  'action.window.wider': 'Make wider',
  'action.window.narrower': 'Make narrower',
  'action.remove': 'Remove',
  'selected.size_type': 'Type a size',
  'selected.shape_wider': 'Wider',
  'selected.shape_deeper': 'Deeper',
  'selected.shape_note': 'Rooms stay rectangular for now.',
  'selected.slide_left': 'Slide left',
  'selected.slide_right': 'Slide right',
  'selected.at_end': 'The {thing} is already at the end of its wall.',
  'selected.no_fit': 'That width does not fit on this wall.',
  'selected.limit': 'The window is already as {how} as Tatva allows.',
  'preview.blocked_measured':
    'You gave this size yourself. Tatva will only change it if you confirm.',
  'thing.door': 'Door',
  'thing.window': 'Window',
  'thing.opening': 'Opening',
  'selected.door_detail': 'Between the {room_a} and the {room_b}, {width} wide',
  'selected.door_outside': 'From the {room} to outside, {width} wide',
  'selected.window_detail': 'In the {room}, {width} wide',
  'selected.furniture_later': 'Furniture changes come in a later update.',
} as const;

const C = SELECTED_COPY;
const fill = (s: string, v: Record<string, string>) =>
  s.replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? `{${k}}`);

/** What the card was asked about: one item of the selection, or a furniture piece. */
export type SelectedThing = SelectionItem | { kind: 'furniture'; id: string };

/** A change ready to check: a BF-071 tool call (tried in order) or engine commands. */
export type ActionBuild =
  | {
      kind: 'tool';
      /** Tried in order: the first that passes the checks is shown (a shape change tries the
       * room's other side when the first is refused). */
      calls: PlanToolCall[];
      /** The words the quotes are checked against (the chip label or the typed size). */
      said: string;
      /** "make Bedroom 2 bigger by 1 ft": the conversation turn after "You chose:". */
      words: string;
    }
  | {
      kind: 'commands';
      commands: PlanCommand[];
      summary: string;
      words: string;
      /** A size that was measured or calibrated: shown with Apply off (BF-071's rule). */
      measured?: boolean;
    }
  | { kind: 'refused'; reason: string; words: string };

/** One step of the card: an action, or a choice inside it. */
export interface ActionStep {
  id: string;
  label: string;
  /** A finish's colour (a drawn swatch next to its name). */
  swatch?: string;
  /** Shown above the choices (for example "Rooms stay rectangular for now."). */
  note?: string;
  /** The current value among the choices (a door's width). */
  current?: boolean;
  build?: () => ActionBuild;
  choices?: ActionStep[];
  /** "Type a size": the typed text (already read as a stated length) to a change. */
  typed?: (stated: PlanStatedLength) => ActionBuild;
  /** "Explain this room": no change, no preview. */
  explain?: boolean;
}

/** Tatva presets for a room change (D-BF-0611, estimates): feet for feet, millimetres for metric. */
export const ROOM_PRESETS: Record<Units, readonly PlanStatedLength[]> = {
  imperial: [
    { value: 1, unit: 'ft', quote: '1 ft' },
    { value: 2, unit: 'ft', quote: '2 ft' },
  ],
  metric: [
    { value: 300, unit: 'mm', quote: '300 mm' },
    { value: 600, unit: 'mm', quote: '600 mm' },
  ],
};

/** One slide or width step for doors and windows (D-BF-0612, D-BF-0613; Tatva estimates). */
export const OPENING_STEP_MM: Record<Units, number> = { imperial: 305, metric: 300 };
/** The narrowest window the engine places (its ventilator) and the widest opening it holds. */
export const WINDOW_MIN_MM = 600;
export const OPENING_MAX_MM = 6_000;
/** Kept between an opening's edge and its wall's end (a Tatva estimate, D-BF-0612). */
const END_GAP_MM = 50;

/** The tools that must exist on `main` for an action to show (D-BF-0614, D-BF-0615). */
export const hasTool = (name: string): boolean =>
  (PlanToolName.options as readonly string[]).includes(name);

const lengthText = (mm: number, units: Units) => (units === 'metric' ? metres(mm) : feetInches(mm));
const roomLower = (name: string) => (/\d$/.test(name) ? name : name.toLowerCase());

/** The longest text a person may type for a size (section 13). */
export const SIZE_TEXT_MAX = 40;

/**
 * "2 ft", "2 ft 6 in", "600 mm", "1.5 m", "45 cm", "18 in" to a stated length whose quote is the
 * typed text. A size needs a unit and must pass `quoteStatesLength`; anything else is null.
 */
export function readTypedSize(text: string): PlanStatedLength | null {
  const t = text.trim().slice(0, SIZE_TEXT_MAX);
  if (!t) return null;
  const low = t.toLowerCase();
  let l: PlanStatedLength | null = null;
  const ftIn =
    /^(\d+(?:\.\d+)?)\s*(?:ft|feet|foot|')\s*(?:(\d+(?:\.\d+)?)\s*(?:in|inch|inches|"))?$/.exec(
      low,
    );
  if (ftIn) {
    const inches = ftIn[2] ? Number(ftIn[2]) : undefined;
    l = {
      value: Number(ftIn[1]),
      unit: 'ft',
      ...(inches !== undefined ? { inches } : {}),
      quote: t,
    };
  } else {
    const m = /^(\d+(?:\.\d+)?)\s*(mm|cm|m|metres?|meters?|in|inch|inches)$/.exec(low);
    if (m) {
      const word = m[2]!;
      const unit = word.startsWith('in')
        ? 'in'
        : word === 'mm' || word === 'cm'
          ? word
          : ('m' as const);
      l = { value: Number(m[1]), unit, quote: t };
    }
  }
  if (!l || !(l.value > 0) || l.value > 100_000 || (l.inches !== undefined && l.inches > 12))
    return null;
  return quoteStatesLength(t, l) ? l : null;
}

const lengthLabel = (l: PlanStatedLength) => l.quote;

function roomSteps(
  plan: PlanScene,
  roomId: string,
  units: Units,
  opts: { furniture?: boolean; finishes?: readonly FinishInfo[] } = {},
): ActionStep[] {
  const room = plan.rooms.find((r) => r.id === roomId);
  if (!room) return [];
  const name = room.name;
  const ref = { id: room.id };
  const resize =
    (change: 'grow' | 'shrink', sides: readonly (PlanSide | 'both')[], how: string) =>
    (by: PlanStatedLength): ActionBuild => ({
      kind: 'tool',
      calls: sides.map((side) => ({
        name: 'resize_room_by',
        args: { room: ref, side, change, by },
      })),
      said: by.quote,
      words: `make ${name} ${how} by ${lengthLabel(by)}`,
    });
  const sizeChoices = (make: (by: PlanStatedLength) => ActionBuild): ActionStep[] =>
    ROOM_PRESETS[units].map((by) => ({ id: by.quote, label: by.quote, build: () => make(by) }));
  const steps: ActionStep[] = [];
  if (hasTool('resize_room_by')) {
    const bigger = resize('grow', ['both'], 'bigger');
    const smaller = resize('shrink', ['both'], 'smaller');
    // "Wider" grows east or west and "Deeper" north or south: the plan's sides, the other side
    // tried when the first is refused.
    const wider = resize('grow', ['east', 'west'], 'wider');
    const deeper = resize('grow', ['south', 'north'], 'deeper');
    steps.push(
      {
        id: 'room.bigger',
        label: C['action.room.bigger'],
        choices: sizeChoices(bigger),
        typed: bigger,
      },
      {
        id: 'room.smaller',
        label: C['action.room.smaller'],
        choices: sizeChoices(smaller),
        typed: smaller,
      },
      {
        id: 'room.shape',
        label: C['action.room.shape'],
        note: C['selected.shape_note'],
        choices: [
          {
            id: 'wider',
            label: C['selected.shape_wider'],
            choices: sizeChoices(wider),
            typed: wider,
          },
          {
            id: 'deeper',
            label: C['selected.shape_deeper'],
            choices: sizeChoices(deeper),
            typed: deeper,
          },
        ],
      },
    );
  }
  // BF-090 (D-BF-0906): "Add furniture" once the engine's `add_furniture` command exists (or the
  // later `place_furniture` tool, BF-091), and only while PLAN_STUDIO_FURNITURE is on.
  if (
    opts.furniture &&
    ((FURNITURE_COMMAND_TYPES as readonly string[]).includes('add_furniture') ||
      hasTool('place_furniture'))
  )
    steps.push({ id: 'room.furniture', label: C['action.room.furniture'] });
  // D-BF-0615: this room only, through the per-room tool (never `set_finish`). BF-092 / DS-033
  // (D-BF-0923): Simple mode shows at most eight named swatches per surface, as "Floor" and
  // "Walls"; the licence of a textured finish stays in the staff console.
  if (hasTool('set_room_finish')) {
    const surface = (s: 'floor' | 'wall'): ActionStep => ({
      id: `room.finish.${s}`,
      label: C[s === 'floor' ? 'action.room.finish.floor' : 'action.room.finish.wall'],
      choices: simpleFinishes(s, opts.finishes).map((m) => ({
        id: m.id,
        label: m.label,
        swatch: m.hex,
        current: room.finishes?.[s] === m.id,
        build: (): ActionBuild => ({
          kind: 'tool',
          calls: [
            {
              name: 'set_room_finish',
              args: { room: ref, surface: s, material_id: m.id },
            },
          ],
          said: m.label,
          words: `change the ${s === 'floor' ? 'floor' : 'walls'} of ${roomLower(name) === name ? name : `the ${roomLower(name)}`} to ${m.label.toLowerCase()}`,
        }),
      })),
    });
    steps.push({
      id: 'room.finish',
      label: C['action.room.finish'],
      choices: [surface('floor'), surface('wall')],
    });
  }
  steps.push({ id: 'room.explain', label: C['action.room.explain'], explain: true });
  return steps;
}

/** The opening, its wall's length on the plan, and which way "left" runs along the wall. */
function openingContext(plan: PlanScene, id: string) {
  const o = plan.openings.find((x) => x.id === id);
  if (!o) return null;
  const g = wallGeoms(plan).get(o.wall_id);
  if (!g) return null;
  const wall = plan.walls.find((w) => w.id === o.wall_id)!;
  const a = plan.nodes.find((n) => n.id === wall.a);
  const b = plan.nodes.find((n) => n.id === wall.b);
  if (!a || !b) return null;
  const dx = b.x_mm - a.x_mm;
  const dy = b.y_mm - a.y_mm;
  // "Left" on screen: towards smaller x on a wall that runs more across than down, towards the
  // top on a wall that runs down (D-BF-0612). Offsets grow from the wall's start (a) to its end.
  const along = Math.abs(dx) >= Math.abs(dy) ? dx : dy;
  const leftSign = along >= 0 ? -1 : 1;
  return { o, length: g.length_mm, leftSign };
}

/** The offset that keeps the opening on its wall, with a small gap at each end. */
const clampOffset = (offset: number, width: number, length: number) =>
  Math.round(
    Math.min(
      Math.max(offset, width / 2 + END_GAP_MM),
      Math.max(width / 2, length - width / 2 - END_GAP_MM),
    ),
  );

function openingSteps(plan: PlanScene, id: string, units: Units): ActionStep[] {
  const ctx = openingContext(plan, id);
  if (!ctx) return [];
  const { o, length, leftSign } = ctx;
  const thing = o.kind === 'window' ? 'window' : o.kind === 'door' ? 'door' : 'opening';
  const step = OPENING_STEP_MM[units];
  const measured = (TRUSTED_SOURCES as readonly string[]).includes(o.provenance.source);
  const slide = (dir: 'left' | 'right'): ActionBuild => {
    const words = `slide the ${thing} ${dir}`;
    const want = o.offset_mm + (dir === 'left' ? leftSign : -leftSign) * step;
    const offset = clampOffset(want, o.width_mm, length);
    if (Math.abs(offset - o.offset_mm) < 1)
      return { kind: 'refused', reason: fill(C['selected.at_end'], { thing }), words };
    return {
      kind: 'commands',
      commands: [{ type: 'update_opening', id: o.id, patch: { offset_mm: offset } }],
      summary: `The ${thing} moves ${lengthText(Math.abs(offset - o.offset_mm), units)} to the ${dir} along its wall.`,
      words,
    };
  };
  const move: ActionStep = {
    id: `${thing}.move`,
    label: C['action.door.move'],
    choices: [
      { id: 'left', label: C['selected.slide_left'], build: () => slide('left') },
      { id: 'right', label: C['selected.slide_right'], build: () => slide('right') },
    ],
  };
  const resized = (width: number, words: string, summary: string): ActionBuild => {
    if (width > length - 2 * END_GAP_MM)
      return { kind: 'refused', reason: C['selected.no_fit'], words };
    return {
      kind: 'commands',
      commands: [
        {
          type: 'update_opening',
          id: o.id,
          patch: { width_mm: width, offset_mm: clampOffset(o.offset_mm, width, length) },
        },
      ],
      summary,
      words,
      ...(measured ? { measured: true } : {}),
    };
  };
  const remove: ActionStep = {
    id: `${thing}.remove`,
    label: C['action.remove'],
    build: () => ({
      kind: 'commands',
      commands: [{ type: 'remove_opening', id: o.id }],
      summary: `The ${thing} is removed. Other ${thing === 'window' ? 'windows' : 'doors'} stay as they are.`,
      words: `remove this ${thing}`,
    }),
  };
  if (o.kind === 'window') {
    const by = (sign: 1 | -1): ActionBuild => {
      const how = sign > 0 ? 'wider' : 'narrower';
      const words = `make the window ${how} by ${lengthText(step, units)}`;
      const limit = sign > 0 ? 'wide' : 'narrow';
      const width = Math.min(OPENING_MAX_MM, Math.max(WINDOW_MIN_MM, o.width_mm + sign * step));
      if (width === o.width_mm)
        return { kind: 'refused', reason: fill(C['selected.limit'], { how: limit }), words };
      return resized(
        width,
        words,
        `The window becomes ${lengthText(width, units)} wide (it was ${lengthText(o.width_mm, units)}).`,
      );
    };
    return [
      move,
      { id: 'window.wider', label: C['action.window.wider'], build: () => by(1) },
      { id: 'window.narrower', label: C['action.window.narrower'], build: () => by(-1) },
      remove,
    ];
  }
  if (o.kind === 'opening') return [move, remove];
  const widths = [...new Set(Object.values(DOOR_WIDTH))].sort((p, q) => p - q);
  return [
    move,
    {
      id: 'door.direction',
      label: C['action.door.direction'],
      build: () => ({
        kind: 'commands',
        commands: [{ type: 'update_opening', id: o.id, patch: { side: o.side === 1 ? -1 : 1 } }],
        summary: 'The door now opens into the room on the other side of its wall.',
        words: 'change which way the door opens',
      }),
    },
    {
      id: 'door.width',
      label: C['action.door.width'],
      // The engine's own door widths only (`DOOR_WIDTH`), in the person's units.
      choices: widths.map((w) => ({
        id: String(w),
        label: lengthText(w, units),
        current: w === o.width_mm,
        build: () =>
          resized(
            w,
            `make the door ${lengthText(w, units)} wide`,
            `The door becomes ${lengthText(w, units)} wide (it was ${lengthText(o.width_mm, units)}).`,
          ),
      })),
    },
    remove,
  ];
}

/**
 * The actions for one selected thing, in the order of spec `03` section 4 (rooms) and BF-061
 * items 4 and 5 (doors and windows). Furniture has none until its commands exist (D-BF-0614).
 */
export function actionsFor(
  plan: PlanScene,
  item: SelectedThing,
  units: Units,
  opts: { furniture?: boolean; finishes?: readonly FinishInfo[] } = {},
): ActionStep[] {
  if (item.kind === 'room') return roomSteps(plan, item.id, units, opts);
  if (item.kind === 'opening') return openingSteps(plan, item.id, units);
  return [];
}

/** The card's heading and the line under it: "Bedroom 2" and "11 ft 10 in x 11 ft 10 in". */
export function thingHeading(
  plan: PlanScene,
  item: SelectedThing,
  units: Units,
): { name: string; detail: string | null } | null {
  if (item.kind === 'room') {
    const room = plan.rooms.find((r) => r.id === item.id);
    if (!room) return null;
    const g = analysePlan(plan, room.level_id).rooms.find((r) => r.room.id === room.id);
    if (!g?.polygon) return { name: room.name, detail: null };
    const xs = g.polygon.map((p) => p.x);
    const ys = g.polygon.map((p) => p.y);
    return {
      name: room.name,
      detail: roomSize(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), units),
    };
  }
  if (item.kind === 'opening') {
    const o = plan.openings.find((x) => x.id === item.id);
    if (!o) return null;
    const an = analysePlan(plan);
    const sides = (an.openings.find((x) => x.opening.id === o.id)?.sides ?? [null, null])
      .map((s) => (s ? plan.rooms.find((r) => r.id === s) : undefined))
      .filter((r): r is NonNullable<typeof r> => Boolean(r))
      .map((r) => roomLower(r.name));
    const width = lengthText(o.width_mm, units);
    const name =
      o.kind === 'window'
        ? C['thing.window']
        : o.kind === 'door'
          ? C['thing.door']
          : C['thing.opening'];
    const detail =
      o.kind === 'window'
        ? sides[0]
          ? fill(C['selected.window_detail'], { room: sides[0], width })
          : null
        : sides.length === 2
          ? fill(C['selected.door_detail'], { room_a: sides[0]!, room_b: sides[1]!, width })
          : sides.length === 1
            ? fill(C['selected.door_outside'], { room: sides[0]!, width })
            : null;
    return { name, detail };
  }
  const f = plan.furniture.find((x) => x.id === item.id);
  return f ? { name: f.item.label, detail: C['selected.furniture_later'] } : null;
}
