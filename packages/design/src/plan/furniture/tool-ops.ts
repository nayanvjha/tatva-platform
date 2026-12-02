import type {
  FurnitureRef,
  PlanDirection,
  PlanFurniture,
  PlanScene,
  PlanToolCall,
  RoomRef,
} from '@tatva/contracts';
import { type Point, rotatePoint } from '../../geometry';
import { analysePlan } from '../analyse';
import { isQuoteOf, numbersIn } from '../brief-draft';
import { applyPlanCommands, type PlanCommand } from '../commands';
import { feetInches, metres, type SimpleUnits, simpleUnits } from '../display-units';
import { PlanCommandError } from '../errors';
import { nextPlanId } from '../model';
import { type RefOption, resolveRoomRef } from '../refs';
import type { PlanToolNumber, PlanToolRefusal } from '../tools';
import { alternativeLines, productAlternatives } from './alternatives';
import { roomAt } from './clearance';
import { type FurnitureCommand, genericPiece, placeFurniture, type PlaceOptions } from './commands';
import { notEnoughSpace } from './explain-space';
import { furnishRoom } from './furnish';
import {
  catalogueItem,
  catalogueLabel,
  cataloguePiece,
  type CatalogueFurnitureEntry,
  resolveCatalogueId,
} from './catalogue';
import { GENERIC_BADGE, genericFurniture, type GenericFurnitureItem } from './generic';
import { FURNITURE_BADGES } from './kinds';
import {
  type PlacementConfig,
  placementOptions,
  furnishPlacement,
  SANITARY_CATEGORIES,
  SANITARY_ESTIMATE_LINE,
} from './placement';

/**
 * BF-091 (D-BF-0911, D-BF-0912, D-BF-0914; REVIEW): the six furniture tools to BF-090 commands.
 * Pieces are found by `resolveFurnitureRef` (one piece or a question, never a guess) and rooms by
 * BF-070's `resolveRoomRef`. The engine places every piece (`placeFurniture`): no tool carries a
 * coordinate, and sizes come from `GENERIC_FURNITURE` only. A count or a seat number must be the
 * person's own words. A refusal leaves the plan unchanged; a piece that does not fit says why
 * with the engine's numbers (`notEnoughSpace`). The commands of one call apply and undo as one
 * step (`checkToolStep`, then the editor's history).
 */

export const FURNITURE_TOOLS = [
  'place_furniture',
  'move_furniture',
  'rotate_furniture',
  'remove_furniture',
  'replace_furniture',
  'furnish_room',
] as const;
export type FurnitureTool = (typeof FURNITURE_TOOLS)[number];
export type FurnitureToolCall = Extract<PlanToolCall, { name: FurnitureTool }>;

export function isFurnitureCall(call: PlanToolCall): call is FurnitureToolCall {
  return (FURNITURE_TOOLS as readonly string[]).includes(call.name);
}

/** Exact words of the prompt's section 8. */
export const FURNITURE_COPY = {
  place_title: 'Add {label} to {room}',
  piece_line: '{label}, {w} x {d}, against the {side} wall',
  furnish_title: 'Furnish {room} with {n} pieces',
  could_not_fit: 'Could not fit: {label}. {reason}',
  which: 'Which {piece} do you mean?',
  switch_off: 'Furniture is not available in this version yet.',
  not_understood:
    'I could not understand which piece you want yet. Try: add a double bed, add a sofa, furnish the bedroom.',
  applied: 'Added {label}.',
} as const;

const fill = (s: string, v: Record<string, string | number>) =>
  s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? `{${k}}`));

export interface FurnitureOpOptions {
  selection?: readonly string[];
  level_id?: string | null;
  units?: SimpleUnits;
  /**
   * BF-092 / DS-035: the catalogue variants the screen read (DS-032 `GET /catalogue/products`).
   * A `{ catalogue_id }` names one of them; without the list every catalogue id is unknown.
   */
  catalogue?: readonly CatalogueFurnitureEntry[];
  /**
   * IE-M1c/d/e: the placement rules the server switched on (`PLAN_STUDIO_PLACEMENT`). Absent:
   * all off, the placement before IE-M1c.
   */
  placement?: PlacementConfig;
}

export type FurnitureOpResult =
  | {
      ok: true;
      commands: PlanCommand[];
      numbers: PlanToolNumber[];
      rooms: string[];
      summary: string;
      /** The preview's piece lines (section 8), in the person's units. */
      pieces: string[];
    }
  | {
      ok: false;
      reason_kind: PlanToolRefusal;
      detail: string;
      question?: { text: string; options: RefOption[] };
      pieces?: string[];
    };

class Refused extends Error {
  constructor(
    readonly kind: PlanToolRefusal,
    detail: string,
    readonly question?: { text: string; options: RefOption[] },
    readonly pieces?: string[],
  ) {
    super(detail);
  }
}

// ---------------------------------------------------------------------------------------------
// Words

/** Plain words for a category, for questions ("Which bed do you mean?"). */
const CATEGORY_WORDS: Record<string, string> = {
  bed: 'bed',
  cot: 'cot',
  wardrobe: 'wardrobe',
  dresser: 'dresser',
  side_table: 'side table',
  sofa: 'sofa',
  chair: 'chair',
  coffee_table: 'coffee table',
  tv_unit: 'TV unit',
  bookshelf: 'bookshelf',
  console_table: 'console table',
  dining_set: 'dining set',
  cabinet: 'crockery unit',
  bench: 'bench',
  desk: 'study table',
  kitchen_base: 'kitchen base run',
  appliance: 'appliance space',
  pooja_unit: 'pooja unit',
  shoe_rack: 'shoe rack',
};

export const categoryWord = (c: string) => CATEGORY_WORDS[c] ?? c.replace(/_/g, ' ');

function refWord(ref: FurnitureRef, plan: PlanScene): string {
  if ('item' in ref) return genericFurniture(ref.item)?.label.toLowerCase() ?? 'piece';
  if ('category' in ref) return categoryWord(ref.category);
  if ('id' in ref) {
    const f = plan.furniture.find((x) => x.id === ref.id);
    return f ? f.item.label.toLowerCase() : 'piece';
  }
  return 'piece';
}

const lengthIn = (mm: number, units: SimpleUnits) =>
  units === 'metric' ? metres(mm) : feetInches(mm);

// ---------------------------------------------------------------------------------------------
// Sides

const DRAWING: Record<'left' | 'right' | 'front' | 'back', Point> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  front: { x: 0, y: -1 },
  back: { x: 0, y: 1 },
};

/** North on the plan for each facing (as `compassZone` in `validate.ts`). */
const NORTH: Record<NonNullable<PlanScene['facing']>, Point> = {
  north: { x: 0, y: -1 },
  east: { x: -1, y: 0 },
  south: { x: 0, y: 1 },
  west: { x: 1, y: 0 },
};

function compass(plan: PlanScene): Record<'north' | 'east' | 'south' | 'west', Point> | null {
  if (!plan.facing) return null;
  const n = NORTH[plan.facing];
  const e = { x: -n.y, y: n.x };
  return { north: n, east: e, south: { x: -n.x, y: -n.y }, west: { x: -e.x, y: -e.y } };
}

/**
 * The outward direction of a wall side on the plan (from the room into that wall). Left, right,
 * front and back are as the drawing is shown (front at the top, D-BF-0707); compass sides need
 * the plan's facing.
 */
export function sideVector(plan: PlanScene, side: PlanDirection): Point | null {
  if (side in DRAWING) return DRAWING[side as keyof typeof DRAWING];
  return compass(plan)?.[side as 'north'] ?? null;
}

const same = (a: Point, b: Point) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) < 1e-6;

/** The side a piece's back faces ("north" when the facing is known, else "left" and so on). */
export function pieceSide(plan: PlanScene, rotation: number): PlanDirection {
  const front = rotatePoint({ x: 0, y: 1 }, rotation);
  const back = { x: -Math.round(front.x), y: -Math.round(front.y) };
  const c = compass(plan);
  if (c) for (const [side, v] of Object.entries(c)) if (same(v, back)) return side as PlanDirection;
  for (const [side, v] of Object.entries(DRAWING)) if (same(v, back)) return side as PlanDirection;
  return 'back';
}

/** The opposite side ("the other wall"). */
export function oppositeSide(side: PlanDirection): PlanDirection {
  const o: Record<PlanDirection, PlanDirection> = {
    north: 'south',
    south: 'north',
    east: 'west',
    west: 'east',
    left: 'right',
    right: 'left',
    front: 'back',
    back: 'front',
  };
  return o[side];
}

/** "{label}, 6 ft 1 in x 6 ft 9 in, against the north wall". */
export function pieceLine(
  plan: PlanScene,
  item: Pick<GenericFurnitureItem, 'label' | 'width_mm' | 'depth_mm'>,
  rotation: number,
  units: SimpleUnits,
): string {
  return fill(FURNITURE_COPY.piece_line, {
    label: item.label,
    w: lengthIn(item.width_mm, units),
    d: lengthIn(item.depth_mm, units),
    side: pieceSide(plan, rotation),
  });
}

// ---------------------------------------------------------------------------------------------
// Pieces

export type FurnitureRefResult =
  | { ok: true; id: string }
  | { ok: false; kind: 'question'; question: string; options: RefOption[] }
  | { ok: false; kind: 'not_found'; message: string };

/** The room a piece stands in (by its centre), or null. */
export function pieceRoom(plan: PlanScene, f: PlanFurniture): string | null {
  try {
    return roomAt(analysePlan(plan, f.level_id), { x: f.x_mm, y: f.y_mm })?.room.id ?? null;
  } catch {
    return null;
  }
}

/** "Double bed in Bedroom 1" (a chip). */
export function pieceChip(plan: PlanScene, f: PlanFurniture): string {
  const roomId = pieceRoom(plan, f);
  const room = plan.rooms.find((r) => r.id === roomId);
  return room ? `${f.item.label} in ${room.name}` : f.item.label;
}

/**
 * BF-091 (D-BF-0912): one piece for a reference, or a question listing the pieces it fits ("Which
 * bed do you mean?" with a chip each), or not found. Never a guess. Pieces on the active floor
 * are tried first.
 */
export function resolveFurnitureRef(
  plan: PlanScene,
  ref: FurnitureRef,
  opts: { selection?: readonly string[]; level_id?: string | null } = {},
): FurnitureRefResult {
  const word = refWord(ref, plan);
  let cands: PlanFurniture[];
  if ('id' in ref) cands = plan.furniture.filter((f) => f.id === ref.id);
  else if ('selected' in ref)
    cands = plan.furniture.filter((f) => (opts.selection ?? []).includes(f.id));
  else {
    cands = plan.furniture.filter((f) =>
      'item' in ref ? f.item.ref === ref.item : f.category === ref.category,
    );
    if (ref.room) {
      const r = resolveRoomRef(plan, ref.room, opts.selection ?? [], {
        level_id: opts.level_id ?? null,
      });
      if (!r.ok)
        return r.kind === 'question'
          ? { ok: false, kind: 'question', question: r.question, options: r.options }
          : { ok: false, kind: 'not_found', message: r.message };
      cands = cands.filter((f) => pieceRoom(plan, f) === r.room_id);
    }
  }
  if (cands.length > 1 && opts.level_id) {
    const here = cands.filter((f) => f.level_id === opts.level_id);
    if (here.length) cands = here;
  }
  if (cands.length === 1) return { ok: true, id: cands[0]!.id };
  if (cands.length > 1) {
    const sorted = [...cands].sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
    return {
      ok: false,
      kind: 'question',
      question: fill(FURNITURE_COPY.which, { piece: word }),
      options: sorted.slice(0, 6).map((f) => ({ id: f.id, label: pieceChip(plan, f) })),
    };
  }
  if ('selected' in ref)
    return { ok: false, kind: 'not_found', message: 'Tap a piece on the plan first.' };
  return {
    ok: false,
    kind: 'not_found',
    message: `There is no ${word} on the plan yet.`,
  };
}

// ---------------------------------------------------------------------------------------------
// Numbers

const SEAT_RE =
  /(\d+|one|two|three|four|five|six|ek|do|teen|char|chaar|chhe|chhah)\s*[- ]?\s*(?:seater|seat|seats|sitter|door|log|logon|people|persons)\b/gi;
const SEAT_WORDS: Record<string, number> = { chhe: 6, chhah: 6 };
/** The seat or door number a key carries (`dining_6` is 6), or null. */
const KEY_NUMBER: Partial<Record<string, number>> = {
  dining_4: 4,
  dining_6: 6,
  sofa_2seat: 2,
  sofa_3seat: 3,
  wardrobe_2door: 2,
  wardrobe_3door: 3,
};

/**
 * A seat or door number the person said that the key does not carry ("a four-seater" named as
 * `dining_6`): an invented number. Only checked for pieces of the same kind.
 */
export function seatNumberConflict(said: string, key: string): boolean {
  const want = KEY_NUMBER[key];
  if (want === undefined) return false;
  const kind = key.split('_')[0]!;
  const t = said.toLowerCase();
  const kindWords: Record<string, RegExp> = {
    dining: /dining|khane/,
    sofa: /sofa|couch/,
    wardrobe: /wardrobe|almirah|almari|cupboard/,
  };
  if (!kindWords[kind]?.test(t)) return false;
  for (const m of t.matchAll(SEAT_RE)) {
    const w = m[1]!;
    const n = SEAT_WORDS[w] ?? numbersIn(w)[0];
    if (n !== undefined && n !== want) return true;
  }
  return false;
}

/** The quote is the person's words and states the count (a digit or a number word). */
export function quoteStatesCount(said: string, n: number, quote: string): boolean {
  return isQuoteOf(said, quote) && numbersIn(quote).includes(n);
}

const DEGREES = /(\d+)\s*(?:°|deg|degrees?|डिग्री)/i;

// ---------------------------------------------------------------------------------------------
// The mapper

interface Ctx {
  plan: PlanScene;
  said: string;
  catalogue: readonly CatalogueFurnitureEntry[];
  units: SimpleUnits;
  selection: readonly string[];
  level_id: string | null;
  rooms: string[];
  numbers: PlanToolNumber[];
  placement: PlacementConfig | null;
}

function room(ctx: Ctx, ref: RoomRef) {
  const r = resolveRoomRef(ctx.plan, ref, ctx.selection, { level_id: ctx.level_id });
  if (r.ok) {
    ctx.rooms.push(r.room_id);
    return ctx.plan.rooms.find((x) => x.id === r.room_id)!;
  }
  if (r.kind === 'question')
    throw new Refused('ambiguous', r.question, { text: r.question, options: r.options });
  throw new Refused('unknown_room', r.message);
}

function piece(ctx: Ctx, ref: FurnitureRef): PlanFurniture {
  const r = resolveFurnitureRef(ctx.plan, ref, {
    selection: ctx.selection,
    level_id: ctx.level_id,
  });
  if (!r.ok) {
    if (r.kind === 'question')
      throw new Refused('ambiguous', r.question, { text: r.question, options: r.options });
    throw new Refused('unknown_room', r.message);
  }
  const f = ctx.plan.furniture.find((x) => x.id === r.id)!;
  if (f.locked) throw new Refused('lock', 'This piece is locked. Unlock it first.');
  const roomId = pieceRoom(ctx.plan, f);
  if (roomId) ctx.rooms.push(roomId);
  return f;
}

/** The generic item behind a piece; words move and replace generic pieces only. */
function itemOf(f: PlanFurniture): GenericFurnitureItem {
  const item = f.item.kind === 'generic' ? genericFurniture(f.item.ref) : undefined;
  if (!item)
    throw new Refused(
      'unsupported',
      `Tatva can change only generic pieces by words for now. Use Advanced editing to change the ${f.item.label}.`,
    );
  return item;
}

function noSpace(ctx: Ctx, roomId: string, item: GenericFurnitureItem, fallback: string): never {
  const why = notEnoughSpace(ctx.plan, roomId, item.key, ctx.units)?.text ?? fallback;
  throw new Refused('no_space', why, undefined, [
    fill(FURNITURE_COPY.could_not_fit, { label: item.label, reason: why }),
  ]);
}

function vector(ctx: Ctx, side: PlanDirection): Point {
  const v = sideVector(ctx.plan, side);
  if (!v)
    throw new Refused(
      'unsupported',
      'Tatva does not know which way north is on this plan yet. Say the left, right, front or back wall instead.',
    );
  return v;
}

function add(
  plan: PlanScene,
  item: GenericFurnitureItem,
  roomId: string,
  id: string,
  at: { x_mm: number; y_mm: number; rotation_deg: number },
): FurnitureCommand {
  return {
    type: 'add_furniture',
    key: item.key,
    room_id: roomId,
    id,
    at: { x_mm: at.x_mm, y_mm: at.y_mm, rotation_deg: at.rotation_deg },
  };
}

const done = (
  ctx: Ctx,
  commands: FurnitureCommand[],
  summary: string,
  pieces: string[],
  /** BF-092 (D-BF-0922): the badges of the pieces added, each once; generic by default. */
  badges: readonly string[] = [GENERIC_BADGE],
): FurnitureOpResult => ({
  ok: true,
  commands: commands,
  numbers: ctx.numbers,
  rooms: [...new Set(ctx.rooms)],
  summary: summary.slice(0, 300),
  pieces: [...pieces, ...new Set(badges)].slice(0, 40).map((l) => l.slice(0, 200)),
});

/**
 * BF-092 / DS-035 (D-BF-0921): `place_furniture` with `{ catalogue_id }`. The id resolves to its
 * verified variant (an unknown or demo-only id is refused with the reason); the piece is placed by
 * the same `placeFurniture` and `add_furniture` command as a generic piece, one at a time (a count
 * is for generic pieces only).
 */
function placeProduct(
  call: Extract<FurnitureToolCall, { name: 'place_furniture' }>,
  ref: { catalogue_id: string },
  ctx: Ctx,
): FurnitureOpResult {
  const found = resolveCatalogueId(ctx.catalogue, ref.catalogue_id);
  if (!found.ok) throw new Refused('unsupported', found.message);
  if (call.args.count && call.args.count.value > 1)
    throw new Refused('unsupported', 'Add one real product at a time.');
  const e = found.entry;
  const r = room(ctx, call.args.room);
  const item = catalogueItem(e);
  const opts = placementOptions(
    ctx.placement,
    (spot) => cataloguePiece(e, '__candidate', r.level_id, spot),
    e.category,
    call.args.against ? { against: vector(ctx, call.args.against) } : {},
  );
  const at = placeFurniture(ctx.plan, item, r.id, undefined, opts);
  if (!at.ok) {
    if (at.reason === 'no_room') throw new Refused('would_break_check', at.message);
    const why = at.message;
    // IE-M1b: name the verified products of the same category that do fit; never swap one in.
    const alts = alternativeLines(productAlternatives(ctx.plan, r.id, e, ctx.catalogue), (mm) =>
      lengthIn(mm, ctx.units),
    );
    throw new Refused('no_space', why, undefined, [
      fill(FURNITURE_COPY.could_not_fit, { label: item.label, reason: why }),
      ...alts,
    ]);
  }
  const id = nextPlanId(ctx.plan, 'f');
  const rotation = call.args.turn ? (at.rotation_deg + call.args.turn) % 360 : at.rotation_deg;
  const step: FurnitureCommand[] = [
    {
      type: 'add_furniture',
      catalogue: e,
      room_id: r.id,
      id,
      at: { x_mm: at.x_mm, y_mm: at.y_mm, rotation_deg: at.rotation_deg },
    },
  ];
  if (rotation !== at.rotation_deg)
    step.push({ type: 'rotate_furniture', id, rotation_deg: rotation as 0 | 90 | 180 | 270 });
  const after = applyPlanCommands(ctx.plan, step);
  const placed = after.furniture.find((f) => f.id === id)!;
  return done(
    ctx,
    step,
    fill(FURNITURE_COPY.place_title, { label: catalogueLabel(e), room: r.name }),
    [pieceLine(ctx.plan, item, placed.rotation_deg, ctx.units)],
    [FURNITURE_BADGES.verified],
  );
}

function run(call: FurnitureToolCall, ctx: Ctx): FurnitureOpResult {
  const { plan, units } = ctx;
  switch (call.name) {
    case 'place_furniture': {
      if (typeof call.args.item !== 'string') return placeProduct(call, call.args.item, ctx);
      const item = genericFurniture(call.args.item);
      if (!item) throw new Refused('schema', 'Tatva does not know that piece.');
      if (seatNumberConflict(ctx.said, item.key))
        throw new Refused('invented_number', 'the seat number is not the one in the request');
      const count = call.args.count;
      if (count && !quoteStatesCount(ctx.said, count.value, count.quote))
        throw new Refused('invented_number', 'the number of pieces is not stated in the request');
      if (count)
        ctx.numbers.push({
          value: count.value,
          unit: 'nos',
          source: 'the count as stated',
          provenance: 'user',
        });
      const r = room(ctx, call.args.room);
      const opts = placementOptions(
        ctx.placement,
        (spot) => genericPiece(item, '__candidate', r.level_id, spot),
        item.category,
        call.args.against ? { against: vector(ctx, call.args.against) } : {},
      );
      let cur = plan;
      const cmds: FurnitureCommand[] = [];
      const lines: string[] = [];
      for (let i = 0; i < (count?.value ?? 1); i++) {
        const at = placeFurniture(cur, item, r.id, undefined, opts);
        if (!at.ok) {
          if (at.reason === 'no_room') throw new Refused('would_break_check', at.message);
          if (call.args.against && i === 0)
            throw new Refused(
              'no_space',
              `There is no free space for a ${item.label} against the ${call.args.against} wall of ${r.name}. Try another wall.`,
              undefined,
              [
                fill(FURNITURE_COPY.could_not_fit, {
                  label: item.label,
                  reason: `There is no free space against the ${call.args.against} wall.`,
                }),
              ],
            );
          noSpace({ ...ctx, plan: cur }, r.id, item, at.message);
        }
        const id = nextPlanId(cur, 'f');
        const rotation = call.args.turn
          ? (at.rotation_deg + call.args.turn) % 360
          : at.rotation_deg;
        const step: FurnitureCommand[] = [add(cur, item, r.id, id, at)];
        if (rotation !== at.rotation_deg)
          step.push({ type: 'rotate_furniture', id, rotation_deg: rotation as 0 | 90 | 180 | 270 });
        cur = applyPlanCommands(cur, step);
        cmds.push(...step);
        const placed = cur.furniture.find((f) => f.id === id)!;
        lines.push(pieceLine(plan, item, placed.rotation_deg, units));
      }
      const label = (count?.value ?? 1) > 1 ? `${item.label} x ${count!.value}` : item.label;
      return done(ctx, cmds, fill(FURNITURE_COPY.place_title, { label, room: r.name }), lines);
    }
    case 'move_furniture': {
      const f = piece(ctx, call.args.piece);
      const item = itemOf(f);
      const to = call.args.to;
      let roomId = pieceRoom(plan, f);
      let opts: PlaceOptions = { ignore: f.id };
      let where: string;
      if ('against' in to) {
        if (!roomId) throw new Refused('unknown_room', `The ${f.item.label} is not inside a room.`);
        opts = { ...opts, against: vector(ctx, to.against) };
        where = `to the ${to.against} wall`;
      } else if ('next_to' in to) {
        const other = piece(ctx, to.next_to);
        if (other.id === f.id)
          throw new Refused('unsupported', 'A piece cannot move next to itself.');
        roomId = pieceRoom(plan, other);
        if (!roomId)
          throw new Refused('unknown_room', `The ${other.item.label} is not inside a room.`);
        const back = sideVector(plan, pieceSide(plan, other.rotation_deg)) ?? undefined;
        opts = {
          ...opts,
          near: { x: other.x_mm, y: other.y_mm },
          ...(back ? { against: back } : {}),
        };
        where = `next to the ${other.item.label.toLowerCase()}`;
      } else {
        const r = room(ctx, to.room);
        roomId = r.id;
        where = `to ${r.name}`;
      }
      // IE-M1c/d: a move to a room or a wall prefers walking space; the piece's own place is left
      // out of the search and of the walking-space check (it is moving away from there).
      const without = ctx.placement?.clearance
        ? applyPlanCommands(plan, [{ type: 'remove_furniture', id: f.id }])
        : plan;
      const level = plan.rooms.find((x) => x.id === roomId)?.level_id ?? f.level_id;
      let at = placeFurniture(
        without,
        item,
        roomId,
        undefined,
        placementOptions(
          ctx.placement,
          (spot) => genericPiece(item, '__candidate', level, spot),
          item.category,
          opts,
        ),
      );
      if (!at.ok && 'next_to' in to)
        at = placeFurniture(plan, item, roomId, undefined, { ignore: f.id, near: opts.near! });
      if (!at.ok) {
        if (at.reason === 'no_room') throw new Refused('would_break_check', at.message);
        if ('room' in to) noSpace(ctx, roomId, item, at.message);
        throw new Refused(
          'no_space',
          `There is no free space to move the ${f.item.label} ${where}.`,
          undefined,
          [
            fill(FURNITURE_COPY.could_not_fit, {
              label: f.item.label,
              reason: `There is no free space ${where}.`,
            }),
          ],
        );
      }
      if (at.x_mm === f.x_mm && at.y_mm === f.y_mm && at.rotation_deg === f.rotation_deg)
        throw new Refused('unsupported', `The ${f.item.label} is already there.`);
      const cmds: FurnitureCommand[] = [
        { type: 'remove_furniture', id: f.id },
        add(plan, item, roomId, f.id, at),
      ];
      return done(ctx, cmds, `Move the ${f.item.label.toLowerCase()} ${where}`, [
        pieceLine(plan, item, at.rotation_deg, units),
      ]);
    }
    case 'rotate_furniture': {
      const f = piece(ctx, call.args.piece);
      const deg = DEGREES.exec(ctx.said);
      if (deg && Number(deg[1]) !== call.args.by)
        throw new Refused('invented_number', 'the turn is not the one in the request');
      const rotation = (Math.round(f.rotation_deg / 90) * 90 + call.args.by) % 360;
      const turnWords: Record<90 | 180 | 270, string> = {
        90: 'a quarter turn',
        180: 'half a turn',
        270: 'a quarter turn the other way',
      };
      const after = applyPlanCommands(plan, [
        { type: 'rotate_furniture', id: f.id, rotation_deg: rotation as 0 | 90 | 180 | 270 },
      ]);
      const turned = after.furniture.find((x) => x.id === f.id)!;
      return done(
        ctx,
        [{ type: 'rotate_furniture', id: f.id, rotation_deg: rotation as 0 | 90 | 180 | 270 }],
        `Turn the ${f.item.label.toLowerCase()} ${turnWords[call.args.by]}`,
        [pieceLine(after, { ...f.size, label: f.item.label }, turned.rotation_deg, units)],
      );
    }
    case 'remove_furniture': {
      const f = piece(ctx, call.args.piece);
      const r = plan.rooms.find((x) => x.id === pieceRoom(plan, f));
      return done(
        ctx,
        [{ type: 'remove_furniture', id: f.id }],
        r
          ? `Remove the ${f.item.label.toLowerCase()} from ${r.name}`
          : `Remove the ${f.item.label.toLowerCase()}`,
        [],
      );
    }
    case 'replace_furniture': {
      const f = piece(ctx, call.args.piece);
      const next = genericFurniture(call.args.with);
      if (!next) throw new Refused('schema', 'Tatva does not know that piece.');
      if (seatNumberConflict(ctx.said, next.key))
        throw new Refused('invented_number', 'the seat number is not the one in the request');
      if (f.item.kind === 'generic' && f.item.ref === next.key)
        throw new Refused('unsupported', `That is already a ${next.label}.`);
      const roomId = pieceRoom(plan, f);
      if (!roomId) throw new Refused('unknown_room', `The ${f.item.label} is not inside a room.`);
      const back = sideVector(plan, pieceSide(plan, f.rotation_deg)) ?? undefined;
      const near = { x: f.x_mm, y: f.y_mm };
      let at = placeFurniture(plan, next, roomId, undefined, {
        ignore: f.id,
        near,
        ...(back ? { against: back } : {}),
      });
      if (!at.ok) at = placeFurniture(plan, next, roomId, undefined, { ignore: f.id, near });
      if (!at.ok) {
        if (at.reason === 'no_room') throw new Refused('would_break_check', at.message);
        noSpace(
          { ...ctx, plan: applyPlanCommands(plan, [{ type: 'remove_furniture', id: f.id }]) },
          roomId,
          next,
          at.message,
        );
      }
      const cmds: FurnitureCommand[] = [
        { type: 'remove_furniture', id: f.id },
        add(plan, next, roomId, f.id, at),
      ];
      return done(
        ctx,
        cmds,
        `Replace the ${f.item.label.toLowerCase()} with a ${next.label.toLowerCase()}`,
        [pieceLine(plan, next, at.rotation_deg, units)],
      );
    }
    case 'furnish_room': {
      const r = room(ctx, call.args.room);
      const real = call.args.products === 'real';
      const res = furnishRoom(plan, r.id, call.args.style, units, {
        ...(real ? { catalogue: ctx.catalogue } : {}),
        ...furnishPlacement(ctx.placement),
      });
      if (res.no_set) throw new Refused('unsupported', res.no_set);
      const lines = res.placed.map((p) =>
        pieceLine(plan, p.catalogue ? catalogueItem(p.catalogue) : p.item, p.rotation_deg, units),
      );
      const badges = res.placed.map((p) =>
        p.catalogue ? FURNITURE_BADGES.verified : FURNITURE_BADGES.generic,
      );
      const misses = res.unplaced.map((u) =>
        fill(FURNITURE_COPY.could_not_fit, { label: u.item.label, reason: u.reason }),
      );
      const already = res.already.map((i) => `Already there: ${i.label}.`);
      const instead = res.generic_instead.map((u) => u.reason);
      // IE-M1e: the bathroom fixtures' sizes are Tatva estimates, said plainly in the preview.
      const estimate = res.placed.some((p) => SANITARY_CATEGORIES.has(p.item.category))
        ? [SANITARY_ESTIMATE_LINE]
        : [];
      if (!res.placed.length) {
        if (!misses.length)
          throw new Refused(
            'unsupported',
            `${r.name} already has the basic pieces.`,
            undefined,
            already,
          );
        throw new Refused('no_space', `None of the basic pieces fit in ${r.name}.`, undefined, [
          ...misses,
          ...already,
        ]);
      }
      return done(
        ctx,
        res.commands,
        fill(FURNITURE_COPY.furnish_title, { room: r.name, n: res.placed.length }),
        [...lines, ...estimate, ...misses, ...instead, ...already],
        badges,
      );
    }
  }
}

/** One furniture tool call to BF-090 commands, or a refusal with its reason. Pure. */
export function furnitureToolCommands(
  call: FurnitureToolCall,
  plan: PlanScene,
  said: string,
  opts: FurnitureOpOptions = {},
): FurnitureOpResult {
  const ctx: Ctx = {
    plan,
    said,
    units: opts.units ?? simpleUnits(plan.display_units),
    selection: opts.selection ?? [],
    level_id: opts.level_id ?? null,
    catalogue: opts.catalogue ?? [],
    rooms: [],
    numbers: [],
    placement: opts.placement ?? null,
  };
  try {
    return run(call, ctx);
  } catch (err) {
    if (err instanceof Refused)
      return {
        ok: false,
        reason_kind: err.kind,
        detail: err.message.slice(0, 600),
        ...(err.question ? { question: err.question } : {}),
        ...(err.pieces ? { pieces: err.pieces.map((l) => l.slice(0, 200)) } : {}),
      };
    if (err instanceof PlanCommandError)
      return { ok: false, reason_kind: 'would_break_check', detail: err.message };
    throw err;
  }
}
