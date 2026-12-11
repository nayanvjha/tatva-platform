import type {
  Facing,
  PlanScene,
  PlanSource,
  PlanStatedLength,
  PlanToolCall,
  PlanToolName,
  RoomType,
} from '@tatva/contracts';
import { analysePlan, type PlanAnalysis } from './analyse';
import { isQuoteOf, normaliseForQuote, numbersIn } from './brief-draft';
import type { PlanCommand } from './commands';
import { PLAN_MATERIALS } from './india';
import { openingIdsIn, placeDoorBetween, placeWindow } from './language';

/**
 * DS-045 plan assistant tools (D-DS-260, D-DS-262; proposal). A model may only answer with calls to
 * the closed tool list in `@tatva/contracts` (`PlanToolCall`). This file turns one call into engine
 * commands, in code: it resolves room ids against the plan, converts the person's stated length to
 * millimetres, places windows and doors with the grammar's defaults (`placeWindow`,
 * `placeDoorBetween`), and refuses anything that would need a number the person did not state, a
 * room that does not exist, a material outside `PLAN_MATERIALS`, or a trust field. No tool takes a
 * coordinate, and no command it makes sets a provenance source other than `user`, a review, the
 * plot, the underlay or a status. Pure: the same call on the same plan gives the same commands.
 */

/** Why a tool call was not turned into commands (the DS-043 refusal kinds the engine can tell). */
export type PlanToolRefusal =
  | 'unknown_room'
  | 'no_number'
  | 'ambiguous'
  | 'unsupported'
  | 'would_break_check'
  | 'trust_field'
  | 'invented_number'
  | 'ungrounded'
  /** BF-071: the step would break a lock. */
  | 'lock'
  /** BF-071: no space for the room without making another room too small. */
  | 'no_space'
  /** BF-071: the call does not match the closed tool list. */
  | 'schema';

/** A number a tool produced, for the number guard: a length in mm or a percent. */
export interface PlanToolNumber {
  value: number;
  unit: 'mm' | 'pct' | 'nos';
  source: string;
  /** BF-071 (spec `08` rule 8): `user` for a number the person typed, `ai_estimate` for one the
   * engine derived (shown as "Tatva's guess, please check"). */
  provenance?: 'user' | 'ai_estimate';
}

export type PlanToolResult =
  | {
      ok: true;
      commands: PlanCommand[];
      /** The person's numbers as the engine read them, and the changes it derived from them. */
      numbers: PlanToolNumber[];
      /** Room ids the call touches (for grounding and the canvas outline). */
      rooms: string[];
      summary: string;
    }
  | { ok: false; reason_kind: PlanToolRefusal; detail: string };

/** AHS-P02.7: why the plan assistant refuses a part proposal tool. */
export const PART_PROPOSAL_ELSEWHERE =
  'Tatva AI suggests furniture part changes separately, as a preview you approve.';

/** The command types each tool may produce (enumerated by a test against `PlanCommand`). */
export const PLAN_TOOL_COMMANDS: Record<PlanToolName, readonly PlanCommand['type'][]> = {
  resize_room: ['move_room_side'],
  resize_room_to: ['move_room_side'],
  resize_room_by_percent: ['move_room_side'],
  swap_rooms: ['swap_rooms'],
  rename_room: ['update_room'],
  set_room_type: ['update_room'],
  add_window: ['add_opening'],
  add_door_between: ['add_opening'],
  remove_openings: ['remove_opening'],
  set_wall_height: ['set_wall_height'],
  set_finish: ['set_style'],
  set_facing: ['set_facing'],
  set_north: ['set_north'],
  // BF-070 (D-BF-0702): the lock tools change locks, never the plan (`planToolStep`).
  add_lock: [],
  remove_lock: [],
  // BF-032 (D-BF-0324): a requirement change, never a plan command (`applySetRequirement`).
  set_requirement: [],
  // BF-051 (D-BF-0512): new designs beside the current one, never an edit (`regenerateHome`).
  regenerate: [],
  // BF-071 (D-BF-0710): the room tools, composed from existing commands in `room-ops.ts` and
  // run through `checkToolStep` (`tool-step.ts`).
  add_room: ['add_rect_room', 'add_room', 'move_room_anchor', 'add_opening'],
  remove_room: ['split_wall', 'remove_wall', 'remove_room'],
  move_room: [
    'swap_rooms',
    'split_wall',
    'remove_wall',
    'remove_room',
    'add_rect_room',
    'add_room',
    'move_room_anchor',
    'add_opening',
  ],
  resize_room_by: ['move_room_side'],
  add_bathroom_to: ['add_rect_room', 'move_room_anchor', 'add_opening'],
  set_kitchen_open: ['remove_opening', 'add_opening'],
  add_parking: ['add_rect_room', 'add_opening'],
  set_room_finish: ['update_room'],
  // BF-194 (D-BF-1940): the engine's chosen Vastu change is a swap or a `move_room`
  // (`vastu/improve.ts`), run through `checkToolStep`.
  improve_vastu: [
    'swap_rooms',
    'split_wall',
    'remove_wall',
    'remove_room',
    'add_rect_room',
    'add_room',
    'move_room_anchor',
    'add_opening',
  ],
  // BF-091 (D-BF-0911): the furniture tools, mapped to BF-090's commands in
  // `furniture/tool-ops.ts` and run through `checkToolStep`. A move or a replace takes the piece
  // off and puts it back where the engine placed it (same id), so it is one undo step.
  place_furniture: ['add_furniture', 'rotate_furniture'],
  move_furniture: ['remove_furniture', 'add_furniture'],
  rotate_furniture: ['rotate_furniture'],
  remove_furniture: ['remove_furniture'],
  replace_furniture: ['remove_furniture', 'add_furniture'],
  furnish_room: ['add_furniture'],
  // AHS-P02.7: Tatva AI's part proposals, built on a copy by `partProposalFromCall`
  // (`parts/proposal.ts`) and applied only after a person approves (AHS-P02.6).
  propose_part_spec: ['set_part_spec'],
  propose_part_edit: ['edit_part_params'],
};

/** Commands no assistant tool may produce: they change trust, the site or the plan's basis. */
export const PLAN_TRUST_COMMANDS: readonly PlanCommand['type'][] = [
  'set_wall_source',
  'confirm_extracted',
  'set_plot',
  'clear_plot',
  'set_underlay',
  'calibrate_underlay',
];

const MM: Record<PlanStatedLength['unit'], number> = {
  mm: 1,
  cm: 10,
  m: 1_000,
  ft: 304.8,
  in: 25.4,
};

/** Unit words as people write them, in English, Hinglish and Hindi. */
const UNIT_WORDS: Record<PlanStatedLength['unit'], RegExp> = {
  mm: /mm|millimet|मिमी|मिलीमीटर/i,
  cm: /cm|centimet|सेमी|सेंटीमीटर/i,
  m: /\d\s*m\b|\bm\b|metre|meter|मीटर/i,
  ft: /ft|feet|foot|fut|'|′|फ़ुट|फुट|फीट/i,
  in: /\bin\b|\d\s*in\b|inch|"|″|इंच/i,
};

/** The stated length in whole millimetres. */
export function statedLengthMm(l: PlanStatedLength): number {
  return Math.round(l.value * MM[l.unit] + (l.inches ?? 0) * 25.4);
}

/**
 * The quote is the person's own words and states this length: the number (and the inches) is
 * written in it, with a word for its unit. Devanagari digits count as digits.
 */
export function quoteStatesLength(said: string, l: PlanStatedLength): boolean {
  if (!isQuoteOf(said, l.quote)) return false;
  const nums = numbersIn(l.quote);
  const has = (n: number) => nums.some((x) => Math.abs(x - n) < 1e-9);
  if (!has(l.value)) return false;
  if (l.inches !== undefined && l.inches > 0 && !has(l.inches)) return false;
  if (!UNIT_WORDS[l.unit].test(l.quote)) return false;
  return !partOfLongerLength(said, l.quote);
}

const FEET_BEFORE = /\d\s*(?:ft|feet|foot|'|′|फ़ुट|फुट|फीट)\s*(?:and\s*)?$/i;
const INCHES_AFTER = /^\s*(?:and\s*)?\d+(?:\.\d+)?\s*(?:in\b|inch|inches|"|″|इंच)/i;

/**
 * The quote is only part of a longer length the person said: "6 in" out of "3 ft 6 in", or
 * "3 ft" without its "6 in". Every place the quote appears must stand on its own.
 */
function partOfLongerLength(said: string, quote: string): boolean {
  const t = normaliseForQuote(said);
  const q = normaliseForQuote(quote);
  let at = t.indexOf(q);
  if (at < 0) return false;
  while (at >= 0) {
    const before = t.slice(0, at);
    const after = t.slice(at + q.length);
    const feetQuote = /(?:ft|feet|foot|'|′|फ़ुट|फुट|फीट)\s*$/i.test(q);
    if (!FEET_BEFORE.test(before) && !(feetQuote && INCHES_AFTER.test(after))) return false;
    at = t.indexOf(q, at + 1);
  }
  return true;
}

const FACING_WORDS: Record<Facing, RegExp> = {
  north: /north|uttar|उत्तर/i,
  east: /east|purab|purv|poorv|पूर्व|पूरब/i,
  south: /south|dakshin|दक्षिण/i,
  west: /west|paschim|pashchim|पश्चिम/i,
};

/** The quote is the person's words and names this facing. */
export function quoteStatesFacing(said: string, facing: Facing, quote: string): boolean {
  return isQuoteOf(said, quote) && FACING_WORDS[facing].test(quote);
}

/** Words for north in the languages the reader knows. */
const NORTH_WORD = /north|uttar|उत्तर/i;
const DEGREE_WORD = /°|\bdeg\b|degree|degrees|डिग्री/i;

/** The sides of the drawing and the bearing each gives (clockwise from the top to north). */
export const DRAWING_SIDE_BEARING: readonly [RegExp, number][] = [
  [/\b(?:top|up|upwards|upward|above)\b|ऊपर/i, 0],
  [/\bright\b|दाएं|दाईं|दायें/i, 90],
  [/\b(?:bottom|down|downwards|downward|below)\b|नीचे/i, 180],
  [/\bleft\b|बाएं|बाईं|बायें/i, 270],
];

/**
 * BF-191 (D-BF-1918): the quote is the person's own words, names north, and states either this
 * bearing in degrees ("north is 30 degrees") or the side of the drawing that gives it ("north is
 * to the left of the drawing" is 270). North is never read from an image, the screen or the
 * drawing's top edge without the person saying so.
 */
export function quoteStatesNorth(said: string, bearing_deg: number, quote: string): boolean {
  if (!isQuoteOf(said, quote) || !NORTH_WORD.test(quote)) return false;
  const nums = numbersIn(quote);
  if (nums.length)
    return DEGREE_WORD.test(quote) && nums.some((x) => Math.abs(x - bearing_deg) < 1e-9);
  const sides = DRAWING_SIDE_BEARING.filter(([re]) => re.test(quote));
  return sides.length === 1 && sides[0]![1] === bearing_deg;
}

/** The quote is the person's words and holds this percent. */
function quoteStatesPercent(said: string, percent: number, quote: string): boolean {
  return (
    isQuoteOf(said, quote) &&
    numbersIn(quote).some((x) => Math.abs(x - percent) < 1e-9) &&
    /%|percent|per cent|pratishat|प्रतिशत|फ़ीसदी|फीसदी/i.test(quote)
  );
}

// ---------------------------------------------------------------------------------------------
// Grounding: every room a call touches is one the person named or selected

const HINDI_ROOM_WORDS: [RegExp, string][] = [
  [/रसोई|किचन/g, 'kitchen'],
  [/बेडरूम|शयनकक्ष/g, 'bedroom'],
  [/लिविंग/g, 'living'],
  [/डाइनिंग/g, 'dining'],
  [/बाथरूम|शौचालय|टॉयलेट/g, 'bathroom'],
  [/पूजा/g, 'pooja'],
  [/स्टडी/g, 'study'],
  [/स्टोर/g, 'store'],
  [/बालकनी/g, 'balcony'],
  [/हॉल/g, 'hall'],
  [/यूटिलिटी/g, 'utility'],
];

/** Lower case, Devanagari digits as digits, Hindi room words as English, letters and digits only. */
export function normaliseRoomText(s: string): string {
  let t = s.toLowerCase().replace(/[०-९]/g, (d) => String('०१२३४५६७८९'.indexOf(d)));
  for (const [re, w] of HINDI_ROOM_WORDS) t = t.replace(re, ` ${w} `);
  return ` ${t
    .replace(/[^\p{L}\p{M}\d]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()} `;
}

const TYPE_WORDS: Partial<Record<RoomType, string[]>> = {
  living: ['living', 'hall', 'drawing', 'lounge'],
  kitchen: ['kitchen', 'rasoi'],
  dining: ['dining'],
  bedroom: ['bedroom'],
  master_bedroom: ['master', 'bedroom'],
  kids_bedroom: ['kids', 'bedroom'],
  bathroom: ['bathroom', 'bathrooms', 'toilet', 'washroom', 'bath'],
  pooja: ['pooja', 'puja', 'mandir'],
  study: ['study', 'office'],
  utility: ['utility'],
  balcony: ['balcony'],
  foyer: ['foyer'],
};

/** "This room", "it", "here", in English, Hinglish and Hindi. */
const DEICTIC = / (this|it|here|selected|is room|इस|ise|yeh|isko|yahan|यहाँ|यहां) /;

export type RoomGrounding = 'selected' | 'named' | 'type' | 'type_ambiguous' | 'none';

/**
 * How the person's words point at a room: `selected` ("this room" with it selected), `named` (its
 * name, or its first word when that is unique), `type` (a word for its type, and it is the only room
 * of that type), `type_ambiguous` (a type word that fits more than one room), or `none`.
 */
export function roomGrounding(
  plan: PlanScene,
  roomId: string,
  said: string,
  selection: readonly string[] = [],
): RoomGrounding {
  const room = plan.rooms.find((r) => r.id === roomId);
  if (!room) return 'none';
  const req = normaliseRoomText(said);
  if (selection.includes(roomId) && DEICTIC.test(req)) return 'selected';
  const tokens = normaliseRoomText(room.name).trim().split(' ');
  const first = tokens[0] ?? '';
  const num = /^\d+$/.test(tokens[1] ?? '') ? tokens[1] : null;
  if (normaliseRoomText(room.name).trim() && req.includes(normaliseRoomText(room.name))) {
    return 'named';
  }
  if (first && num && req.includes(` ${first} ${num} `)) return 'named';
  const sameFirst = plan.rooms.filter(
    (r) => normaliseRoomText(r.name).trim().split(' ')[0] === first,
  );
  if (first && !num && sameFirst.length === 1 && req.includes(` ${first} `)) return 'named';
  const words = TYPE_WORDS[room.type] ?? [];
  if (!words.some((w) => req.includes(` ${w} `))) return 'none';
  const sameType = plan.rooms.filter((r) =>
    (TYPE_WORDS[r.type] ?? []).some((w) => req.includes(` ${w} `)),
  );
  return sameType.length === 1 ? 'type' : 'type_ambiguous';
}

// ---------------------------------------------------------------------------------------------
// The mapper

class Refusal extends Error {
  constructor(
    readonly kind: PlanToolRefusal,
    detail: string,
  ) {
    super(detail);
  }
}

function roomSize(an: PlanAnalysis, id: string) {
  const g = an.rooms.find((r) => r.room.id === id);
  if (!g?.polygon) return null;
  const xs = g.polygon.map((p) => p.x);
  const ys = g.polygon.map((p) => p.y);
  return { width: Math.max(...xs) - Math.min(...xs), depth: Math.max(...ys) - Math.min(...ys) };
}

const en = (n: number) => n.toLocaleString('en-IN');

/**
 * One tool call to engine commands (sub-task 3). `said` is the person's own text (never the plan
 * summary or a planted output); every length, percent and facing must be quoted from it.
 * `selection` is used only to read "this room". Grounding (the room is one the person named) is
 * checked by the turn, which knows every call of the step.
 */
export function planToolCommands(
  call: PlanToolCall,
  plan: PlanScene,
  said: string,
  an: PlanAnalysis = analysePlan(plan),
): PlanToolResult {
  const rooms: string[] = [];
  const numbers: PlanToolNumber[] = [];
  const room = (id: string) => {
    const r = plan.rooms.find((x) => x.id === id);
    if (!r) throw new Refusal('unknown_room', `no room ${id}`);
    rooms.push(r.id);
    return r;
  };
  const length = (l: PlanStatedLength, what: string) => {
    if (!quoteStatesLength(said, l))
      throw new Refusal('invented_number', `${what} is not stated in the request`);
    const mm = statedLengthMm(l);
    numbers.push({ value: mm, unit: 'mm', source: `${what} as stated` });
    return mm;
  };
  try {
    switch (call.name) {
      case 'resize_room': {
        const r = room(call.args.room_id);
        const d = length(call.args.delta, 'the change');
        const grow = call.args.change === 'grow';
        return ok(
          [{ type: 'move_room_side', id: r.id, side: call.args.side, delta_mm: grow ? d : -d }],
          `${r.name}: ${grow ? 'add' : 'take off'} ${en(d)} mm on its ${call.args.side} side; neighbours on that side give or take the same.`,
        );
      }
      case 'resize_room_to': {
        const r = room(call.args.room_id);
        const target = length(call.args.size, 'the size');
        const s = roomSize(an, r.id);
        if (!s) throw new Refusal('would_break_check', `${r.name} is not closed by walls yet.`);
        const across = call.args.side === 'east' || call.args.side === 'west';
        const current = across ? s.width : s.depth;
        const delta = target - current;
        numbers.push({ value: Math.abs(delta), unit: 'mm', source: 'the change to reach it' });
        return ok(
          [{ type: 'move_room_side', id: r.id, side: call.args.side, delta_mm: delta }],
          `${r.name}: ${across ? 'width' : 'depth'} ${en(current)} to ${en(target)} mm, moving its ${call.args.side} side.`,
        );
      }
      case 'resize_room_by_percent': {
        const r = room(call.args.room_id);
        if (!quoteStatesPercent(said, call.args.percent, call.args.quote))
          throw new Refusal('invented_number', 'the percent is not stated in the request');
        const s = roomSize(an, r.id);
        if (!s) throw new Refusal('would_break_check', `${r.name} is not closed by walls yet.`);
        const d = Math.round((s.width * call.args.percent) / 100 / 50) * 50;
        const grow = call.args.change === 'grow';
        numbers.push(
          { value: call.args.percent, unit: 'pct', source: 'the percent as stated' },
          { value: d, unit: 'mm', source: 'the change it gives' },
          { value: s.width, unit: 'mm', source: 'the width now' },
          { value: s.width + (grow ? d : -d), unit: 'mm', source: 'the width after' },
        );
        return ok(
          [{ type: 'move_room_side', id: r.id, side: 'east', delta_mm: grow ? d : -d }],
          `${r.name}: width ${en(s.width)} to ${en(s.width + (grow ? d : -d))} mm (about ${call.args.percent} percent of the area); the depth stays.`,
        );
      }
      case 'swap_rooms': {
        const a = room(call.args.a);
        const b = room(call.args.b);
        if (a.id === b.id) throw new Refusal('unsupported', 'a room cannot swap with itself');
        return ok(
          [{ type: 'swap_rooms', a: a.id, b: b.id }],
          `Swap ${a.name} and ${b.name} (names and room types change places; walls stay).`,
        );
      }
      case 'rename_room': {
        const r = room(call.args.room_id);
        const name = call.args.name.trim().slice(0, 40);
        return ok([{ type: 'update_room', id: r.id, name }], `Rename ${r.name} to ${name}.`);
      }
      case 'set_room_type': {
        const r = room(call.args.room_id);
        const name = call.args.name?.trim().slice(0, 40);
        return ok(
          [
            {
              type: 'update_room',
              id: r.id,
              room_type: call.args.room_type,
              ...(name ? { name } : {}),
            },
          ],
          `${r.name} becomes ${name ?? call.args.room_type.replace(/_/g, ' ')}.`,
        );
      }
      case 'add_window': {
        const r = room(call.args.room_id);
        const hint = call.args.wall_hint === 'outer' ? undefined : call.args.wall_hint;
        const placed = placeWindow(plan, an, r, hint);
        if (!placed.ok) throw new Refusal('would_break_check', placed.reason);
        numbers.push({ value: placed.width_mm, unit: 'mm', source: 'the engine default width' });
        return ok(
          [placed.command],
          `${r.name}: a ${en(placed.width_mm)} mm window on its outside wall.`,
        );
      }
      case 'add_door_between': {
        const a = room(call.args.a);
        const b = room(call.args.b);
        if (a.id === b.id) throw new Refusal('unsupported', 'a door needs two rooms');
        const kind = call.args.kind ?? 'door';
        const placed = placeDoorBetween(plan, an, a, b, kind);
        if (!placed.ok) throw new Refusal('would_break_check', placed.reason);
        numbers.push({ value: placed.width_mm, unit: 'mm', source: 'the engine default width' });
        return ok(
          [placed.command],
          `A ${en(placed.width_mm)} mm ${kind} between ${a.name} and ${b.name}.`,
        );
      }
      case 'remove_openings': {
        const a = room(call.args.room_id);
        const b = call.args.other_room_id ? room(call.args.other_room_id) : null;
        const ids = openingIdsIn(an, call.args.kind, a.id, b?.id ?? null);
        if (!ids.length)
          throw new Refusal('would_break_check', `No ${call.args.kind}s found there.`);
        numbers.push({ value: ids.length, unit: 'nos', source: 'openings found' });
        return ok(
          ids.map((id) => ({ type: 'remove_opening' as const, id })),
          `Remove ${ids.length} ${call.args.kind}${ids.length === 1 ? '' : 's'} from ${a.name}${b ? ` and ${b.name}` : ''}.`,
        );
      }
      case 'set_wall_height': {
        const v = length(call.args.height, 'the wall height');
        return ok(
          [{ type: 'set_wall_height', value_mm: v, source: 'user' }],
          `Wall height ${en(plan.wall_height.value_mm)} to ${en(v)} mm.`,
        );
      }
      case 'set_finish': {
        const mat = PLAN_MATERIALS.find(
          (m) => m.id === call.args.material_id && m.surface === call.args.surface,
        );
        if (!mat) throw new Refusal('unsupported', `no ${call.args.surface} finish of that name`);
        return ok(
          [{ type: 'set_style', [call.args.surface]: mat.id }],
          `${call.args.surface === 'floor' ? 'Floors' : 'Walls'}: ${mat.label}. Sizes do not change.`,
        );
      }
      case 'set_facing': {
        if (!quoteStatesFacing(said, call.args.facing, call.args.quote))
          throw new Refusal('invented_number', 'the facing is not stated in the request');
        return ok(
          [{ type: 'set_facing', facing: call.args.facing }],
          `The entrance side faces ${call.args.facing}.`,
        );
      }
      case 'add_lock':
      case 'remove_lock':
        // BF-070 (D-BF-0702): a lock change is not a plan edit; `planToolStep` handles it.
        throw new Refusal('unsupported', 'keeping things is a lock change, not a plan edit');
      case 'set_requirement':
        // BF-032 (D-BF-0324): it changes the requirements only, through `applySetRequirement`.
        throw new Refusal(
          'unsupported',
          'set_requirement changes the requirements, not the plan; use applySetRequirement',
        );
      case 'regenerate':
        // BF-051: new designs are made by `regenerateHome`; the current plan is never edited.
        throw new Refusal('unsupported', 'regenerate makes new designs; use regenerateHome');
      case 'add_room':
      case 'remove_room':
      case 'move_room':
      case 'resize_room_by':
      case 'add_bathroom_to':
      case 'set_kitchen_open':
      case 'add_parking':
      case 'set_room_finish':
        // BF-071 (D-BF-0710): rooms by reference, locks and the validation order; `planToolStep`
        // and `checkToolStep` run these through `roomOpCommands`.
        throw new Refusal('unsupported', 'room tools run through planToolStep or checkToolStep');
      case 'improve_vastu':
        // BF-194 (D-BF-1940): the search needs the Vastu settings and the locks; `planToolStep`
        // and `checkToolStep` run it through `improveVastu`.
        throw new Refusal(
          'unsupported',
          'improve_vastu runs through planToolStep or checkToolStep',
        );
      case 'place_furniture':
      case 'move_furniture':
      case 'rotate_furniture':
      case 'remove_furniture':
      case 'replace_furniture':
      case 'furnish_room':
        // BF-091: pieces by reference and engine placement; `planToolStep` runs
        // `furnitureToolCommands`.
        throw new Refusal(
          'unsupported',
          'furniture tools run through planToolStep or checkToolStep',
        );
      case 'propose_part_spec':
      case 'propose_part_edit':
        // AHS-P02.7: part proposals go through `/plans/{id}/parts/proposals`, never the plan
        // assistant's apply path.
        throw new Refusal('unsupported', PART_PROPOSAL_ELSEWHERE);
      case 'set_north': {
        const { bearing_deg, source, quote } = call.args;
        if (!(bearing_deg >= 0 && bearing_deg < 360))
          throw new Refusal('unsupported', 'North must be 0 to 359 degrees.');
        if (!quoteStatesNorth(said, bearing_deg, quote))
          throw new Refusal('invented_number', 'north is not stated in the request');
        return ok(
          [{ type: 'set_north', north: { bearing_deg, source, note: null } }],
          `North is ${bearing_deg} degrees clockwise from the top of the drawing.`,
        );
      }
    }
  } catch (err) {
    if (err instanceof Refusal) return { ok: false, reason_kind: err.kind, detail: err.message };
    throw err;
  }

  function ok(commands: PlanCommand[], summary: string): PlanToolResult {
    return { ok: true, commands, numbers, rooms: [...new Set(rooms)], summary };
  }
}

/** Provenance sources only a person's measurement or review may set (trust fields). */
export const TRUSTED_SOURCES: readonly PlanSource[] = ['calibrated', 'sensor', 'site_verified'];

/**
 * Whether a change touches trust (sub-task 4): a review added or removed, a site-verified north
 * set or replaced (BF-191; a north the person states may change), the plot changed, or any length (wall, opening, wall height) that becomes calibrated, sensor or site
 * verified when it was not. An edit may lower a source (an AI estimate the person edits becomes
 * `user`); it may never raise one. DS-043's harness check is stricter (any source change) and is
 * kept for its user-built fixtures; a generated plan's `ai_estimate` walls become `user` when moved.
 */
export function trustChanged(before: PlanScene, after: PlanScene): boolean {
  if (JSON.stringify(after.reviews) !== JSON.stringify(before.reviews)) return true;
  // BF-191 (D-BF-1918): a north the person states (`user` or `drawing`) may change; a site-verified
  // north may never be set or replaced by an edit.
  if (
    JSON.stringify(after.north) !== JSON.stringify(before.north) &&
    (after.north?.source === 'site_verified' || before.north?.source === 'site_verified')
  )
    return true;
  if (JSON.stringify(after.plot) !== JSON.stringify(before.plot)) return true;
  const raised = (prev: PlanSource | undefined, next: PlanSource) =>
    TRUSTED_SOURCES.includes(next) && prev !== next;
  const walls = new Map(before.walls.map((w) => [w.id, w.length.source]));
  if (after.walls.some((w) => raised(walls.get(w.id), w.length.source))) return true;
  const ops = new Map(before.openings.map((o) => [o.id, o.provenance.source]));
  if (after.openings.some((o) => raised(ops.get(o.id), o.provenance.source))) return true;
  return raised(before.wall_height.provenance.source, after.wall_height.provenance.source);
}
