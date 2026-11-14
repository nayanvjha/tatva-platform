import type { BudgetBand, PlanBrief, PlanScene, RoomType } from '@tatva/contracts';
import { parseLength } from '../units';
import { analysePlan, type PlanAnalysis, projectOnWall } from './analyse';
import type { PlanCommand } from './commands';
import { applyPlanCommands, PlanCommandError } from './commands';
import { DOOR_HEIGHT, DOOR_WIDTH, isHabitable, PLAN_MATERIALS, WINDOW_DEFAULT } from './india';

/**
 * Words in, structure out (spec §8.1, §8.3), by fixed patterns, not a language model. The brief
 * parser fills a structured brief the person then reviews; the edit grammar turns a sentence into
 * typed plan commands that are previewed before they are applied. Both say plainly what they did
 * not understand. A hosted model, when approved (OD-02), would produce the same outputs and pass
 * the same checks.
 */

export const DEFAULT_BRIEF: PlanBrief = {
  home: 'apartment',
  plot_width_mm: 9_000,
  plot_depth_mm: 12_000,
  facing: null,
  bedrooms: 2,
  bathrooms: 2,
  kitchen: 'closed',
  extras: [],
  priorities: [],
  vastu: false,
  budget: 'unknown',
};

/**
 * DS-044 (D-DS-231): the words each read came from, as matched in the normalised text (lower case,
 * commas and semicolons as spaces, single spaces). `mergeBriefDraft` checks them like a model's
 * quotes, so the fixed reader and a model pass the same gates.
 */
export interface BriefQuotes {
  home?: string;
  plot?: string;
  facing?: string;
  bedrooms?: string;
  bathrooms?: string;
  kitchen?: string;
  vastu?: string;
  budget?: string;
  /**
   * BF-031: a bedroom count above the brief's range of 1 to 4 ("5BHK", "six bedrooms"). The brief
   * keeps its bedrooms; the merge drops this value as out of range, so the person is asked.
   */
  bedroomsOutOfRange?: { value: number; quote: string };
  extras: Partial<Record<PlanBrief['extras'][number], string>>;
  priorities: Partial<Record<PlanBrief['priorities'][number], string>>;
  /** BF-044: parking asked for. `cars` only when the person said the number ("2 car parking");
   * a bare "parking", "car porch" or "gaadi ke liye jagah" keeps it unknown (never assumed). */
  parking?: { quote: string; cars: 1 | 2 | null };
  /** BF-044: attached bathrooms said ("attached bathroom in every bedroom", "2 attached
   * bathrooms"); `every` when said for every bedroom. */
  attached?: { quote: string; count: number | null; every: boolean };
  /** BF-044: the elders' (parents') bedroom said to be downstairs or on the ground floor. */
  eldersGround?: string;
}

export interface BriefParse {
  brief: PlanBrief;
  understood: string[];
  /** Words that looked like requirements but were not read. */
  ignored: string[];
  /** DS-044: the matched words behind each read field. */
  quotes: BriefQuotes;
}

const NUM: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  single: 1,
  double: 2,
  // BF-031: Hinglish counts, read only directly before a bedroom word.
  ek: 1,
  do: 2,
  teen: 3,
  char: 4,
  chaar: 4,
  paanch: 5,
  panch: 5,
  chhe: 6,
};
const n = (s: string) => NUM[s] ?? Number(s);

const BED_COUNT = String.raw`(\d{1,2}|one|two|three|four|five|six|seven|eight|ek|do|teen|char|chaar|paanch|panch|chhe)`;
const BHK_RE = new RegExp(String.raw`\b${BED_COUNT}\s*-?\s*bhk\b`);
const BEDROOM_RE = new RegExp(String.raw`\b${BED_COUNT}\s*(?:bed ?rooms?|beds|br|kamra|kamre)\b`);
const BHK_ALL = new RegExp(BHK_RE.source, 'g');
const BEDROOM_ALL = new RegExp(BEDROOM_RE.source, 'g');

/**
 * BF-031: compass words per side in Latin script (English and Hinglish). Devanagari forms ("पूर्व
 * मुखी") are read by the beginner reader (`readRequirementsByGrammar`) only, so this brief reader's
 * DS-044 behaviour on Hindi text stays as it was.
 */
const SIDE_WORDS: Record<NonNullable<PlanBrief['facing']>, string> = {
  north: 'north|uttar',
  east: 'east|purab|poorab|purv|purva',
  south: 'south|dakshin',
  west: 'west|paschim|pashchim',
};
const SIDE = Object.values(SIDE_WORDS).join('|');
/** "east facing", "east-facing", "east face", "east side facing", "purab mukhi", "facing east",
 * "face east". Linear: no nested quantifiers. */
const FACING_RE = new RegExp(
  String.raw`\b(${SIDE})(?:[- ]side)?[- ]?(?:facing|face|mukhi)\b|\b(?:facing|face) (${SIDE})\b`,
);
const sideOf = (w: string) =>
  (Object.keys(SIDE_WORDS) as NonNullable<PlanBrief['facing']>[]).find((k) =>
    new RegExp(String.raw`^(?:${SIDE_WORDS[k]})$`).test(w),
  )!;

/** BF-031: Vastu said not to be wanted (English and Hinglish), so it is not read as wanted. */
export const VASTU_OFF_RE =
  /\b(?:no|without|not) vastu\b|\bvastu (?:is )?(?:not (?:needed|required|wanted|necessary|important)|nahi|nahin|na)\b|\b(?:don'?t|do not|dont) (?:need|want|care about|follow) vastu\b|\bvastu ki (?:koi )?(?:zarurat|zaroorat|jarurat) nahi\b/;

export function parseBrief(text: string, base: PlanBrief = DEFAULT_BRIEF): BriefParse {
  const t = ` ${text.toLowerCase().replace(/[,;]+/g, ' ').replace(/\s+/g, ' ')} `;
  const b: PlanBrief = { ...base, extras: [...base.extras], priorities: [...base.priorities] };
  const understood: string[] = [];
  const quotes: BriefQuotes = { extras: {}, priorities: {} };
  const q = (x: RegExpExecArray) => x[0].trim();
  let m: RegExpExecArray | null;

  // BF-031: Hinglish counts only directly before a bedroom word ("do kamre", "teen bhk"), so the
  // English "do" is never a number; "kamra" and "kamre" are bedrooms. 5 and more are kept aside.
  // Two different counts ("2BHK aur 3BHK", "do bedroom, nahi, paanch bedroom") are not read:
  // the person is asked instead of Tatva picking one.
  const counts = new Set(
    [...t.matchAll(BHK_ALL), ...t.matchAll(BEDROOM_ALL)].map((x) => n(x[1]!)).filter((v) => v > 0),
  );
  if (counts.size === 1 && ((m = BHK_RE.exec(t)) || (m = BEDROOM_RE.exec(t)))) {
    const v = n(m[1]!);
    if (v >= 1 && v <= 4) {
      b.bedrooms = v;
      quotes.bedrooms = q(m);
      understood.push(/bhk/.test(m[0]) ? `${v} bedrooms (from ${m[1]}BHK)` : `${v} bedrooms`);
    } else if (v >= 5 && v <= 20) {
      quotes.bedroomsOutOfRange = { value: v, quote: q(m) };
    }
  }
  if ((m = /\b([1-4]|one|two|three|four)\s*(?:bath ?rooms?|baths|toilets?|washrooms?)\b/.exec(t))) {
    b.bathrooms = n(m[1]!);
    quotes.bathrooms = q(m);
    understood.push(`${b.bathrooms} bathrooms`);
  }
  // Size: "30 x 40 ft", "30 by 40 feet", "9 x 12 m", "9m x 12m".
  if (
    (m =
      /\b(\d{1,3}(?:\.\d+)?)\s*(m|ft|feet|')?\s*(?:x|by|\*)\s*(\d{1,3}(?:\.\d+)?)\s*(m|metres?|meters?|ft|feet|')?/.exec(
        t,
      ))
  ) {
    const unitRaw = m[4] ?? m[2];
    const a = Number(m[1]);
    const c = Number(m[3]);
    let unit: 'm' | 'ft';
    if (unitRaw) unit = unitRaw.startsWith('m') ? 'm' : 'ft';
    else unit = a > 25 || c > 25 ? 'ft' : 'm';
    const k = unit === 'm' ? 1_000 : 304.8;
    b.plot_width_mm = Math.round((a * k) / 50) * 50;
    b.plot_depth_mm = Math.round((c * k) / 50) * 50;
    quotes.plot = q(m);
    understood.push(
      `outer size ${a} by ${c} ${unit === 'm' ? 'm' : 'ft'}${unitRaw ? '' : ' (no unit given: read as ' + (unit === 'm' ? 'metres' : 'feet') + ')'}`,
    );
  }
  if ((m = FACING_RE.exec(t))) {
    b.facing = sideOf(m[1] ?? m[2]!);
    quotes.facing = q(m);
    understood.push(`entrance faces ${b.facing}`);
  }
  if ((m = /\b(flat|apartment)\b/.exec(t))) {
    b.home = 'apartment';
    quotes.home = q(m);
    understood.push('apartment');
  } else if ((m = /\brow[- ]?houses?\b|\brow housing\b/.exec(t))) {
    // DS-051: "row house" before "house", so it is not read as an independent house.
    b.home = 'row_house';
    quotes.home = q(m);
    understood.push('row house');
  } else if ((m = /\bvillas?\b/.exec(t))) {
    b.home = 'villa';
    quotes.home = q(m);
    understood.push('villa');
  } else if ((m = /\b(house|independent|bungalow|kothi)\b/.exec(t))) {
    // DS-051: "kothi" (a north Indian word for a detached house) reads as an independent house.
    b.home = 'independent_house';
    quotes.home = q(m);
    understood.push('independent house');
  }
  if ((m = /\bopen kitchen\b|\bopen[- ]plan kitchen\b|\b(?:khuli|open) rasoi\b/.exec(t))) {
    b.kitchen = 'open';
    quotes.kitchen = q(m);
    understood.push('open kitchen');
  }
  const extras: [RegExp, PlanBrief['extras'][number], string][] = [
    [/\b(pooja|puja|mandir|prayer)\b/, 'pooja', 'pooja room'],
    [/\b(study|office|work room|padhai ka kamra)\b/, 'study', 'study'],
    [/\b(utility|wash area|washing area|laundry)\b/, 'utility', 'utility'],
    [/\b(store ?room|store|storage room)\b/, 'store', 'store'],
    [/\b(balcony|balconies|sit-out|sitout)\b/, 'balcony', 'balcony'],
    [/\b(foyer|entrance lobby)\b/, 'foyer', 'foyer'],
  ];
  for (const [re, key, label] of extras) {
    const x = re.exec(t);
    if (x && !b.extras.includes(key)) {
      b.extras.push(key);
      quotes.extras[key] = q(x);
      understood.push(label);
    }
  }
  const prios: [RegExp, PlanBrief['priorities'][number], string][] = [
    [
      /\b(elders?|parents|grand ?parents|senior|seniors|dadi|nani|dada|nana|maa papa|mummy papa)\b|मम्मी पापा|माता पिता|बुज़ुर्ग|बुजुर्ग/,
      'elders',
      'elders at home',
    ],
    [/\b(kids?|children|child)\b/, 'children', 'children at home'],
    [/\b(work from home|wfh|home office)\b/, 'work_from_home', 'work from home'],
    [
      /\b(more storage|lots of storage|storage|lots of cupboards|wardrobes)\b/,
      'storage',
      'more storage',
    ],
    [/\b(big|large|spacious) (living|hall)\b/, 'large_living', 'large living room'],
    [/\b(big|large|spacious) bedrooms?\b/, 'large_bedrooms', 'large bedrooms'],
  ];
  for (const [re, key, label] of prios) {
    const x = re.exec(t);
    if (x && !b.priorities.includes(key)) {
      b.priorities.push(key);
      quotes.priorities[key] = q(x);
      understood.push(label);
    }
  }
  // BF-044 (rule based, never a model): parking, attached bathrooms, parents downstairs.
  const CAR_N = String.raw`(1|2|one|two|ek|do)`;
  const carCount = (w: string): 1 | 2 => (/^(1|one|ek)$/.test(w) ? 1 : 2);
  if (
    (m = new RegExp(String.raw`\b${CAR_N}[- ]?cars? (?:parking|porch)\b`).exec(t)) ||
    (m = new RegExp(String.raw`\b(?:parking|car porch|porch|space) for ${CAR_N} cars?\b`).exec(
      t,
    )) ||
    (m = new RegExp(String.raw`\b${CAR_N} (?:gaadi|gaadiyon|gadi|gaadiyan) ke liye jagah\b`).exec(
      t,
    ))
  ) {
    const cars = carCount(m[1]!);
    b.parking_cars = cars;
    quotes.parking = { quote: q(m), cars };
    understood.push(`parking for ${cars} car${cars === 1 ? '' : 's'}`);
  } else if ((m = /\b(?:car porch|car parking|parking|gaa?di ke liye jagah)\b/.exec(t))) {
    quotes.parking = { quote: q(m), cars: null };
    understood.push('parking (how many cars is not said)');
  }
  if (
    (m =
      /\battached (?:bath ?rooms?|baths|toilets?|washrooms?) (?:in|with|for) (?:every|each|all(?: the)?) (?:bed ?rooms?|rooms?)\b|\b(?:every|each|all(?: the)?) (?:bed ?rooms?|rooms?) (?:with|has|have|having) (?:an? )?attached (?:bath ?rooms?|baths|toilets?|washrooms?)\b/.exec(
        t,
      ))
  ) {
    quotes.attached = { quote: q(m), count: null, every: true };
    understood.push('an attached bathroom in every bedroom');
  } else if (
    (m = /\b([1-4]|one|two|three|four) attached (?:bath ?rooms?|baths|toilets?|washrooms?)\b/.exec(
      t,
    ))
  ) {
    quotes.attached = { quote: q(m), count: n(m[1]!), every: false };
    understood.push(`${n(m[1]!)} attached bathroom${n(m[1]!) === 1 ? '' : 's'}`);
  }
  if (
    (m =
      /\b(?:parents'?|elders'?|grand ?parents'?|maa papa ka|mummy papa ka) (?:bed ?room|room|kamra) (?:downstairs|on the ground floor|on ground floor|neeche)\b|\b(?:downstairs|ground floor) (?:bed ?room|room) for (?:the )?(?:parents|elders|grand ?parents)\b/.exec(
        t,
      ))
  ) {
    quotes.eldersGround = q(m);
    if (!b.priorities.includes('elders')) {
      b.priorities.push('elders');
      quotes.priorities.elders = q(m);
      understood.push('elders at home');
    }
    understood.push("the elders' bedroom on the ground floor");
  }
  if (quotes.attached) {
    // "Every bedroom" counts the bedrooms only when the person said them; a count beyond the
    // bathrooms raises the bathrooms when they were not said, else stays within them.
    const want = quotes.attached.every
      ? quotes.bedrooms
        ? b.bedrooms
        : null
      : quotes.attached.count;
    if (want !== null) {
      if (want > b.bathrooms && !quotes.bathrooms) b.bathrooms = Math.min(4, want);
      b.attached_baths = Math.min(want, b.bedrooms, b.bathrooms);
    }
  }
  if ((m = /\bvastu\b/.exec(t)) && !VASTU_OFF_RE.test(t)) {
    b.vastu = true;
    quotes.vastu = q(m);
    understood.push(
      b.facing ? 'Vastu as a preference' : 'Vastu as a preference (needs the facing to be set)',
    );
  }
  const budgets: [RegExp, BudgetBand][] = [
    [/\bluxury\b/, 'luxury'],
    [/\bpremium\b/, 'premium'],
    [/\b(comfort|mid[- ]range)\b/, 'comfort'],
    [/\b(budget|economical|basic|essential)\b/, 'essential'],
  ];
  for (const [re, band] of budgets)
    if ((m = re.exec(t))) {
      b.budget = band;
      quotes.budget = q(m);
      understood.push(`budget band: ${band}`);
      break;
    }
  b.bathrooms = Math.min(4, Math.max(1, b.bathrooms));
  const ignored = (
    t.match(/\b(garage|lift|staircase|stairs|floors?|storey|basement|terrace|garden|pool)\b/g) ?? []
  ).filter((x, i, a) => a.indexOf(x) === i);
  return { brief: b, understood, ignored, quotes };
}

// ---------------------------------------------------------------------------------------------
// Edit grammar

export type PlanEditParse =
  { ok: true; commands: PlanCommand[]; summary: string } | { ok: false; reason: string };

export const EDIT_EXAMPLES = [
  'make the kitchen 300 mm wider',
  'make bedroom 2 1 ft deeper',
  'make the living room 10 percent bigger',
  'swap bedroom 2 and study',
  'rename bedroom 3 to guest room',
  'make bedroom 3 a study',
  'add a window to the dining',
  'add a door between kitchen and passage',
  'remove the windows in bathroom',
  'wall height 10 ft',
  'use marble floors',
  'entrance faces east',
];

const TYPE_WORDS: [RegExp, RoomType][] = [
  [/\bmaster\b/, 'master_bedroom'],
  [/\b(kids?|children'?s?) (bed)?room\b/, 'kids_bedroom'],
  [/\bbed ?rooms?\b/, 'bedroom'],
  [/\b(living|hall|drawing)\b/, 'living'],
  [/\bdining\b/, 'dining'],
  [/\bkitchen\b/, 'kitchen'],
  [/\b(bath ?rooms?|toilets?|washrooms?)\b/, 'bathroom'],
  [/\b(pooja|puja|mandir)\b/, 'pooja'],
  [/\b(study|office)\b/, 'study'],
  [/\butility\b/, 'utility'],
  [/\bbalcony\b/, 'balcony'],
  [/\bfoyer\b/, 'foyer'],
];

/** Finds the room a phrase names: exact name first, then a type word. */
export function findRoom(plan: PlanScene, phrase: string, selected: string | null = null) {
  const p = phrase.trim().toLowerCase().replace(/^the /, '').trim();
  if (selected && /^(it|this|this room|that|that room|here|selected|the selected room)$/.test(p)) {
    return plan.rooms.find((r) => r.id === selected) ?? null;
  }
  const exact = plan.rooms.find((r) => r.name.toLowerCase() === p);
  if (exact) return exact;
  const starts = plan.rooms.filter((r) => r.name.toLowerCase().startsWith(p));
  if (starts.length === 1) return starts[0]!;
  const num = /(\d)/.exec(p)?.[1];
  if (num) {
    const withNum = plan.rooms.filter(
      (r) =>
        r.name.toLowerCase().includes(num) &&
        p.split(' ')[0] &&
        r.name.toLowerCase().includes(p.split(' ')[0]!),
    );
    if (withNum.length === 1) return withNum[0]!;
  }
  for (const [re, type] of TYPE_WORDS) {
    if (re.test(p)) {
      const list = plan.rooms.filter((r) => r.type === type);
      if (list.length === 1) return list[0]!;
      if (list.length > 1 && !num) return list[0]!;
    }
  }
  return null;
}

const LEN = String.raw`(\d+(?:\.\d+)?\s*(?:mm|cm|m|ft|feet|foot|in|inch|inches|'|")?(?:\s*\d+(?:\.\d+)?\s*(?:in|inch|inches|"))?)`;

function readLen(s: string): number | null {
  const v = parseLength(s.replace(/feet|foot/, 'ft').trim());
  if (v !== null) return v;
  const bare = Number(s.trim());
  return Number.isFinite(bare) ? Math.round(bare) : null;
}

export function outsideEdges(an: PlanAnalysis, roomId: string) {
  const face = an.rooms.find((r) => r.room.id === roomId)?.face;
  if (face === null || face === undefined) return [];
  return an.edges
    .filter((e) => e.faces.includes(face) && e.faces.includes(-1))
    .sort((a, b) => b.t1 - b.t0 - (a.t1 - a.t0));
}

function sharedEdge(an: PlanAnalysis, a: string, b: string) {
  const fa = an.rooms.find((r) => r.room.id === a)?.face;
  const fb = an.rooms.find((r) => r.room.id === b)?.face;
  if (fa === null || fa === undefined || fb === null || fb === undefined) return null;
  return (
    an.edges
      .filter((e) => e.faces.includes(fa) && e.faces.includes(fb))
      .sort((x, y) => y.t1 - y.t0 - (x.t1 - x.t0))[0] ?? null
  );
}

type Placed =
  | { ok: true; command: Extract<PlanCommand, { type: 'add_opening' }>; width_mm: number }
  | { ok: false; reason: string };

type Compass = 'north' | 'east' | 'south' | 'west';

/** The compass side of a room an edge lies on (north is up the sheet), from the room's centre. */
export function edgeSide(
  an: PlanAnalysis,
  roomId: string,
  e: PlanAnalysis['edges'][number],
): Compass {
  const poly = an.rooms.find((r) => r.room.id === roomId)?.polygon ?? [];
  const cx = poly.reduce((s, p) => s + p.x, 0) / Math.max(1, poly.length);
  const cy = poly.reduce((s, p) => s + p.y, 0) / Math.max(1, poly.length);
  const mx = (e.p.x + e.q.x) / 2;
  const my = (e.p.y + e.q.y) / 2;
  if (Math.abs(e.q.x - e.p.x) >= Math.abs(e.q.y - e.p.y)) return my < cy ? 'north' : 'south';
  return mx < cx ? 'west' : 'east';
}

/**
 * DS-045: the grammar's window placement, shared with the plan assistant's `add_window` tool. The
 * longest free outside wall piece of the room (or, with `side`, the longest on that compass side)
 * gets a window of the default height and sill, centred, up to 1,500 mm wide with 200 mm each side.
 */
export function placeWindow(
  plan: PlanScene,
  an: PlanAnalysis,
  room: PlanScene['rooms'][number],
  side?: Compass,
): Placed {
  const edges = outsideEdges(an, room.id).filter((e) => !side || edgeSide(an, room.id, e) === side);
  for (const e of edges) {
    const len = e.t1 - e.t0;
    const used = plan.openings.filter(
      (o) => o.wall_id === e.wall_id && o.offset_mm >= e.t0 && o.offset_mm <= e.t1,
    );
    const width = Math.min(1_500, len - 400);
    if (width < 600 || used.length) continue;
    return {
      ok: true,
      width_mm: width,
      command: {
        type: 'add_opening',
        opening: {
          wall_id: e.wall_id,
          kind: 'window',
          offset_mm: Math.round((e.t0 + e.t1) / 2),
          width_mm: width,
          height_mm: WINDOW_DEFAULT.height_mm,
          sill_mm:
            room.type === 'kitchen' ? WINDOW_DEFAULT.kitchen_sill_mm : WINDOW_DEFAULT.sill_mm,
          swing: 'none',
          side: 1,
        },
      },
    };
  }
  return {
    ok: false,
    reason: side
      ? `${room.name} has no free outside wall on its ${side} side long enough for a window.`
      : `${room.name} has no free outside wall long enough for a window.`,
  };
}

/** DS-045: the grammar's door or opening between two rooms, on their longest shared wall piece. */
export function placeDoorBetween(
  plan: PlanScene,
  an: PlanAnalysis,
  a: PlanScene['rooms'][number],
  b: PlanScene['rooms'][number],
  kind: 'door' | 'opening',
  word: string = kind,
): Placed {
  const e = sharedEdge(an, a.id, b.id);
  if (!e) return { ok: false, reason: `${a.name} and ${b.name} do not share a wall.` };
  const wet = !isHabitable(a.type) || !isHabitable(b.type);
  const width = Math.min(
    kind === 'door' ? (wet ? DOOR_WIDTH.wet : DOOR_WIDTH.habitable) : 1_200,
    e.t1 - e.t0 - 200,
  );
  if (width < 600) return { ok: false, reason: `The shared wall is too short for a ${word}.` };
  const w = an.walls.get(e.wall_id)!;
  const side = projectOnWall(w, { x: a.anchor.x_mm, y: a.anchor.y_mm }).off >= 0 ? 1 : -1;
  return {
    ok: true,
    width_mm: width,
    command: {
      type: 'add_opening',
      opening: {
        wall_id: e.wall_id,
        kind,
        offset_mm: Math.round((e.t0 + e.t1) / 2),
        width_mm: width,
        height_mm: wet ? DOOR_HEIGHT.wet : DOOR_HEIGHT.habitable,
        sill_mm: 0,
        swing: kind === 'door' ? 'left' : 'none',
        side,
      },
    },
  };
}

/** DS-045: ids of the openings of a kind on a room's walls (and, with `b`, shared with `b`). */
export function openingIdsIn(
  an: PlanAnalysis,
  kind: 'door' | 'window' | 'opening',
  a: string,
  b: string | null = null,
): string[] {
  return an.openings
    .filter((o) => o.opening.kind === kind && o.sides.includes(a) && (!b || o.sides.includes(b)))
    .map((o) => o.opening.id);
}

export function parsePlanEdit(
  text: string,
  plan: PlanScene,
  selected: string | null = null,
): PlanEditParse {
  const t = text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[.!?]$/, '');
  if (!t)
    return { ok: false, reason: 'Type a change, for example "make the kitchen 300 mm wider".' };
  const an = analysePlan(plan);
  const notFound = (phrase: string) => ({
    ok: false as const,
    reason: `I could not find a room called "${phrase.trim()}". Rooms: ${plan.rooms.map((r) => r.name).join(', ')}.`,
  });
  let m: RegExpExecArray | null;

  // Resize by a length: "make the kitchen 300 mm wider", "kitchen 1 ft deeper".
  if (
    (m = new RegExp(
      String.raw`^(?:make )?(.+?) ${LEN} (wider|narrower|longer|shorter|deeper|shallower|bigger|smaller)$`,
    ).exec(t))
  ) {
    const room = findRoom(plan, m[1]!, selected);
    if (!room) return notFound(m[1]!);
    const d = readLen(m[2]!);
    if (d === null || d <= 0) return { ok: false, reason: `Could not read "${m[2]}" as a length.` };
    const word = m[3]!;
    const grow = ['wider', 'longer', 'deeper', 'bigger'].includes(word);
    const side = ['deeper', 'shallower'].includes(word) ? 'south' : 'east';
    return {
      ok: true,
      commands: [{ type: 'move_room_side', id: room.id, side, delta_mm: grow ? d : -d }],
      summary: `${room.name}: ${grow ? 'add' : 'take off'} ${d.toLocaleString('en-IN')} mm on its ${side === 'east' ? 'right' : 'lower'} side; neighbours on that side give or take the same.`,
    };
  }
  // Resize by percent: "make the living room 10 percent bigger".
  if ((m = /^(?:make )?(.+?) (\d{1,2}) ?(?:%|percent|per cent) (bigger|larger|smaller)$/.exec(t))) {
    const room = findRoom(plan, m[1]!, selected);
    if (!room) return notFound(m[1]!);
    const g = an.rooms.find((r) => r.room.id === room.id);
    if (!g?.polygon) return { ok: false, reason: `${room.name} is not closed by walls yet.` };
    const xs = g.polygon.map((p) => p.x);
    const width = Math.max(...xs) - Math.min(...xs);
    const pct = Number(m[2]) / 100;
    const d = Math.round((width * pct) / 50) * 50;
    const grow = m[3] !== 'smaller';
    return {
      ok: true,
      commands: [{ type: 'move_room_side', id: room.id, side: 'east', delta_mm: grow ? d : -d }],
      summary: `${room.name}: width ${width.toLocaleString('en-IN')} to ${(width + (grow ? d : -d)).toLocaleString('en-IN')} mm (about ${m[2]} percent of the area); the depth stays.`,
    };
  }
  if ((m = /^swap (?:the )?(.+?) (?:and|with) (?:the )?(.+)$/.exec(t))) {
    const a = findRoom(plan, m[1]!, selected);
    const b = findRoom(plan, m[2]!, selected);
    if (!a) return notFound(m[1]!);
    if (!b) return notFound(m[2]!);
    return {
      ok: true,
      commands: [{ type: 'swap_rooms', a: a.id, b: b.id }],
      summary: `Swap ${a.name} and ${b.name} (names and room types change places; walls stay).`,
    };
  }
  if ((m = /^rename (?:the )?(.+?) (?:to|as) (.+)$/.exec(t))) {
    const room = findRoom(plan, m[1]!, selected);
    if (!room) return notFound(m[1]!);
    const name = m[2]!.replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 40);
    return {
      ok: true,
      commands: [{ type: 'update_room', id: room.id, name }],
      summary: `Rename ${room.name} to ${name}.`,
    };
  }
  if ((m = /^make (?:the )?(.+?) (?:a|an|into a|into an) (.+)$/.exec(t))) {
    const room = findRoom(plan, m[1]!, selected);
    if (!room) return notFound(m[1]!);
    const hit = TYPE_WORDS.find(([re]) => re.test(m![2]!));
    if (!hit) return { ok: false, reason: `I do not know the room type "${m[2]}".` };
    const name = m[2]!.replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 40);
    return {
      ok: true,
      commands: [{ type: 'update_room', id: room.id, room_type: hit[1], name }],
      summary: `${room.name} becomes ${name}.`,
    };
  }
  if ((m = /^add (?:a |another )?window (?:to|in) (?:the )?(.+)$/.exec(t))) {
    const room = findRoom(plan, m[1]!, selected);
    if (!room) return notFound(m[1]!);
    const placed = placeWindow(plan, an, room);
    if (!placed.ok) return placed;
    return {
      ok: true,
      commands: [placed.command],
      summary: `${room.name}: a ${placed.width_mm.toLocaleString('en-IN')} mm window on its outside wall.`,
    };
  }
  if ((m = /^add (?:a )?(door|opening|arch) between (?:the )?(.+?) and (?:the )?(.+)$/.exec(t))) {
    const a = findRoom(plan, m[2]!, selected);
    const b = findRoom(plan, m[3]!, selected);
    if (!a) return notFound(m[2]!);
    if (!b) return notFound(m[3]!);
    const kind = m[1] === 'door' ? 'door' : 'opening';
    const placed = placeDoorBetween(plan, an, a, b, kind, m[1]);
    if (!placed.ok) return placed;
    return {
      ok: true,
      commands: [placed.command],
      summary: `A ${placed.width_mm.toLocaleString('en-IN')} mm ${kind} between ${a.name} and ${b.name}.`,
    };
  }
  if (
    (m =
      /^remove (?:the |all )?(doors?|windows?|openings?) (?:in|from|of|between) (?:the )?(.+?)(?: and (?:the )?(.+))?$/.exec(
        t,
      ))
  ) {
    const kind = m[1]!.startsWith('door')
      ? 'door'
      : m[1]!.startsWith('window')
        ? 'window'
        : 'opening';
    const a = findRoom(plan, m[2]!, selected);
    if (!a) return notFound(m[2]!);
    const b = m[3] ? findRoom(plan, m[3], selected) : null;
    if (m[3] && !b) return notFound(m[3]);
    const ids = openingIdsIn(an, kind, a.id, b?.id ?? null);
    if (!ids.length) return { ok: false, reason: `No ${kind}s found there.` };
    return {
      ok: true,
      commands: ids.map((id) => ({ type: 'remove_opening' as const, id })),
      summary: `Remove ${ids.length} ${kind}${ids.length === 1 ? '' : 's'} from ${a.name}${b ? ` and ${b.name}` : ''}.`,
    };
  }
  if ((m = new RegExp(String.raw`^(?:set )?(?:wall|ceiling) height (?:to )?${LEN}$`).exec(t))) {
    const v = readLen(m[1]!);
    if (v === null) return { ok: false, reason: `Could not read "${m[1]}" as a height.` };
    return {
      ok: true,
      commands: [{ type: 'set_wall_height', value_mm: v, source: 'user' }],
      summary: `Wall height ${plan.wall_height.value_mm.toLocaleString('en-IN')} to ${v.toLocaleString('en-IN')} mm.`,
    };
  }
  if ((m = /^(?:use |make )?(?:the )?(.+?) (floors?|flooring|walls?)$/.exec(t))) {
    const surface = m[2]!.startsWith('wall') ? 'wall' : 'floor';
    const mat = PLAN_MATERIALS.find(
      (x) =>
        x.surface === surface && x.label.toLowerCase().includes(m![1]!.replace(/^(a|an) /, '')),
    );
    if (mat) {
      return {
        ok: true,
        commands: [{ type: 'set_style', [surface]: mat.id }],
        summary: `${surface === 'floor' ? 'Floors' : 'Walls'}: ${mat.label}. Sizes do not change.`,
      };
    }
  }
  // BF-191 (D-BF-1918): true north from a number or a side of the drawing the person states.
  // "north is 30 degrees", "set north to 30°", "north is to the left of the drawing". Never from
  // the screen or the drawing's top edge unless the person says so; the source is `user`.
  if (
    (m =
      /^(?:set )?(?:the )?north(?: arrow)? (?:is |to |at |points )?(?:at )?(\d+(?:\.\d+)?) ?(?:°|deg|degrees?)(?: clockwise)?(?: from the top)?(?: of the (?:drawing|sheet|plan|page))?$/.exec(
        t,
      ))
  ) {
    const b = Number(m[1]);
    if (!(b >= 0 && b < 360)) return { ok: false, reason: 'North must be 0 to 359 degrees.' };
    return {
      ok: true,
      commands: [{ type: 'set_north', north: { bearing_deg: b, source: 'user', note: null } }],
      summary: `North is ${b} degrees clockwise from the top of the drawing.`,
    };
  }
  if (
    (m =
      /^(?:set )?(?:the )?north(?: arrow)? (?:is |points |faces )?(?:to |towards |at |on )?(?:the )?(top|up|right|bottom|down|left)(?: side)?(?: of the (?:drawing|sheet|plan|page))?$/.exec(
        t,
      ))
  ) {
    const side = m[1]!;
    const b =
      side === 'top' || side === 'up' ? 0 : side === 'right' ? 90 : side === 'left' ? 270 : 180;
    return {
      ok: true,
      commands: [{ type: 'set_north', north: { bearing_deg: b, source: 'user', note: null } }],
      summary: `North is to the ${side === 'up' ? 'top' : side === 'down' ? 'bottom' : side} of the drawing (${b} degrees clockwise from the top).`,
    };
  }
  if (
    (m =
      /^(?:the )?(?:entrance|front|plot|home|house) (?:faces|facing) (north|east|south|west)$|^(north|east|south|west) facing$/.exec(
        t,
      ))
  ) {
    const facing = (m[1] ?? m[2]) as PlanScene['facing'];
    return {
      ok: true,
      commands: [{ type: 'set_facing', facing }],
      summary: `The entrance side faces ${facing}.`,
    };
  }
  return {
    ok: false,
    reason: `I did not understand that. I can do things like: ${EDIT_EXAMPLES.slice(0, 6)
      .map((x) => `"${x}"`)
      .join(', ')}.`,
  };
}

/** What a set of commands would change, in numbers, before it is applied (the preview). */
export interface EditPreview {
  ok: boolean;
  after: PlanScene | null;
  lines: string[];
  error: string | null;
}

export function previewCommands(plan: PlanScene, commands: PlanCommand[]): EditPreview {
  let after: PlanScene;
  try {
    after = applyPlanCommands(plan, commands);
  } catch (e) {
    return {
      ok: false,
      after: null,
      lines: [],
      error: e instanceof PlanCommandError ? e.message : 'That change could not be made.',
    };
  }
  const a0 = analysePlan(plan);
  const a1 = analysePlan(after);
  const lines: string[] = [];
  const m2 = (v: number) => (v / 1_000_000).toLocaleString('en-IN', { maximumFractionDigits: 1 });
  for (const g1 of a1.rooms) {
    const g0 = a0.rooms.find((r) => r.room.id === g1.room.id);
    if (!g0) {
      lines.push(`New room ${g1.room.name}`);
      continue;
    }
    if (Math.abs(g0.area_mm2 - g1.area_mm2) > 10_000)
      lines.push(`${g1.room.name}: ${m2(g0.area_mm2)} to ${m2(g1.area_mm2)} m²`);
    if (g0.room.name !== g1.room.name) lines.push(`${g0.room.name} is now ${g1.room.name}`);
  }
  const dOpen = after.openings.length - plan.openings.length;
  if (dOpen > 0) lines.push(`${dOpen} opening${dOpen === 1 ? '' : 's'} added`);
  if (dOpen < 0) lines.push(`${-dOpen} opening${dOpen === -1 ? '' : 's'} removed`);
  if (after.wall_height.value_mm !== plan.wall_height.value_mm)
    lines.push(`Wall height ${plan.wall_height.value_mm} to ${after.wall_height.value_mm} mm`);
  if (after.style.floor !== plan.style.floor || after.style.wall !== plan.style.wall)
    lines.push('Finishes change; no size changes');
  if (after.facing !== plan.facing) lines.push(`Facing: ${after.facing ?? 'unknown'}`);
  return {
    ok: true,
    after,
    lines: lines.length ? lines : ['No visible change in room sizes.'],
    error: null,
  };
}
