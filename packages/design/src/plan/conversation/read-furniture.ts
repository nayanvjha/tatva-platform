import {
  FURNITURE_COUNT_MAX,
  type FurnitureRef,
  type InterpretResult,
  type PlanDirection,
  type PlanScene,
  PlanToolCall,
  type RoomRef,
} from '@tatva/contracts';
import { isQuoteOf } from '../brief-draft';
import {
  blankFurniture,
  FURNITURE_HINT,
  type FurnitureMention,
  furnitureMentions,
} from '../furniture/words';
import { genericFurniture } from '../furniture/generic';
import {
  FURNITURE_COPY,
  oppositeSide,
  pieceChip,
  pieceRoom,
  pieceSide,
  resolveFurnitureRef,
} from '../furniture/tool-ops';
import type { EditMemory, PendingEdit } from './memory';
import { pendingEdit } from './memory';

/**
 * BF-091 (requirement 6; D-BF-0916, REVIEW): the furniture sentences of the rule-based edit
 * reader, kept in one file beside `interpret-edit.ts` so other readers merge easily. It reads
 * "add a king-size bed (in the master bedroom)", "put a six-seater dining table in the dining
 * room", "turn the bed", "move the sofa to the other wall", "remove the study table", "replace
 * the double bed with a single bed" and "furnish the bedroom", and the Hindi and Hinglish forms
 * ("bedroom mein bed lagao", "sofa hata do", "bed ghuma do", "bedroom ko furnish karo", "chhe log
 * ke liye dining table"). Pieces come from the one word table (`FURNITURE_WORDS`); rooms through
 * the edit reader's own mentions and `resolveRoomRef`; pieces already on the plan through
 * `resolveFurnitureRef`. A reference that fits more than one piece or room is a question, never a
 * guess. A count is quoted from the person's words. With the furniture switch off, a furniture
 * sentence gets "Furniture is not available in this version yet." No model; nothing changes here.
 */

/** The parts of the edit reader this file uses (passed in, so there is no import cycle). */
export interface FurnitureReaderParts<M> {
  mentions: (t: string, plan: PlanScene) => M[];
  /** One room for a mention, or the reading to return (a question). */
  resolve: (
    m: M,
    asking: { call: PlanToolCall; hole: 'room' } | null,
  ) => { ok: true; id: string } | { ok: false; reading: FurnitureReading };
  roomOptions: () => { id: string; label: string }[];
}

export interface FurnitureReading {
  result: InterpretResult;
  rooms: string[];
  pending?: PendingEdit;
}

export interface FurnitureReadContext {
  plan: PlanScene;
  selection?: readonly string[];
  level_id?: string | null;
  memory?: EditMemory;
  /** `PLAN_STUDIO_FURNITURE`: off (the default) answers with the switch-off sentence. */
  furniture?: boolean;
  /** The piece changed most recently ("turn it"). */
  last_piece?: string | null;
}

/** The three example sentences of the furniture "not understood" answer (section 8). */
export const FURNITURE_SUGGESTIONS = [
  'Add a double bed',
  'Add a sofa',
  'Furnish the bedroom',
] as const;

type MentionLike = { start: number; end: number; ref: RoomRef | 'it' };

const FURNISH =
  /\bfurnish(?:ed|ing)?\b|\b(?:add|put|place|daal do|daalo|laga do|lagao) (?:some |basic |the )?furniture\b|\bfill (?:it|this|the [a-z ]+?) with furniture\b|फर्निश/;
const REPLACE = /\b(?:replace|swap|exchange|change|badlo|badal do|badliye)\b|\bki jagah\b/;
const REMOVE =
  /\b(?:remove|delete|take out|take away|get rid of|hata do|hatao|hata dijiye|hata|nikal do|nikalo|nikal|don't want|do not want)\b|हटा|निकाल/;
const ROTATE =
  /\b(?:turn|rotate|spin|ghuma do|ghumao|ghuma|ghumaa do|ghumaa|palat do|palto)\b|घुमा|पलट/;
const MOVE =
  /\b(?:move|shift|slide|push|khiskao|khiska do|khiska|sarkao|sarka do|le jao|le jaao)\b|खिसका|सरका/;
const PLACE =
  /\b(?:add|put|place|want|need|get|include|lagao|laga do|laga dijiye|laga|rakh do|rakho|rakhna|daal do|daalo|chahiye|chaahiye|add karo|add kar do|give me)\b|लगा|रख|चाहिए/;
const KEEP_IN = /\bkeep (?:a |an |the )?.*\b(?:in|mein)\b/;
const MINIMAL = /\b(?:minimal|basic|basics|simple|simply|just the essentials|kam|thoda)\b/;

const SIDE_WORDS: readonly [RegExp, PlanDirection][] = [
  [/\b(?:north|uttar)\b/, 'north'],
  [/\b(?:east|purab|purv)\b/, 'east'],
  [/\b(?:south|dakshin)\b/, 'south'],
  [/\b(?:west|pashchim)\b/, 'west'],
  [/\bleft\b/, 'left'],
  [/\bright\b/, 'right'],
  [/\b(?:front|aage)\b/, 'front'],
  [/\b(?:back|rear|peeche)\b/, 'back'],
];
const SIDE_RE =
  /\b(north|east|south|west|uttar|purab|purv|dakshin|pashchim|left|right|front|aage|back|rear|peeche)(?: side)? (?:wall|deewar|diwar|side)\b/;
const OTHER_WALL =
  /\b(?:other|opposite|facing) (?:wall|side)\b|\b(?:doosri|dusri|samne wali|saamne wali) (?:wall|deewar|diwar|taraf)\b/;
const NEXT_TO_BEFORE = /\b(?:next to|beside|near|by|alongside|close to)(?: the| my| our)?\s*$/;
const NEXT_TO_AFTER = /^\s*(?:ke paas|ke pass|ke bagal(?: mein)?|ke saath|ke sath)\b/;

const COUNT_WORDS: Record<string, number> = {
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  do: 2,
  teen: 3,
  char: 4,
  chaar: 4,
  दो: 2,
  तीन: 3,
  चार: 4,
};
const COUNT_BEFORE =
  /(?:^|\s)(\d+|two|three|four|five|six|do|teen|char|chaar|दो|तीन|चार)\s*(?:more\s+|aur\s+)?$/;

const sideIn = (s: string): PlanDirection | null => {
  const m = SIDE_RE.exec(s);
  if (!m) return null;
  return SIDE_WORDS.find(([re]) => re.test(m[1]!))?.[1] ?? null;
};

const wholeQuote = (text: string) => text.trim().replace(/\s+/g, ' ').slice(0, 120).trim();

const parse = (call: unknown): PlanToolCall | null => {
  const p = PlanToolCall.safeParse(call);
  return p.success ? p.data : null;
};

function reading(result: InterpretResult, rooms: string[] = [], pending?: PendingEdit) {
  return { result, rooms, ...(pending ? { pending } : {}) };
}

const say = (text: string): FurnitureReading =>
  reading({ kind: 'answer', reader: 'rule', text, sources: [] });

const notUnderstood = (): FurnitureReading =>
  reading({ kind: 'not_understood', reader: 'rule', suggestions: [...FURNITURE_SUGGESTIONS] });

function asked(
  text: string,
  options: { id: string; label: string }[],
  pending?: PendingEdit,
): FurnitureReading {
  return reading(
    {
      kind: 'question',
      reader: 'rule',
      question: text.slice(0, 200),
      ...(options.length
        ? {
            options: options
              .slice(0, 6)
              .map((o) => ({ id: o.id.slice(0, 40), label: o.label.slice(0, 80) })),
          }
        : {}),
    },
    [],
    pending,
  );
}

function commands(call: PlanToolCall, summary: string, rooms: string[] = []): FurnitureReading {
  return reading(
    { kind: 'commands', reader: 'rule', commands: [call], summary: summary.slice(0, 300) },
    rooms,
  );
}

/** A piece reference for a mention: a kind word means any piece of that category. */
function refFor(m: FurnitureMention, room?: RoomRef): FurnitureRef {
  const item = genericFurniture(m.key)!;
  const base: FurnitureRef = m.bare ? { category: item.category } : { item: m.key };
  return room ? { ...base, room } : base;
}

/** A furniture call with its `piece` (or `to.next_to`) set to a chosen piece. */
function fillPiece(call: PlanToolCall, hole: 'piece' | 'next_to', id: string): PlanToolCall | null {
  const args = { ...(call.args as Record<string, unknown>) };
  if (hole === 'next_to') args.to = { next_to: { id } };
  else args.piece = { id };
  return parse({ name: call.name, args });
}

const roomNameOf = (plan: PlanScene, id: string) =>
  plan.rooms.find((r) => r.id === id)?.name ?? 'the room';

/** One piece for a reference, or the question (with its pending answer). */
function onePiece(
  ref: FurnitureRef,
  ctx: FurnitureReadContext,
  call: PlanToolCall | null,
  hole: 'piece' | 'next_to',
  text: string,
): { ok: true; id: string } | { ok: false; reading: FurnitureReading } {
  const r = resolveFurnitureRef(ctx.plan, ref, {
    selection: ctx.selection ?? [],
    level_id: ctx.level_id ?? null,
  });
  if (r.ok) return r;
  if (r.kind === 'question')
    return {
      ok: false,
      reading: asked(
        r.question,
        r.options,
        call ? { ask: 'piece', call, hole, said: text } : undefined,
      ),
    };
  return { ok: false, reading: say(r.message) };
}

/** "Double bed in Bedroom 1": a tapped piece chip (or its words) finishing the open question. */
function readPieceAnswer(text: string, ctx: FurnitureReadContext): FurnitureReading | null {
  const pending = ctx.memory ? pendingEdit(ctx.memory) : null;
  if (!pending || pending.ask !== 'piece') return null;
  const said = text.trim().toLowerCase();
  const hit = ctx.plan.furniture.filter((f) => pieceChip(ctx.plan, f).toLowerCase() === said);
  if (hit.length !== 1) return null;
  const call = fillPiece(pending.call, pending.hole, hit[0]!.id);
  return call ? commands(call, furnitureSummary(call, ctx.plan)) : null;
}

/** The person's words for the call, as the conversation shows it before the preview. */
export function furnitureSummary(call: PlanToolCall, plan: PlanScene): string {
  const pieceWords = (ref: FurnitureRef) => {
    if ('id' in ref) return plan.furniture.find((f) => f.id === ref.id)?.item.label ?? 'piece';
    if ('item' in ref) return genericFurniture(ref.item)?.label ?? 'piece';
    if ('category' in ref) return ref.category.replace(/_/g, ' ');
    return 'selected piece';
  };
  const lower = (s: string) => s.toLowerCase();
  switch (call.name) {
    case 'place_furniture': {
      const one =
        (typeof call.args.item === 'string' ? genericFurniture(call.args.item)?.label : null) ??
        'piece';
      const label = call.args.count ? `${one} x ${call.args.count.value}` : one;
      const room = 'id' in call.args.room ? roomNameOf(plan, call.args.room.id) : 'the room';
      return FURNITURE_COPY.place_title.replace('{label}', label).replace('{room}', room);
    }
    case 'move_furniture':
      return `Move the ${lower(pieceWords(call.args.piece))}.`;
    case 'rotate_furniture':
      return `Turn the ${lower(pieceWords(call.args.piece))}.`;
    case 'remove_furniture':
      return `Remove the ${lower(pieceWords(call.args.piece))}.`;
    case 'replace_furniture':
      return `Replace the ${lower(pieceWords(call.args.piece))} with a ${lower(genericFurniture(call.args.with)?.label ?? 'piece')}.`;
    case 'furnish_room': {
      const room = 'id' in call.args.room ? roomNameOf(plan, call.args.room.id) : 'the room';
      return `Furnish ${room}.`;
    }
    default:
      return 'Change the furniture.';
  }
}

/**
 * The furniture reading of one sentence, or null when it is not about furniture. `t` is the
 * reader's normalised words (`editWords`).
 */
export function readFurniture<M extends MentionLike>(
  text: string,
  t: string,
  ctx: FurnitureReadContext,
  parts: FurnitureReaderParts<M>,
): FurnitureReading | null {
  const answer = readPieceAnswer(text, ctx);
  if (answer) return answer;
  const fms = furnitureMentions(t);
  const furnish = FURNISH.test(t);
  const anyVerb =
    PLACE.test(t) || REMOVE.test(t) || ROTATE.test(t) || MOVE.test(t) || REPLACE.test(t);
  // "turn it", "remove it": the piece changed last, when the screen says one was (`last_piece`).
  const itPiece =
    !fms.length &&
    !!ctx.furniture &&
    !!ctx.last_piece &&
    (ROTATE.test(t) || REMOVE.test(t) || MOVE.test(t)) &&
    /\b(?:it|that|ise|isko|use)\b/.test(t);
  if (!fms.length && !furnish && !itPiece) {
    if (FURNITURE_HINT.test(t) && anyVerb)
      return ctx.furniture ? notUnderstood() : say(FURNITURE_COPY.switch_off);
    return null;
  }
  if (!ctx.furniture) return say(FURNITURE_COPY.switch_off);
  const { plan } = ctx;
  const tb = blankFurniture(t, fms);
  const ms = parts.mentions(tb, plan);
  const roomMs = ms.filter((m) => m.ref !== 'it');
  const itMs = ms.filter((m) => m.ref === 'it');
  const selectedRoom = () => {
    const picked = plan.rooms.filter((r) => (ctx.selection ?? []).includes(r.id));
    return picked.length === 1 ? picked[0]!.id : null;
  };

  // "furnish the bedroom", "bedroom ko furnish karo".
  if (furnish && (!fms.length || /\bfurnish/.test(t))) {
    const style = MINIMAL.test(t) ? 'minimal' : 'standard';
    const placeholder = parse({ name: 'furnish_room', args: { room: { selected: true }, style } });
    if (!placeholder) return null;
    const m = ms[0];
    let id: string | null = null;
    if (m) {
      const got = parts.resolve(m, { call: placeholder, hole: 'room' });
      if (!got.ok) return got.reading;
      id = got.id;
    } else id = selectedRoom();
    if (!id)
      return asked('Which room should Tatva furnish?', parts.roomOptions(), {
        ask: 'room',
        call: placeholder,
        hole: 'room',
        said: text,
      });
    const call = parse({ name: 'furnish_room', args: { room: { id }, style } });
    return call ? commands(call, furnitureSummary(call, plan), [id]) : null;
  }

  const first = fms[0];
  const second = fms[1];
  const lastPiece =
    ctx.last_piece && plan.furniture.some((f) => f.id === ctx.last_piece) ? ctx.last_piece : null;
  /** The subject piece: the first piece named, else "it" (the last piece changed). */
  const subject = (room?: RoomRef): FurnitureRef | null => {
    if (first) return refFor(first, room);
    if (itMs.length && lastPiece) return { id: lastPiece };
    if (/\b(?:this|selected) (?:piece|one)\b/.test(t)) return { selected: true };
    return null;
  };
  const roomRefOf = (m: M | undefined): RoomRef | undefined =>
    m && m.ref !== 'it' ? m.ref : undefined;

  // "replace the double bed with a single bed", "double bed ki jagah single bed lagao".
  if (REPLACE.test(t) && first && second) {
    const piece = refFor(first, roomRefOf(roomMs[0]));
    const placeholder = parse({
      name: 'replace_furniture',
      args: { piece: { selected: true }, with: second.key },
    });
    if (!placeholder) return null;
    const got = onePiece(piece, ctx, placeholder, 'piece', text);
    if (!got.ok) return got.reading;
    const call = parse({
      name: 'replace_furniture',
      args: { piece: { id: got.id }, with: second.key },
    });
    return call ? commands(call, furnitureSummary(call, plan)) : null;
  }

  // "remove the study table", "sofa hata do".
  if (REMOVE.test(t)) {
    const ref = subject(roomRefOf(roomMs[0]));
    if (!ref) return notUnderstood();
    return finishPiece('remove_furniture', ref, {}, ctx, text);
  }

  // "turn the bed", "bed ghuma do", "turn it around".
  if (ROTATE.test(t)) {
    const ref = subject(roomRefOf(roomMs[0]));
    if (!ref) return notUnderstood();
    const by = /\b(?:around|round|180|half|ulta|ulat|palat|palto)\b|पलट/.test(t)
      ? 180
      : /\b(?:anti[- ]?clockwise|counter[- ]?clockwise|270|ulti)\b/.test(t)
        ? 270
        : 90;
    return finishPiece('rotate_furniture', ref, { by }, ctx, text);
  }

  // "move the sofa to the other wall", "move the bed to the north wall", "move the chair next to
  // the desk", "move the sofa to the living room".
  if (MOVE.test(t)) {
    const nextTo =
      second &&
      (NEXT_TO_BEFORE.test(t.slice(0, second.start)) || NEXT_TO_AFTER.test(t.slice(second.end)))
        ? second
        : null;
    const side = sideIn(tb);
    const other = OTHER_WALL.test(tb);
    // A room named after the piece is where it goes; one named with it says which piece.
    const into =
      !side && !other && !nextTo ? roomMs.find((m) => !first || m.start > first.end) : undefined;
    const ownRoom = roomMs.find((m) => m !== into);
    const ref = subject(roomRefOf(ownRoom));
    if (!ref) return notUnderstood();
    if (nextTo)
      return finishPiece('move_furniture', ref, { to: { next_to: refFor(nextTo) } }, ctx, text);
    if (side) return finishPiece('move_furniture', ref, { to: { against: side } }, ctx, text);
    if (other) {
      const got = onePiece(ref, ctx, null, 'piece', text);
      if (!got.ok) return got.reading;
      const f = plan.furniture.find((x) => x.id === got.id)!;
      const opposite = oppositeSide(pieceSide(plan, f.rotation_deg));
      return finishPiece(
        'move_furniture',
        { id: got.id },
        { to: { against: opposite } },
        ctx,
        text,
      );
    }
    if (into) {
      const placeholder = parse({
        name: 'move_furniture',
        args: { piece: ref, to: { room: { selected: true } } },
      });
      const got = parts.resolve(into, null);
      if (!got.ok) return got.reading;
      if (!placeholder) return null;
      return finishPiece('move_furniture', ref, { to: { room: { id: got.id } } }, ctx, text);
    }
    return asked('Where should it go? Say a wall, such as the north wall, or a room.', []);
  }

  // "add a king-size bed (in the master bedroom)", "bedroom mein bed lagao", or just the piece.
  if (!first) return notUnderstood();
  if (!PLACE.test(t) && !KEEP_IN.test(t) && fms.length > 1) return notUnderstood();
  const item = genericFurniture(first.key)!;
  const before = t.slice(0, first.start);
  const cm = COUNT_BEFORE.exec(before);
  let count: { value: number; quote: string } | undefined;
  if (cm) {
    const w = cm[1]!;
    const value = /^\d+$/.test(w) ? Number(w) : (COUNT_WORDS[w] ?? 1);
    if (value > FURNITURE_COUNT_MAX)
      return say(`Tatva adds up to ${FURNITURE_COUNT_MAX} pieces at a time. Try a smaller number.`);
    if (value > 1) {
      const q = t.slice(before.length - cm[0].trimStart().length, first.end).trim();
      count = { value, quote: isQuoteOf(text, q) ? q.slice(0, 120) : wholeQuote(text) };
    }
  }
  const against = sideIn(tb);
  const args = (room: RoomRef) => ({
    item: first.key,
    room,
    ...(against ? { against } : {}),
    ...(count ? { count } : {}),
  });
  const placeholder = parse({ name: 'place_furniture', args: args({ selected: true }) });
  if (!placeholder) return null;
  let roomId: string | null = null;
  const m = roomMs[0] ?? itMs[0];
  if (m) {
    const got = parts.resolve(m, { call: placeholder, hole: 'room' });
    if (!got.ok) return got.reading;
    roomId = got.id;
  }
  // "put a side table next to the bed": the room of that piece.
  if (!roomId && second && NEXT_TO_BEFORE.test(t.slice(0, second.start))) {
    const near = onePiece(refFor(second), ctx, null, 'piece', text);
    if (!near.ok) return near.reading;
    roomId = pieceRoom(
      plan,
      plan.furniture.find((f) => f.id === near.id)!,
    );
  }
  roomId ??= selectedRoom();
  if (!roomId) {
    const fitting = plan.rooms.filter(
      (r) => item.room_types.includes(r.type) && (!ctx.level_id || r.level_id === ctx.level_id),
    );
    if (fitting.length === 1) roomId = fitting[0]!.id;
    else {
      const options = [
        ...fitting,
        ...plan.rooms.filter(
          (r) => !fitting.includes(r) && (!ctx.level_id || r.level_id === ctx.level_id),
        ),
      ]
        .slice(0, 6)
        .map((r) => ({ id: r.id, label: r.name }));
      return asked(`Which room should the ${item.label} go in?`, options, {
        ask: 'room',
        call: placeholder,
        hole: 'room',
        said: text,
      });
    }
  }
  const call = parse({ name: 'place_furniture', args: args({ id: roomId }) });
  return call ? commands(call, furnitureSummary(call, plan), [roomId]) : null;
}

/** A piece tool with its piece found (or the question to ask). */
function finishPiece(
  name: 'remove_furniture' | 'rotate_furniture' | 'move_furniture',
  ref: FurnitureRef,
  rest: Record<string, unknown>,
  ctx: FurnitureReadContext,
  text: string,
): FurnitureReading | null {
  const placeholder = parse({ name, args: { piece: { selected: true }, ...rest } });
  if (!placeholder) return null;
  const got = onePiece(ref, ctx, placeholder, 'piece', text);
  if (!got.ok) return got.reading;
  const call = parse({ name, args: { piece: { id: got.id }, ...rest } });
  return call ? commands(call, furnitureSummary(call, ctx.plan)) : null;
}
