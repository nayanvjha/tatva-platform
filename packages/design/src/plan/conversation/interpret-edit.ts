import {
  InterpretResult,
  type Lock,
  type PlanDirection,
  type PlanFinding,
  type PlanScene,
  type PlanSide,
  type PlanStatedLength,
  PlanToolCall,
  type PlanZone,
  type RoomRef,
  type RoomType,
} from '@tatva/contracts';
import { numbersIn } from '../brief-draft';
import { type SimpleUnits, simpleUnits } from '../display-units';
import { explainFinding, findingForWhyQuestion } from '../explain';
import { parsePlanEdit } from '../language';
import { removeLockQuestion, theRoom } from '../locks';
import { resolveRoomRef } from '../refs';
import { validatePlan } from '../validate';
// BF-194: Vastu edits by words (grouped in `vastu/read-vastu-edit.ts`).
import type { VastuRequirements } from '../vastu/evaluate';
import { expandVastuWords, readVastuCertainty, readVastuEdit } from '../vastu/read-vastu-edit';
import { type EditMemory, lastChangedRoom, type PendingEdit, pendingEdit } from './memory';
import { furnitureSummary, readFurniture } from './read-furniture';
import { isInjectionAttempt, refusalFor } from './refusals';
import { suggestEdits } from './suggest';

/**
 * BF-072 (D-BF-0720, D-BF-0721, REVIEW): the rule-based edit reader of the Simple workspace (spec
 * `07` sections 2, 4, 6 and 7; `08` section 4). One sentence in, exactly one `InterpretResult`
 * out, always `reader: 'rule'`: `commands` (BF-071 room tools, the BF-070 lock tools, and the
 * technical forms `parsePlanEdit` reads), `question` (a missing size, room or place: never a
 * guess), `answer` ("why" questions from the rule table), `refusal` (structural, approval,
 * guarantee, injection) or `not_understood` with two or three beginner chips. Plain regular
 * expressions; no model. Rooms are found through BF-070's `resolveRoomRef` only; "it" comes from
 * the conversation's memory. Every number in a tool call is quoted from the person's words.
 * Nothing here changes the plan: the screen builds the preview (`checkToolStep`) and applies it.
 */

export interface EditContext {
  plan: PlanScene;
  /** Selected element ids (one selected room is "this room"). */
  selection?: readonly string[];
  /** The active floor. */
  level_id?: string | null;
  /** What Tatva keeps now (BF-070). */
  locks?: readonly Lock[];
  /** The person's units for questions and chips (default: the plan's). */
  units?: SimpleUnits;
  /** The last six turns (BF-072 `memory.ts`). */
  memory?: EditMemory;
  /** The room changed most recently, when there is no memory (the evaluation set's field). */
  last_changed?: string | null;
  /** The plan's checks for "why" questions (default: `validatePlan`). */
  findings?: readonly PlanFinding[];
  /** BF-194: the Vastu settings, north and facing (for Vastu questions and checks); absent, the
   * engine asks when it searches. */
  vastu?: VastuRequirements | null;
  /** BF-091: `PLAN_STUDIO_FURNITURE` (default off: furniture sentences get the switch-off line). */
  furniture?: boolean;
  /** BF-091: the piece changed most recently ("turn it"). */
  last_piece?: string | null;
}

/** The words being read, kept beside the context so a question can remember them. */
type Ctx = EditContext & { said: string };

/** The result, the rooms it is about, and (for a question) what the next words may answer. */
export interface EditReading {
  result: InterpretResult;
  rooms: string[];
  pending?: PendingEdit;
}

/** The longest turn the reader reads (the `PlanAssistantTurnRequest` limit). */
export const EDIT_TEXT_MAX = 600;

export const EDIT_COPY = {
  which_room: 'Which room do you mean? Tap it on the plan or say its name.',
  size_question_imperial: 'By how much? 1 ft, 2 ft, or type a size.',
  size_question_metric: 'By how much? 300 mm, 600 mm, or type a size.',
  not_kept: 'Tatva is not keeping {thing} now.',
  no_check: 'There is no check on that room right now.',
} as const;

// ---------------------------------------------------------------------------------------------
// Words

const DEVANAGARI_DIGITS = '०१२३४५६७८९';

/** Hindi words the reader knows, read as the English or Hinglish words below (matching only;
 * quotes always come from the person's own words). */
const HINDI: readonly [RegExp, string][] = [
  [/पूजा\s*(?:घर|कक्ष|रूम)?/g, ' pooja room '],
  [/रसोई(?:घर)?|किचन/g, ' kitchen '],
  [/मास्टर\s*बेडरूम/g, ' master bedroom '],
  [/बेडरूम|शयनकक्ष/g, ' bedroom '],
  [/बाथरूम|शौचालय|टॉयलेट/g, ' bathroom '],
  [/लिविंग\s*रूम|हॉल|बैठक/g, ' hall '],
  [/स्टडी/g, ' study '],
  [/स्टोर(?:\s*रूम)?/g, ' store '],
  [/बालकनी/g, ' balcony '],
  [/डाइनिंग/g, ' dining '],
  [/बाहरी\s*दीवारें|बाहरी\s*दीवार/g, ' outer walls '],
  [/फ़ीट|फीट|फ़ुट|फुट/g, ' ft '],
  [/मीटर/g, ' m '],
  [/बड़ा|बड़ी|बड़े/g, ' bada '],
  [/छोटा|छोटी|छोटे/g, ' chhota '],
  [/खुला|खुली/g, ' open '],
  [/मत\s*बदलो|मत\s*बदलिए/g, ' mat badlo '],
  [/हटा\s*दो|हटाओ|हटा\s*दीजिए/g, ' hata do '],
  [/जोड़\s*दो|जोड़ो|बना\s*दो|बनाओ/g, ' add karo '],
  [/चाहिए/g, ' chahiye '],
  [/एक\s*और/g, ' ek aur '],
  [/कर\s*दो|करो|कीजिए/g, ' karo '],
  [/के\s*पास/g, ' ke paas '],
  [/उत्तर\s*पूर्व|ईशान/g, ' north east '],
  [/दक्षिण\s*पूर्व|आग्नेय/g, ' south east '],
  [/दक्षिण\s*पश्चिम|नैऋत्य/g, ' south west '],
  [/उत्तर\s*पश्चिम|वायव्य/g, ' north west '],
  [/(?<=\s|^)को(?=\s|$)/g, ' ko '],
  [/(?<=\s|^)में(?=\s|$)/g, ' mein '],
];

/** Lower case, Hindi words read as their Hinglish forms, digits as ASCII, spaces collapsed. */
export function editWords(text: string): string {
  // BF-194: the glossary's direction names and "NE" read as "north east" (before lower case).
  let t = expandVastuWords(text.normalize('NFC')).toLowerCase().replace(/[’‘]/g, "'");
  for (const [re, w] of HINDI) t = t.replace(re, w);
  t = t.replace(/[०-९]/g, (d) => String(DEVANAGARI_DIGITS.indexOf(d)));
  return t
    .replace(/[,;!?।]+/g, ' ')
    .replace(/\.(?!\d)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const NUM = String.raw`(\d+(?:\.\d+)?|[०-९]+(?:\.[०-९]+)?|one|two|three|four|five|six|ek|do|teen|एक|दो|तीन|चार)`;
const UNIT = String.raw`(millimet(?:re|er)s?|mm|centimet(?:re|er)s?|cm|metres?|meters?|m|feet|foot|fut|ft|'|inch(?:es)?|"|फ़ीट|फीट|फ़ुट|फुट|मीटर|इंच|मिमी|सेमी)`;
const INCH_AFTER = String.raw`(?:\s*(?:and\s*)?(\d+(?:\.\d+)?)\s*(?:in|inch(?:es)?|"|इंच))?`;
const LENGTH_RE = new RegExp(
  String.raw`(?<![\p{L}\p{N}])${NUM}\s*${UNIT}${INCH_AFTER}(?![\p{L}\p{N}])`,
  'iu',
);

function unitOf(w: string): PlanStatedLength['unit'] {
  const u = w.toLowerCase();
  if (/^(mm|millimet|मिमी)/.test(u)) return 'mm';
  if (/^(cm|centimet|सेमी)/.test(u)) return 'cm';
  if (/^(m|metre|meter|मीटर)/.test(u)) return 'm';
  if (/^(inch|"|इंच)/.test(u)) return 'in';
  return 'ft';
}

/** Room names in the person's words, blanked (same length) so "Bedroom 2" is not read as 2. */
function maskNames(text: string, plan: PlanScene): string {
  let out = text;
  const names = [...new Set(plan.rooms.map((r) => r.name.trim()).filter((n) => /\d/.test(n)))];
  for (const n of names) {
    const re = new RegExp(
      `(?<![\\p{L}\\p{N}])${escapeRe(n)}(?![\\p{L}\\p{N}])${NOT_A_UNIT}`,
      'giu',
    );
    out = out.replace(re, (m) => ' '.repeat(m.length));
  }
  return out;
}

/** A room name ending in a digit is not the name when a unit follows ("the bedroom 1 ft"). */
const NOT_A_UNIT = String.raw`(?!\s*(?:mm|cm|m|ft|feet|foot|fut|inch|inches|metres?|meters?|'|"|फ़ीट|फीट|फुट|मीटर)(?![\p{L}]))`;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');

/** The first length the person wrote, quoted from their own words; null when there is none. */
export function findStatedLength(text: string, plan: PlanScene): PlanStatedLength | null {
  const masked = maskNames(text, plan);
  const m = LENGTH_RE.exec(masked);
  if (!m) return null;
  const value = numbersIn(m[1]!)[0];
  if (value === undefined || !(value > 0)) return null;
  const quote = text.slice(m.index, m.index + m[0].length).trim();
  const inches = m[3] !== undefined ? Number(m[3]) : undefined;
  const l: PlanStatedLength = {
    value,
    unit: unitOf(m[2]!),
    ...(inches !== undefined && inches > 0 && inches <= 12 ? { inches } : {}),
    quote: quote.slice(0, 120),
  };
  return l;
}

/** The person's words as a quote (at most 120 characters, a part of what they wrote). */
const wholeQuote = (text: string) => text.trim().replace(/\s+/g, ' ').slice(0, 120).trim();

// ---------------------------------------------------------------------------------------------
// Room mentions

type Mention = {
  start: number;
  end: number;
  ref: RoomRef | 'it';
};

const TYPE_REFS: readonly [RegExp, RoomType][] = [
  [/\b(?:master|main) (?:bed ?room|room)\b/g, 'master_bedroom'],
  [/\b(?:kids?|children'?s?|bachchon ka) (?:bed ?)?room\b/g, 'kids_bedroom'],
  [/\bbed ?rooms?\b/g, 'bedroom'],
  [/\b(?:living|drawing)(?: room| area)?\b|\bhall\b|\blounge\b/g, 'living'],
  [/\bdining(?: room| area)?\b/g, 'dining'],
  [/\bkitchen\b|\brasoi\b/g, 'kitchen'],
  [/\b(?:bath ?rooms?|toilets?|washrooms?)\b/g, 'bathroom'],
  [/\b(?:pooja|puja|mandir|prayer)(?: room| ghar)?\b/g, 'pooja'],
  [/\b(?:study|office)(?: room)?\b/g, 'study'],
  [/\b(?:utility|wash area)(?: room| area)?\b/g, 'utility'],
  [/\bbalcon(?:y|ies)\b/g, 'balcony'],
  [/\bfoyer\b|\bentrance lobby\b/g, 'foyer'],
];
const STORE_RE = /\bstore ?rooms?\b|\bstorage room\b|\bstore\b/g;
const SELECTED_RE =
  /\b(?:this room|this one|is room|iss room|yeh room|ye room|selected room|this)\b/g;
const IT_RE = /\b(?:it|that room|that one|that|same room|ise|isko|usko|usse|iska|uska)\b/g;
const HINGLISH_VERB = /\b(?:karo|kar do|kijiye|bada|badi|chhota|chota|hata|badlo|rakho)\b/;
/** Phrases that hold "it" or "this" without meaning a room. */
const FILLER = /\b(?:as it is|where it is|the way it is|jaisa hai|as is)\b/g;

const blank = (s: string, re: RegExp) => s.replace(re, (m) => ' '.repeat(m.length));

/** The rooms a sentence names, in order: the longest words win; a name beats a type word. */
function mentions(t: string, plan: PlanScene): Mention[] {
  const found: (Mention & { rank: number })[] = [];
  const add = (re: RegExp, ref: RoomRef | 'it', rank: number, src = t) => {
    re.lastIndex = 0;
    for (const m of src.matchAll(re))
      found.push({ start: m.index, end: m.index + m[0].length, ref, rank });
  };
  const names = [...new Set(plan.rooms.map((r) => editWords(r.name)).filter(Boolean))];
  for (const n of names)
    add(
      new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(n)}(?![\\p{L}\\p{N}])${NOT_A_UNIT}`, 'gu'),
      { name: n },
      0,
    );
  add(STORE_RE, { name: 'store' }, 1);
  for (const [re, type] of TYPE_REFS) add(re, { type }, 1);
  const clean = blank(t, FILLER);
  add(SELECTED_RE, { selected: true }, 2, clean);
  add(IT_RE, 'it', 2, clean);
  // Hinglish "use" ("use bada karo") is "it" only beside a Hinglish verb.
  if (HINGLISH_VERB.test(t)) add(/\buse\b/g, 'it', 2, clean);
  found.sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start) || a.rank - b.rank);
  const out: Mention[] = [];
  for (const f of found) {
    if (out.some((o) => f.start < o.end && o.start < f.end)) continue;
    out.push({ start: f.start, end: f.end, ref: f.ref });
  }
  return out.sort((a, b) => a.start - b.start);
}

// ---------------------------------------------------------------------------------------------
// Places

const ZONES: readonly [RegExp, PlanZone][] = [
  [/\bnorth[- ]?east\b|\bishaa?n\b|\buttar[- ]?purv\b|\buttar[- ]?purab\b/, 'ne'],
  [/\bsouth[- ]?east\b|\bagneya\b|\bagni kon\b|\bdakshin[- ]?purab\b/, 'se'],
  [/\bsouth[- ]?west\b|\bnairutya\b|\bdakshin[- ]?pashchim\b/, 'sw'],
  [/\bnorth[- ]?west\b|\bvayavya\b|\buttar[- ]?pashchim\b/, 'nw'],
  [/\b(?:centre|center|middle|beech|beach)\b/, 'centre'],
];
const DIRECTIONS: readonly [RegExp, PlanDirection][] = [
  [/\bnorth\b|\buttar\b/, 'north'],
  [/\beast\b|\bpurab\b|\bpurv\b/, 'east'],
  [/\bsouth\b|\bdakshin\b/, 'south'],
  [/\bwest\b|\bpashchim\b/, 'west'],
  [/\bfront\b|\baage\b/, 'front'],
  [/\bback\b|\brear\b|\bpeeche\b/, 'back'],
  [/\bleft\b/, 'left'],
  [/\bright\b/, 'right'],
];
const zoneIn = (s: string): PlanZone | null => ZONES.find(([re]) => re.test(s))?.[1] ?? null;
const directionIn = (s: string): PlanDirection | null =>
  DIRECTIONS.find(([re]) => re.test(s))?.[1] ?? null;

const NEXT_TO_BEFORE =
  /\b(?:next to|beside|near|close to|adjacent to|by|alongside|near to)(?:\s+(?:the|my|our))?\s*$/;
const NEXT_TO_AFTER = /^\s*(?:ke paas|ke pass|ke bagal|ke saath|ke sath|ke bagal mein)\b/;

// ---------------------------------------------------------------------------------------------
// Results

const ok = (r: unknown): InterpretResult | null => {
  const p = InterpretResult.safeParse(r);
  return p.success ? p.data : null;
};

const notUnderstood = (text: string, units: SimpleUnits): EditReading => ({
  result: { kind: 'not_understood', reader: 'rule', suggestions: suggestEdits(text, units, 3) },
  rooms: [],
});

function commands(calls: PlanToolCall[], summary: string, rooms: string[]): EditReading | null {
  const result = ok({ kind: 'commands', reader: 'rule', commands: calls, summary });
  return result ? { result, rooms } : null;
}

function question(
  text: string,
  options: { id: string; label: string }[],
  pending: PendingEdit | undefined,
  rooms: string[] = [],
): EditReading {
  const result = ok({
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
  }) ?? { kind: 'question' as const, reader: 'rule' as const, question: EDIT_COPY.which_room };
  return { result, rooms, ...(pending ? { pending } : {}) };
}

const answer = (text: string, sources: string[], rooms: string[] = []): EditReading => ({
  result: { kind: 'answer', reader: 'rule', text: text.slice(0, 2_000), sources },
  rooms,
});

// ---------------------------------------------------------------------------------------------
// Resolving a mention to one room

type Resolved = { ok: true; id: string } | { ok: false; reading: EditReading };

/** "the kitchen", "the pooja room", "Bedroom 2": a room in a sentence. */
function roomName(plan: PlanScene, id: string): string {
  const r = plan.rooms.find((x) => x.id === id);
  if (!r) return 'that room';
  const noun = theRoom(r);
  return /\d$/.test(noun) ? noun : `the ${noun.slice(4).toLowerCase()}`;
}

/** "the Pooja room": a room in a lock sentence, as `locks.ts` names it. */
function lockRoomName(plan: PlanScene, id: string): string {
  const r = plan.rooms.find((x) => x.id === id);
  return r ? theRoom(r) : 'that room';
}

function roomOptions(ctx: EditContext, prefix = ''): { id: string; label: string }[] {
  const level = ctx.level_id ?? null;
  return ctx.plan.rooms
    .filter((r) => !level || r.level_id === level)
    .slice(0, 6)
    .map((r) => ({ id: r.id, label: `${prefix}${r.name}` }));
}

/**
 * One room for a mention, or the question to ask. `asking` is the call the answer will finish
 * (its `hole` takes the room).
 */
function resolveMention(
  m: Mention,
  ctx: EditContext,
  asking: { call: PlanToolCall; hole: 'room' | 'near' | 'what' | 'next_to' } | null,
): Resolved {
  const { plan } = ctx;
  const ask = (text: string, options: { id: string; label: string }[]): Resolved => ({
    ok: false,
    reading: question(
      text,
      options,
      asking ? { ask: 'room', ...asking, said: (ctx as Partial<Ctx>).said ?? '' } : undefined,
    ),
  });
  if (m.ref === 'it') {
    const last = ctx.memory
      ? lastChangedRoom(ctx.memory, plan)
      : { ok: false as const, reason: 'none' as const };
    if (last.ok) return { ok: true, id: last.room_id };
    const given = ctx.last_changed ?? null;
    if (last.reason === 'none' && given && plan.rooms.some((r) => r.id === given))
      return { ok: true, id: given };
    return ask(EDIT_COPY.which_room, roomOptions(ctx));
  }
  if ('selected' in m.ref) {
    const picked = plan.rooms.filter((r) => (ctx.selection ?? []).includes(r.id));
    if (picked.length === 1) return { ok: true, id: picked[0]!.id };
    return ask(EDIT_COPY.which_room, roomOptions(ctx));
  }
  const r = resolveRoomRef(plan, m.ref, ctx.selection ?? [], { level_id: ctx.level_id ?? null });
  if (r.ok) return { ok: true, id: r.room_id };
  if (r.kind === 'question') return ask(r.question, r.options);
  return ask(`${r.message} ${EDIT_COPY.which_room}`, roomOptions(ctx));
}

/** A call with its hole filled by a room id (or, for a place, a zone). */
function fill(
  call: PlanToolCall,
  hole: 'room' | 'near' | 'what' | 'next_to',
  value: RoomRef | PlanZone,
): PlanToolCall | null {
  const args = { ...(call.args as Record<string, unknown>) };
  if (hole === 'next_to') args.to = { next_to: value };
  else args[hole] = value;
  const p = PlanToolCall.safeParse({ name: call.name, args });
  return p.success ? p.data : null;
}

/** The rooms a call names (ids), for memory. */
function callRooms(call: PlanToolCall): string[] {
  const a = call.args as Record<string, unknown>;
  const out: string[] = [];
  const take = (v: unknown) => {
    if (v && typeof v === 'object' && 'id' in v && typeof v.id === 'string')
      out.push((v as { id: string }).id);
  };
  take(a.room);
  take(a.what);
  take(a.near);
  if (a.to && typeof a.to === 'object') take((a.to as { next_to?: unknown }).next_to);
  if (typeof a.room_id === 'string') out.push(a.room_id);
  return out;
}

// ---------------------------------------------------------------------------------------------
// Summaries

const ZONE_WORDS: Record<PlanZone, string> = {
  ne: 'the north-east',
  se: 'the south-east',
  sw: 'the south-west',
  nw: 'the north-west',
  centre: 'the middle of the home',
};

const NEW_WORDS: Record<RoomType, string> = {
  living: 'a living room',
  bedroom: 'a bedroom',
  master_bedroom: 'a master bedroom',
  kids_bedroom: "a children's bedroom",
  kitchen: 'a kitchen',
  dining: 'a dining room',
  bathroom: 'a bathroom',
  balcony: 'a balcony',
  study: 'a study',
  pooja: 'a pooja room',
  foyer: 'a foyer',
  utility: 'a utility room',
  other: 'a store',
};

const lengthWords = (l: PlanStatedLength) => l.quote;

function summaryOf(call: PlanToolCall, plan: PlanScene): string {
  const name = (ref: unknown) =>
    ref && typeof ref === 'object' && 'id' in ref
      ? roomName(plan, (ref as { id: string }).id)
      : 'the room';
  const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);
  switch (call.name) {
    case 'resize_room_by': {
      const { room, side, change, by } = call.args;
      const word =
        side === 'south' || side === 'north'
          ? change === 'grow'
            ? 'deeper'
            : 'shallower'
          : change === 'grow'
            ? 'bigger'
            : 'smaller';
      const where = side === 'both' ? '' : ` on the ${side} side`;
      return `Make ${name(room)} ${lengthWords(by)} ${word}${where}.`;
    }
    case 'add_room': {
      const near =
        typeof call.args.near === 'string'
          ? `in ${ZONE_WORDS[call.args.near]}`
          : `next to ${name(call.args.near)}`;
      return `Add ${NEW_WORDS[call.args.type]} ${near}.`;
    }
    case 'remove_room':
      return `Remove ${name(call.args.room)}.`;
    case 'move_room': {
      const to = call.args.to;
      const where =
        typeof to === 'string'
          ? `to ${ZONE_WORDS[to]}`
          : 'next_to' in to
            ? `next to ${name(to.next_to)}`
            : `towards the ${to.towards}`;
      return `Move ${name(call.args.room)} ${where}.`;
    }
    case 'add_bathroom_to':
      return `Add an attached bathroom to ${name(call.args.room)}.`;
    case 'set_kitchen_open':
      return call.args.open ? 'Open the kitchen to the dining.' : 'Close the kitchen.';
    case 'add_lock': {
      const what = call.args.what;
      if (what === 'outer_walls') return 'Keep the outside walls from now on?';
      if (what === 'plot') return 'Keep the plot as it is from now on?';
      const kept =
        what && typeof what === 'object' && 'id' in what ? lockRoomName(plan, what.id) : 'the room';
      return call.args.size_only
        ? `Keep the size of ${kept} from now on?`
        : `Keep ${kept} from now on?`;
    }
    case 'place_furniture':
    case 'move_furniture':
    case 'rotate_furniture':
    case 'remove_furniture':
    case 'replace_furniture':
    case 'furnish_room':
      // BF-091: a furniture call finished by a tapped room chip.
      return furnitureSummary(call, plan);
    default:
      return cap(`${call.name.replace(/_/g, ' ')}.`);
  }
}

function done(call: PlanToolCall, ctx: EditContext, summary?: string): EditReading | null {
  return commands([call], summary ?? summaryOf(call, ctx.plan), callRooms(call));
}

// ---------------------------------------------------------------------------------------------
// The tool patterns

const GROW =
  /\b(?:bigger|larger|wider|deeper|longer|more spacious|bada|badi|bade|chauda|chaudi|lamba|lambi|increase|enlarge|extend|expand|widen|grow)\b/;
const SHRINK =
  /\b(?:smaller|narrower|shallower|shorter|chhota|chota|chhoti|choti|reduce|shrink|decrease)\b/;
const PERCENT = /\d\s*(?:%|percent|per cent)/;
const OPENING_WORDS = /\b(?:windows?|doors?|openings?|arch(?:es)?|walls?)\b/;

function readResize(
  text: string,
  t: string,
  ms: Mention[],
  ctx: EditContext,
  units: SimpleUnits,
): EditReading | null {
  const grow = GROW.test(t);
  const shrink = SHRINK.test(t);
  if ((!grow && !shrink) || PERCENT.test(t) || OPENING_WORDS.test(t)) return null;
  const first = ms[0];
  if (!first) return null;
  const change = shrink && !grow ? 'shrink' : 'grow';
  const sideM =
    /\b(?:on|towards|to) the (north|east|south|west)(?: side)?\b|\b(north|east|south|west) side\b|\b(north|east|south|west) ki (?:taraf|or)\b/.exec(
      t,
    );
  const side: PlanSide | 'both' = sideM
    ? ((sideM[1] ?? sideM[2] ?? sideM[3]) as PlanSide)
    : /\b(?:deeper|shallower)\b/.test(t)
      ? 'south'
      : 'both';
  const by = findStatedLength(text, ctx.plan);
  const template = (room: RoomRef): PlanToolCall | null => {
    const p = PlanToolCall.safeParse({
      name: 'resize_room_by',
      args: {
        room,
        side,
        change,
        by: by ?? { value: 1, unit: 'ft', quote: 'size' },
      },
    });
    return p.success ? p.data : null;
  };
  const placeholder = template({ selected: true });
  const got = resolveMention(first, ctx, placeholder ? { call: placeholder, hole: 'room' } : null);
  if (!got.ok) {
    // "Which room?" for a change with no number yet asks the room first; the size comes next.
    return got.reading;
  }
  if (!by) {
    const q =
      units === 'metric' ? EDIT_COPY.size_question_metric : EDIT_COPY.size_question_imperial;
    const chips = units === 'metric' ? ['300 mm', '600 mm'] : ['1 ft', '2 ft'];
    return question(
      q,
      chips.map((c, i) => ({ id: `size-${i + 1}`, label: c })),
      { ask: 'size', room_id: got.id, side, change, said: text },
      [got.id],
    );
  }
  const call = template({ id: got.id });
  if (!call) return null;
  // The person's own word: "wider" stays "wider", "bada" reads "bigger".
  const word =
    side === 'north' || side === 'south'
      ? change === 'grow'
        ? 'deeper'
        : 'shallower'
      : /\b(?:wider|narrower|chauda|chaudi)\b/.test(t)
        ? change === 'grow'
          ? 'wider'
          : 'narrower'
        : change === 'grow'
          ? 'bigger'
          : 'smaller';
  const where = side === 'both' ? '' : ` on the ${side} side`;
  return done(call, ctx, `Make ${roomName(ctx.plan, got.id)} ${by.quote} ${word}${where}.`);
}

const ADD_VERB =
  /^(?:please\s+)?(?:can you\s+|could you\s+)?(?:add|include|build|create|put in|give me|i (?:want|need|would like)|we (?:want|need|would like))\b/;
const ADD_HINGLISH =
  /\b(?:chahiye|chaahiye|add karo|add kar do|add kijiye|bana do|banao|jodo|jod do)\b/;
const ADD_TYPES: readonly [RegExp, RoomType][] = [
  [/\b(?:master|main) bed ?room\b/, 'master_bedroom'],
  [/\b(?:kids?|children'?s?) (?:bed ?)?room\b/, 'kids_bedroom'],
  [/\b(?:guest )?bed ?room\b|\bguest room\b/, 'bedroom'],
  [/\b(?:bath ?room|toilet|washroom|bath)\b/, 'bathroom'],
  [/\b(?:study|office)(?: room)?\b/, 'study'],
  [/\b(?:pooja|puja|mandir|prayer)(?: room| ghar)?\b/, 'pooja'],
  [/\bstore ?room\b|\bstorage room\b|\bstore\b/, 'other'],
  [/\b(?:utility|wash area)(?: room| area)?\b/, 'utility'],
  [/\bbalcony\b/, 'balcony'],
  [/\bdining(?: room| area)?\b/, 'dining'],
  [/\bfoyer\b/, 'foyer'],
  [/\bkitchen\b/, 'kitchen'],
  [/\b(?:living room|hall)\b/, 'living'],
];
const ADD_COUNT = /\b(?:a|an|one|one more|another|1|ek|ek aur|aur ek|extra|new|naya|nayi)\b/;

function readAddRoom(t: string, ms: Mention[], ctx: EditContext): EditReading | null {
  const hinglish = ADD_HINGLISH.test(t);
  if (!ADD_VERB.test(t) && !hinglish) return null;
  if (OPENING_WORDS.test(t) || /\battached\b/.test(t)) return null;
  // "I want a bigger kitchen" is a size change; "study nahi chahiye" removes one.
  if (GROW.test(t) || SHRINK.test(t) || REMOVE.test(t)) return null;
  // The place: "next to X", "X ke paas", or a zone; what is left names the new room.
  let rest = t;
  let near: RoomRef | PlanZone | null = null;
  let nearMention: Mention | null = null;
  for (const m of ms) {
    if (NEXT_TO_BEFORE.test(t.slice(0, m.start)) || NEXT_TO_AFTER.test(t.slice(m.end))) {
      nearMention = m;
      rest = `${t.slice(0, m.start)} ${' '.repeat(m.end - m.start)} ${t.slice(m.end)}`;
      break;
    }
  }
  const zone = nearMention ? null : zoneIn(t);
  if (zone) near = zone;
  const typeHit = ADD_TYPES.map(([re, type]) => ({ m: re.exec(rest), type })).filter((x) => x.m);
  typeHit.sort((a, b) => a.m!.index - b.m!.index);
  const type = typeHit[0]?.type;
  if (!type) return null;
  if (!hinglish && !ADD_COUNT.test(t) && !/^(?:add|include|build|create)\b/.test(t)) return null;
  const base = PlanToolCall.safeParse({
    name: 'add_room',
    args: { type, near: { selected: true } },
  });
  if (!base.success) return null;
  if (nearMention) {
    const got = resolveMention(nearMention, ctx, { call: base.data, hole: 'near' });
    if (!got.ok) return got.reading;
    near = { id: got.id };
  }
  if (!near) {
    return question(
      `Where should the new ${NEW_WORDS[type].replace(/^an? /, '')} go? Say the room it should be next to, or a part of the home such as north east.`,
      roomOptions(ctx, 'Next to ').slice(0, 4),
      { ask: 'place', call: base.data, hole: 'near', said: (ctx as Partial<Ctx>).said ?? '' },
    );
  }
  const call = fill(base.data, 'near', near);
  return call ? done(call, ctx) : null;
}

const REMOVE =
  /\b(?:remove|delete|take out|get rid of|demolish)\b|\bi (?:don'?t|do not) (?:need|want)\b|\bno need (?:of|for)\b|\b(?:hata do|hatao|hata dijiye|nikal do|nikalo|nahi chahiye)\b/;

function readRemoveRoom(t: string, ms: Mention[], ctx: EditContext): EditReading | null {
  if (!REMOVE.test(t) || OPENING_WORDS.test(t)) return null;
  const first = ms[0];
  if (!first) return null;
  const base = PlanToolCall.safeParse({ name: 'remove_room', args: { room: { selected: true } } });
  if (!base.success) return null;
  const got = resolveMention(first, ctx, { call: base.data, hole: 'room' });
  if (!got.ok) return got.reading;
  const call = fill(base.data, 'room', { id: got.id });
  return call ? done(call, ctx) : null;
}

const MOVE =
  /\b(?:move|shift|relocate|put|place|take)\b|\b(?:le jao|le jaao|shift karo|shift kar do|khisko|khiskao)\b/;

function readMoveRoom(t: string, ms: Mention[], ctx: EditContext): EditReading | null {
  if (!MOVE.test(t) || OPENING_WORDS.test(t)) return null;
  const subject = ms[0];
  if (!subject) return null;
  const after = t.slice(subject.end);
  const nextTo = ms
    .slice(1)
    .find(
      (m) =>
        NEXT_TO_BEFORE.test(t.slice(subject.end, m.start)) || NEXT_TO_AFTER.test(t.slice(m.end)),
    );
  let to: unknown = null;
  if (!nextTo) {
    const zone = zoneIn(after);
    if (zone) to = zone;
    else {
      const dir = directionIn(after);
      if (dir) to = { towards: dir };
    }
    if (!to) return null;
  }
  const base = PlanToolCall.safeParse({
    name: 'move_room',
    args: { room: { selected: true }, to: to ?? { next_to: { selected: true } } },
  });
  if (!base.success) return null;
  const got = resolveMention(subject, ctx, { call: base.data, hole: 'room' });
  if (!got.ok) return got.reading;
  let call = fill(base.data, 'room', { id: got.id });
  if (call && nextTo) {
    const other = resolveMention(nextTo, ctx, { call, hole: 'next_to' });
    if (!other.ok) return other.reading;
    call = fill(call, 'next_to', { id: other.id });
  }
  return call ? done(call, ctx) : null;
}

const ATTACHED = /\battached (?:bath ?rooms?|baths?|toilets?|washrooms?)\b/;

function readAddBathroom(t: string, plan: PlanScene, ctx: EditContext): EditReading | null {
  const m = ATTACHED.exec(t) ?? /\b(?:bath ?room|toilet) (?:inside|within) (?:the )?/.exec(t);
  if (!m) return null;
  const masked = `${t.slice(0, m.index)}${' '.repeat(m[0].length)}${t.slice(m.index + m[0].length)}`;
  const ms = mentions(masked, plan);
  const first = ms[0];
  if (!first) return null;
  const base = PlanToolCall.safeParse({
    name: 'add_bathroom_to',
    args: { room: { selected: true } },
  });
  if (!base.success) return null;
  const got = resolveMention(first, ctx, { call: base.data, hole: 'room' });
  if (!got.ok) return got.reading;
  const call = fill(base.data, 'room', { id: got.id });
  return call ? done(call, ctx) : null;
}

function readKitchenOpen(text: string, t: string): PlanToolCall | null {
  if (!/\bkitchen\b|\brasoi\b/.test(t) || /\b(?:windows?|doors?|cabinets?|shelf|shelves)\b/.test(t))
    return null;
  const open = /\bopen\b|\bkhuli\b|\bkhula\b|\bkhol\b/.test(t);
  const closed = /\bclosed?\b|\bband\b|\bseparate\b|\benclosed\b/.test(t);
  if (open === closed) return null;
  const p = PlanToolCall.safeParse({
    name: 'set_kitchen_open',
    args: { open, quote: wholeQuote(text) },
  });
  return p.success ? p.data : null;
}

const KEEP_EN =
  /^(?:please\s+)?(?:keep|retain|preserve|leave|lock|fix)\b|\b(?:don'?t|do not|never)\s+(?:change|move|touch|alter|resize|shift)\b/;
const KEEP_HI =
  /\b(?:mat badlo|mat badliye|mat hilao|mat chhedo|waisa hi rakho|wahi rakho|same rakho|jaisa hai waisa (?:hi )?rakho)\b/;
const WALLS =
  /\b(?:outside|outer|external|boundary) walls?\b|\bbahari deewar\b|\bbaahar ki deewar\b/;
const SIZE_ONLY = /\bsame size\b|\b(?:its|the) size\b|\bsize same\b|\bresize\b/;

function readAddLock(text: string, t: string, ms: Mention[], ctx: EditContext): EditReading | null {
  if (!KEEP_EN.test(t) && !KEEP_HI.test(t)) return null;
  const quote = wholeQuote(text);
  if (WALLS.test(t)) {
    const p = PlanToolCall.safeParse({ name: 'add_lock', args: { what: 'outer_walls', quote } });
    return p.success ? done(p.data, ctx) : null;
  }
  if (/\bplot\b/.test(t) && !ms.length) {
    const p = PlanToolCall.safeParse({ name: 'add_lock', args: { what: 'plot', quote } });
    return p.success ? done(p.data, ctx) : null;
  }
  const first = ms[0];
  if (!first) return null;
  const sizeOnly = SIZE_ONLY.test(t);
  const base = PlanToolCall.safeParse({
    name: 'add_lock',
    args: { what: { selected: true }, quote, ...(sizeOnly ? { size_only: true } : {}) },
  });
  if (!base.success) return null;
  const got = resolveMention(first, ctx, { call: base.data, hole: 'what' });
  if (!got.ok) return got.reading;
  const call = fill(base.data, 'what', { id: got.id });
  return call ? done(call, ctx) : null;
}

const UNKEEP =
  /\b(?:you can|you may|feel free to|ok to|okay to|free to)\s+(?:now\s+)?(?:move|change|shift|resize|touch)\b|\bstop keeping\b|\b(?:no need to|don'?t need to|do not need to)\s+keep\b|\bunlock\b|\b(?:badal sakte ho|badal sakte hain|hila sakte ho)\b/;

function readRemoveLock(t: string, ms: Mention[], ctx: EditContext): EditReading | null {
  if (!UNKEEP.test(t)) return null;
  const locks = ctx.locks ?? [];
  let lock: Lock | undefined;
  let thing: string;
  let rooms: string[] = [];
  if (WALLS.test(t)) {
    lock = locks.find((l) => l.kind === 'outer_walls');
    thing = 'the outside walls';
  } else if (/\bplot\b/.test(t) && !ms.length) {
    lock = locks.find((l) => l.kind === 'plot');
    thing = 'the plot';
  } else {
    const first = ms[0];
    if (!first) return null;
    const got = resolveMention(first, ctx, null);
    if (!got.ok) return got.reading;
    lock = locks.find((l) => l.room_id === got.id);
    thing = lockRoomName(ctx.plan, got.id);
    rooms = [got.id];
  }
  if (!lock) return answer(EDIT_COPY.not_kept.replace('{thing}', thing), [], rooms);
  const call = PlanToolCall.safeParse({ name: 'remove_lock', args: { lock_id: lock.id } });
  if (!call.success) return null;
  return commands([call.data], removeLockQuestion(lock, ctx.plan), rooms);
}

// ---------------------------------------------------------------------------------------------
// The technical forms (PS-1's grammar), as tool calls

function readTechnical(
  text: string,
  t: string,
  ctx: EditContext,
  ms: Mention[],
): EditReading | null {
  const { plan } = ctx;
  const selected = (() => {
    const rooms = (ctx.selection ?? []).filter((id) => plan.rooms.some((r) => r.id === id));
    return rooms.length === 1 ? rooms[0]! : null;
  })();
  const parsed = parsePlanEdit(text, plan, selected);
  if (!parsed.ok) return null;
  const cmd = parsed.commands[0];
  if (!cmd) return null;
  const id = (m: Mention | undefined): string | null => {
    if (!m) return null;
    const got = resolveMention(m, ctx, null);
    return got.ok ? got.id : null;
  };
  let call: unknown = null;
  switch (cmd.type) {
    case 'swap_rooms':
      call = { name: 'swap_rooms', args: { a: cmd.a, b: cmd.b } };
      break;
    case 'update_room':
      if (cmd.room_type)
        call = {
          name: 'set_room_type',
          args: {
            room_id: cmd.id,
            room_type: cmd.room_type,
            ...(cmd.name ? { name: cmd.name } : {}),
          },
        };
      else if (cmd.name) call = { name: 'rename_room', args: { room_id: cmd.id, name: cmd.name } };
      break;
    case 'add_opening': {
      if (cmd.opening.kind === 'window') {
        const room = id(ms[0]);
        if (room) call = { name: 'add_window', args: { room_id: room, wall_hint: 'outer' } };
      } else {
        const a = id(ms[0]);
        const b = id(ms[1]);
        if (a && b)
          call = {
            name: 'add_door_between',
            args: { a, b, kind: cmd.opening.kind === 'door' ? 'door' : 'opening' },
          };
      }
      break;
    }
    case 'remove_opening': {
      const kind = /\bdoors?\b/.test(t) ? 'door' : /\bwindows?\b/.test(t) ? 'window' : 'opening';
      const a = id(ms[0]);
      const b = id(ms[1]);
      if (a)
        call = {
          name: 'remove_openings',
          args: { room_id: a, kind, ...(b ? { other_room_id: b } : {}) },
        };
      break;
    }
    case 'set_wall_height': {
      const height = findStatedLength(text, plan);
      if (height) call = { name: 'set_wall_height', args: { height } };
      break;
    }
    case 'set_style': {
      const surface = cmd.floor ? 'floor' : 'wall';
      const material_id = cmd.floor ?? cmd.wall;
      if (material_id) call = { name: 'set_finish', args: { surface, material_id } };
      break;
    }
    case 'set_facing':
      if (cmd.facing)
        call = { name: 'set_facing', args: { facing: cmd.facing, quote: wholeQuote(text) } };
      break;
    case 'move_room_side': {
      // "make the kitchen 10 percent bigger": the percent form keeps its own tool.
      const pct = /(\d{1,2}) ?(?:%|percent|per cent)/.exec(t);
      if (pct)
        call = {
          name: 'resize_room_by_percent',
          args: {
            room_id: cmd.id,
            percent: Number(pct[1]),
            change: cmd.delta_mm < 0 ? 'shrink' : 'grow',
            quote: wholeQuote(text),
          },
        };
      break;
    }
    default:
      break;
  }
  const p = PlanToolCall.safeParse(call);
  if (!p.success) return null;
  return commands(
    [p.data],
    parsed.summary.slice(0, 300) || summaryOf(p.data, plan),
    callRooms(p.data),
  );
}

// ---------------------------------------------------------------------------------------------
// An answer to the open question

function readPending(text: string, t: string, ms: Mention[], ctx: EditContext): EditReading | null {
  const pending = ctx.memory ? pendingEdit(ctx.memory) : null;
  if (!pending || pending.ask === 'piece') return null;
  const { plan } = ctx;
  if (pending.ask === 'size') {
    if (!plan.rooms.some((r) => r.id === pending.room_id)) return null;
    if (ms.some((m) => m.ref !== 'it')) return null;
    if (/\b(?:add|remove|move|keep|delete|swap|rename)\b/.test(t)) return null;
    const by = findStatedLength(text, plan);
    if (!by) return null;
    const call = PlanToolCall.safeParse({
      name: 'resize_room_by',
      args: { room: { id: pending.room_id }, side: pending.side, change: pending.change, by },
    });
    return call.success ? done(call.data, ctx) : null;
  }
  // A room (or, for a place, a zone): a tapped chip or the room's name.
  if (/\b(?:add|remove|delete|keep|swap|rename)\b/.test(t)) return null;
  const zone = pending.ask === 'place' ? zoneIn(t) : null;
  if (zone && !ms.length) {
    const call = fill(pending.call, pending.hole, zone);
    return call ? done(call, ctx) : null;
  }
  const first = ms[0];
  if (!first) return null;
  const got = resolveMention(first, ctx, { call: pending.call, hole: pending.hole });
  if (!got.ok) return got.reading;
  const call = fill(pending.call, pending.hole, { id: got.id });
  if (!call) return null;
  // A size change that was waiting for its room now asks for the size if it had none.
  if (
    call.name === 'resize_room_by' &&
    call.args.by.quote === 'size' &&
    !findStatedLength(text, plan)
  ) {
    const units = ctx.units ?? simpleUnits(plan.display_units);
    const q =
      units === 'metric' ? EDIT_COPY.size_question_metric : EDIT_COPY.size_question_imperial;
    const chips = units === 'metric' ? ['300 mm', '600 mm'] : ['1 ft', '2 ft'];
    return question(
      q,
      chips.map((c, i) => ({ id: `size-${i + 1}`, label: c })),
      {
        ask: 'size',
        room_id: got.id,
        side: call.args.side,
        change: call.args.change,
        said: `${pending.said} ${text}`.trim(),
      },
      [got.id],
    );
  }
  return done(call, ctx);
}

// ---------------------------------------------------------------------------------------------

/** The reading of one sentence, with the rooms it is about and what an answer may finish. */
export function readEdit(input: string, ctx: EditContext): EditReading {
  const text = input.slice(0, EDIT_TEXT_MAX).trim();
  const units = ctx.units ?? simpleUnits(ctx.plan.display_units);
  if (!text) return notUnderstood('', units);

  // BF-194: "is my home 100% Vastu?" gets the honest answer, not the guarantee refusal (a
  // request for a promise or an outcome is still refused; injection is refused first).
  if (!isInjectionAttempt(text)) {
    const sure = readVastuCertainty(text, editWords(text), ctx, { answer });
    if (sure) return sure;
  }
  const refused = refusalFor(text);
  if (refused) return { result: { kind: 'refusal', reader: 'rule', ...refused }, rooms: [] };

  const findings = ctx.findings ?? safeFindings(ctx.plan);
  const why = findingForWhyQuestion(text, ctx.plan, findings);
  if (why) {
    if (!why.finding) return answer(EDIT_COPY.no_check, []);
    const ex = explainFinding(why.finding, ctx.plan);
    return answer(ex.text, [why.finding.rule_id], why.finding.element_ids.slice(0, 20));
  }

  const t = editWords(text);
  ctx = { ...ctx, said: text } as Ctx;
  const ms = mentions(t, ctx.plan);
  const kitchen = () => {
    const call = readKitchenOpen(text, t);
    return call ? done(call, ctx) : null;
  };
  const steps: (() => EditReading | null)[] = [
    () => readPending(text, t, ms, ctx),
    // BF-194: Vastu improve and check sentences ("move ... to the north-east" stays move_room).
    // Int-11: before furniture, as it only reads sentences that say Vastu or placement, which no
    // furniture word does; a furniture word in a Vastu sentence is not a furniture edit.
    () => readVastuEdit(text, t, ctx, vastuHelpers(ms, ctx)),
    // BF-091: furniture sentences, before the room patterns ("remove the study table").
    () => furnitureStep(text, t, ctx),
    () => readRemoveLock(t, ms, ctx),
    kitchen,
    () => readAddLock(text, t, ms, ctx),
    () => readAddBathroom(t, ctx.plan, ctx),
    () => readAddRoom(t, ms, ctx),
    () => readRemoveRoom(t, ms, ctx),
    () => readMoveRoom(t, ms, ctx),
    () => readResize(text, t, ms, ctx, units),
    () => readTechnical(text, t, ctx, ms),
  ];
  for (const step of steps) {
    let r: EditReading | null = null;
    try {
      r = step();
    } catch {
      r = null; // A pattern that cannot read this plan does not stop the others.
    }
    if (r) return r;
  }
  return notUnderstood(text, units);
}

/** BF-194: what the Vastu reader may use: the first named room (not "it" or "this"), resolved
 * through BF-070's resolver, and the answer and question builders. */
function vastuHelpers(ms: Mention[], ctx: EditContext) {
  return {
    namedRoom: (allowSelected = false) => {
      const m =
        ms.find((x) => x.ref !== 'it' && !('selected' in x.ref)) ??
        (allowSelected ? ms.find((x) => x.ref !== 'it') : undefined);
      if (!m) return null;
      return resolveMention(m, ctx, null);
    },
    answer,
    question: (text: string, options: { id: string; label: string }[]) =>
      question(text, options, undefined),
  };
}

/** BF-091: the furniture reader with this reader's room mentions and questions. */
function furnitureStep(text: string, t: string, ctx: EditContext): EditReading | null {
  return readFurniture(text, t, ctx, {
    mentions,
    resolve: (m: Mention, asking) => resolveMention(m, ctx, asking),
    roomOptions: () => roomOptions(ctx),
  });
}

function safeFindings(plan: PlanScene): PlanFinding[] {
  try {
    return validatePlan(plan);
  } catch {
    return [];
  }
}

/** BF-072: the workspace's rule-based edit reader (spec `07` section 7 item 1). */
export function interpretEdit(text: string, ctx: EditContext): InterpretResult {
  return readEdit(text, ctx).result;
}
