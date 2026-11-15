import type { LockZone, PlanRoom, PlanScene, RoomRef, RoomType } from '@tatva/contracts';
import type { Point } from '../geometry';
import { analysePlan, type PlanAnalysis, polygonCentroid } from './analyse';
import { normaliseRoomText } from './tools';
import { compassZone } from './validate';

/**
 * BF-070 (D-BF-0707, REVIEW): the one room reference resolver (spec `08` rule 2). Locks, BF-071's
 * commands and BF-072's reader all turn a `RoomRef` into one room here; no other resolver may be
 * written. A reference that fits more than one room gives a question listing them, never a guess;
 * one that fits none gives a plain sentence. Front, back, left and right need the facing: without
 * it the answer is the question "Which way does the front of the house face?".
 *
 * Front is the top of the drawing, the side `facing` names (as `set_facing` reads "the entrance
 * faces east"); left and right are as the drawing is shown with the front at the top (D-BF-0707).
 * Pure: the same plan, reference and selection give the same answer.
 */

export interface RefOption {
  id: string;
  label: string;
}

export type RoomRefResult =
  | { ok: true; room_id: string }
  | { ok: false; kind: 'question'; question: string; options: RefOption[] }
  | { ok: false; kind: 'not_found'; message: string };

export interface ResolveRoomRefOptions {
  /** The active floor: rooms on it are tried first; other floors only when none fits there. */
  level_id?: string | null;
}

/** A room type in plain lower-case words ("pooja room", "master bedroom"). */
export const ROOM_TYPE_WORDS: Record<RoomType, string> = {
  living: 'living room',
  bedroom: 'bedroom',
  master_bedroom: 'master bedroom',
  kids_bedroom: "children's bedroom",
  kitchen: 'kitchen',
  dining: 'dining room',
  bathroom: 'bathroom',
  balcony: 'balcony',
  study: 'study',
  pooja: 'pooja room',
  foyer: 'foyer',
  utility: 'utility room',
  other: 'room',
};

/** "bedroom" also means the master and children's bedrooms; every other type means itself. */
const TYPE_FAMILY: Partial<Record<RoomType, readonly RoomType[]>> = {
  bedroom: ['bedroom', 'master_bedroom', 'kids_bedroom'],
};

/** Words that name a type when a name reference matches no room name. */
const NAME_TYPE_WORDS: [RegExp, RoomType][] = [
  [/^(pooja|puja|mandir)( room)?$/, 'pooja'],
  [/^(living|hall|drawing)( room)?$/, 'living'],
  [/^kitchen$/, 'kitchen'],
  [/^dining( room)?$/, 'dining'],
  [/^bedroom$/, 'bedroom'],
  [/^master bedroom$/, 'master_bedroom'],
  [/^(bathroom|toilet|washroom)$/, 'bathroom'],
  [/^balcony$/, 'balcony'],
  [/^(study|office)$/, 'study'],
  [/^foyer$/, 'foyer'],
  [/^utility( room)?$/, 'utility'],
];

const norm = (s: string) => normaliseRoomText(s).trim();

/** "A", "A or B", "A, B or C". */
export function orList(items: readonly string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}`;
}

/** Most rooms named in one question. */
const QUESTION_ROOMS_MAX = 6;

function question(what: string, rooms: readonly PlanRoom[]): RoomRefResult {
  const shown = rooms.slice(0, QUESTION_ROOMS_MAX);
  const names = shown.map((r) => r.name);
  const text = `Which ${what}: ${orList(names)}?`;
  return {
    ok: false,
    kind: 'question',
    question: text.length <= 200 ? text : `Which ${what} do you mean?`,
    options: shown.map((r) => ({ id: r.id, label: r.name })),
  };
}

const notFound = (message: string): RoomRefResult => ({ ok: false, kind: 'not_found', message });

/** One room, a question, or not found, from a list of candidates. */
function pick(cands: readonly PlanRoom[], what: string, none: string): RoomRefResult {
  if (cands.length === 1) return { ok: true, room_id: cands[0]!.id };
  if (cands.length > 1) return question(what, cands);
  return notFound(none);
}

/** The candidates on the active floor when any fit there, else on every floor. */
function onFloor(cands: readonly PlanRoom[], levelId: string | null | undefined): PlanRoom[] {
  if (!levelId) return [...cands];
  const here = cands.filter((r) => r.level_id === levelId);
  return here.length ? here : [...cands];
}

function ofType(plan: PlanScene, type: RoomType): PlanRoom[] {
  const family = TYPE_FAMILY[type] ?? [type];
  return plan.rooms.filter((r) => family.includes(r.type));
}

/** A capitalised type word for "I could not find a Pooja room." style sentences. */
const aType = (type: RoomType) => {
  const w = ROOM_TYPE_WORDS[type];
  return `${/^[aeiou]/.test(w) ? 'an' : 'a'} ${w}`;
};

export function resolveRoomRef(
  plan: PlanScene,
  ref: RoomRef,
  selection: readonly string[] = [],
  opts: ResolveRoomRefOptions = {},
): RoomRefResult {
  if ('id' in ref) {
    const room = plan.rooms.find((r) => r.id === ref.id);
    return room ? { ok: true, room_id: room.id } : notFound('I could not find that room.');
  }
  if ('selected' in ref) {
    const picked = plan.rooms.filter((r) => selection.includes(r.id));
    if (picked.length === 0)
      return {
        ok: false,
        kind: 'question',
        question: 'Which room do you mean? Tap it on the plan, or say its name.',
        options: [],
      };
    return pick(picked, 'room', 'I could not find that room.');
  }
  if ('towards' in ref) {
    if (!plan.facing)
      return {
        ok: false,
        kind: 'question',
        question: 'Which way does the front of the house face?',
        options: (['north', 'east', 'south', 'west'] as const).map((f) => ({
          id: f,
          label: f[0]!.toUpperCase() + f.slice(1),
        })),
      };
    const base = ref.type ? ofType(plan, ref.type) : plan.rooms;
    const cands = onFloor(base, opts.level_id).filter((r) => {
      const p = roomPosition(plan, r);
      if (!p) return false;
      switch (ref.towards) {
        case 'front':
          return p.v < 0.5;
        case 'back':
          return p.v > 0.5;
        case 'left':
          return p.u < 0.5;
        case 'right':
          return p.u > 0.5;
      }
    });
    const what = ref.type ? ROOM_TYPE_WORDS[ref.type] : 'room';
    const where = ref.towards === 'front' || ref.towards === 'back' ? 'at the' : 'on the';
    return pick(
      cands,
      what,
      `I could not find ${aType(ref.type ?? 'other')} ${where} ${ref.towards}.`,
    );
  }
  if ('type' in ref) {
    const cands = onFloor(ofType(plan, ref.type), opts.level_id);
    return pick(
      cands,
      ROOM_TYPE_WORDS[ref.type],
      `I could not find ${aType(ref.type)} in the plan.`,
    );
  }
  // By name: an exact name first, then a name holding the words, then a type word.
  const wanted = norm(ref.name);
  const shown = ref.name.trim().replace(/\s+/g, ' ');
  if (!wanted) return notFound(`I could not find a room called ${shown}.`);
  const exact = plan.rooms.filter((r) => norm(r.name) === wanted);
  if (exact.length) return pick(onFloor(exact, opts.level_id), 'room', '');
  const partial = plan.rooms.filter((r) => ` ${norm(r.name)} `.includes(` ${wanted} `));
  if (partial.length) return pick(onFloor(partial, opts.level_id), shown.toLowerCase(), '');
  const typeWord = NAME_TYPE_WORDS.find(([re]) => re.test(wanted));
  if (typeWord) {
    const cands = onFloor(ofType(plan, typeWord[1]), opts.level_id);
    if (cands.length) return pick(cands, ROOM_TYPE_WORDS[typeWord[1]], '');
  }
  return notFound(`I could not find a room called ${shown}.`);
}

/** "Pooja room", "Bedroom", "Children's bedroom": the type words with a capital first letter. */
export function capitalType(type: RoomType): string {
  const w = ROOM_TYPE_WORDS[type];
  return w[0]!.toUpperCase() + w.slice(1);
}

// ---------------------------------------------------------------------------------------------
// Where a room sits (no coordinate leaves this file).

/** The room's centre (its outline's centroid, or its anchor when it is not closed). */
function roomCentre(plan: PlanScene, room: PlanRoom, an?: PlanAnalysis): Point {
  const g = (an ?? analysePlan(plan, room.level_id)).rooms.find((r) => r.room.id === room.id);
  return g?.polygon && g.polygon.length >= 3
    ? polygonCentroid(g.polygon)
    : { x: room.anchor.x_mm, y: room.anchor.y_mm };
}

/** The room's centre as a fraction across (u, left to right) and down (v, top to bottom) the
 * drawing of its floor; null when the floor has no walls. */
export function roomPosition(
  plan: PlanScene,
  room: PlanRoom,
  an?: PlanAnalysis,
): { u: number; v: number } | null {
  const nodes = plan.nodes.filter((n) => n.level_id === room.level_id);
  if (!nodes.length) return null;
  const xs = nodes.map((n) => n.x_mm);
  const ys = nodes.map((n) => n.y_mm);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const c = roomCentre(plan, room, an);
  return { u: (c.x - x0) / Math.max(1, x1 - x0), v: (c.y - y0) / Math.max(1, y1 - y0) };
}

/**
 * The room's compass zone (`ne`, `se`, `sw`, `nw`) from the plan's facing with `compassZone`, or
 * `unknown` when the facing is not set. A stored `north` bearing is NOT used here: BF-191's true
 * north and 3 by 3 zones replace this in a later prompt (D-BF-0705). `an` is the analysis of the
 * room's floor, when the caller has it.
 */
export function roomZone(plan: PlanScene, roomId: string, an?: PlanAnalysis): LockZone {
  const room = plan.rooms.find((r) => r.id === roomId);
  if (!room || !plan.facing) return 'unknown';
  const p = roomPosition(plan, room, an);
  if (!p) return 'unknown';
  return compassZone(plan.facing, p.u, p.v);
}

/** A zone in words: "north-east", or "" for `unknown`. */
export const LOCK_ZONE_WORDS: Record<LockZone, string> = {
  ne: 'north-east',
  se: 'south-east',
  sw: 'south-west',
  nw: 'north-west',
  unknown: '',
};
