import type { Lock, PlanScene, PlanToolCall, PlanZone, RoomRef } from '@tatva/contracts';
import { analysePlan, type PlanAnalysis } from '../analyse';
import { applyPlanCommands, type PlanCommand } from '../commands';
import { areaText, type SimpleUnits, simpleUnits } from '../display-units';
import { isCarPorchRoom } from '../india/parking';
import { resolveRoomRef } from '../refs';
import { roomMinimum, roomOpCommands, roomWords } from '../room-ops';
import { checkToolStep, type CheckStage } from '../tool-step';
import { hardCheckReasonWords, vastuWantedWords } from './conflicts';
import {
  evaluateVastu,
  VASTU_PRIORITY_WEIGHT,
  type VastuReport,
  type VastuRequirements,
  type VastuRuleResult,
} from './evaluate';
import { resolveNorth } from './north';
import { VASTU_STATUS_LABEL, type VastuPlanLabel, type VastuStatus, type Zone } from './types';
import { elementWords, VASTU_NO_DIRECTION_TEXT, vastuResultWords } from './words';
import { areaCentroid, GRID_3X3 } from './zones';

/**
 * BF-194 (D-BF-1940 to D-BF-1945, REVIEW): Vastu edits by words. `improveVastu` looks for one
 * change, a swap with a room of similar size or a `move_room` (BF-071), that matches more of the
 * active Vastu preferences. Every candidate goes through the spec `08` section 5 order on a copy
 * (`checkToolStep`: schema, references, locks, geometry, hard checks, measured lengths), so a
 * Vastu change never adds an Important issue, breaks a lock or moves a length the person gave or
 * that was measured on site. Hard rules beat Vastu (`10` section 8). The engine decides the move;
 * the reader only says "improve". Directions come from `resolveNorth` and are never guessed. Pure
 * apart from the time budget's clock (injectable): the same plan and settings give the same
 * choices.
 */

/** At most this many candidate moves per request (Tatva estimate, D-BF-1941; tested). */
export const VASTU_IMPROVE_MAX_CANDIDATES = 50;
/** The search's time budget on a laptop (Tatva estimate, D-BF-1941; measured in the tests). */
export const VASTU_IMPROVE_BUDGET_MS = 300;
/** The budget on a phone-width screen, for slower phones (Tatva estimate, D-BF-1941: four times
 * the laptop budget; the low-end Android walk checks it). */
export const VASTU_IMPROVE_PHONE_BUDGET_MS = 1_200;
/** A swap partner's floor area is within this share of the room's (Tatva estimate, D-BF-1942:
 * "a room of similar size"; BF-071's own swap uses 10 per cent, which finds almost no Vastu swap
 * in generated homes; the trade-offs then name every room whose area changes). */
export const VASTU_SWAP_AREA_SHARE = 0.5;

/** Rooms a Vastu swap never trades places with: wet rooms (plumbing stays where it is), balconies,
 * the foyer, passages and car porches (D-BF-1943). */
function swapPartnerOk(room: PlanScene['rooms'][number]): boolean {
  if (['bathroom', 'utility', 'balcony', 'foyer'].includes(room.type)) return false;
  if (room.type === 'other' && !/store/i.test(room.name)) return false;
  return !isCarPorchRoom(room);
}
/** At most this many choices: the best and up to two others (spec requirement 2). */
export const VASTU_IMPROVE_CHOICES = 3;

/** BF-194 words (spec section 8). Every string passes the Vastu word guard (tested). */
export const VASTU_EDIT_COPY = {
  no_help:
    'I could not find a change that improves Vastu without breaking a building check or one of your locks.',
  already: 'Your design already matches the Vastu preferences you chose.',
  no_rules: 'You have not chosen any Vastu preferences for this design.',
  room_no_rule: 'None of the Vastu preferences you chose is about {room}.',
  mode_off: 'You chose not to use Vastu for this design. Turn it on?',
  turn_on: 'Turn on Vastu',
  not_now: 'Not now',
  set_front: 'Set the front direction',
  show_compass: 'Show me on a compass',
  certainty:
    'Tatva does not certify Vastu. Here is how this design matches the preferences you chose.',
  // BF-195 (D-BF-1955): "is my home 100% Vastu?" is the guarantee refusal, with the check.
  certify_never:
    'Tatva never certifies a home as fully Vastu. Vastu is a tradition, not a rule that can be certified.',
  certify_summary: 'This design: {label}. {met} of {of} preferences checked match.',
  certify_none: 'None of the preferences you chose could be checked on this design yet.',
  not_checked: '{n} more preferences cannot be checked on this plan yet.',
  preview_heading: 'What changes',
  vastu_line: 'Vastu: {after}, was {before}.',
  vastu_same: 'Vastu: {after}.',
  working: 'Looking for a Vastu-friendly change',
  error: 'Something went wrong. Your design is unchanged. Try again.',
  other_choice: 'Show the other choice',
  chip: 'Make it more Vastu friendly',
  rule_table: "From Tatva's rule table",
} as const;

/** Option ids for the questions' buttons (the screen acts on them). */
export const VASTU_EDIT_OPTION = {
  turn_on: 'vastu-turn-on',
  not_now: 'vastu-not-now',
  set_front: 'vastu-set-front',
  show_compass: 'vastu-show-compass',
} as const;

export interface ImproveVastuArgs {
  scope: 'plan' | RoomRef;
  keep?: readonly string[];
  /** 1 to 3: the best change or another one (the screen's "Show the other choice"). */
  choice?: number;
}

export interface ImproveVastuOptions {
  locks?: readonly Lock[];
  units?: SimpleUnits;
  selection?: readonly string[];
  level_id?: string | null;
  max_candidates?: number;
  budget_ms?: number;
  /** The clock for the budget (milliseconds); tests pass their own. */
  now?: () => number;
}

/** One rule's status before and after a change. */
export interface VastuRuleChange {
  rule_id: string;
  element: string;
  before: VastuStatus;
  after: VastuStatus;
  /** "Pooja room: Matches, was Does not match." */
  text: string;
}

/** A room's floor area before and after (rooms are followed by name and type, so a swap reads
 * right). */
export interface VastuAreaChange {
  name: string;
  before_mm2: number;
  after_mm2: number;
}

export interface VastuChoice {
  /** The concrete change: `swap_rooms` or `move_room`, rooms by id. */
  call: PlanToolCall;
  commands: PlanCommand[];
  after: PlanScene;
  report: VastuReport;
  /** The priority-weighted Vastu match gained (D-BF-1916 weights). */
  gain: number;
  /** The total change in room floor areas (mm²), the second ranking key. */
  area_change_mm2: number;
  /** The move in words ("Swap the pooja room and the study."). */
  moves: string;
  rule_changes: VastuRuleChange[];
  area_changes: VastuAreaChange[];
  /** What else changes, in the person's units ("The living room gets 8 sq ft smaller."). */
  tradeoffs: string[];
  /** "Vastu: Mostly aligned, was Needs attention." */
  vastu_line: string;
  /** Rooms the change touches (ids, for the canvas). */
  rooms: string[];
}

export type ImproveVastuResult =
  | {
      kind: 'proposal';
      before: VastuReport;
      choices: VastuChoice[];
      /** The choice shown (0-based, after clamping `args.choice`). */
      index: number;
      tried: number;
      elapsed_ms: number;
    }
  | {
      kind: 'question';
      reason: 'mode_off' | 'no_direction' | 'ambiguous';
      text: string;
      options: { id: string; label: string }[];
    }
  | { kind: 'no_help'; text: string; reasons: string[]; tried: number }
  | {
      kind: 'error';
      reason: 'budget' | 'unknown_lock' | 'unknown_room';
      text: string;
    };

// ---------------------------------------------------------------------------------------------
// Scoring

const VALUE: Partial<Record<VastuStatus, number>> = {
  matches: 1,
  partly_matches: 0.5,
  does_not_match: 0,
};

/** The priority-weighted match of a report (a rule that cannot be read counts as 0). */
export function vastuMatchScore(
  results: readonly Pick<VastuRuleResult, 'rule_id' | 'status' | 'priority'>[],
  only?: ReadonlySet<string>,
): number {
  let got = 0;
  for (const r of results) {
    if (only && !only.has(r.rule_id)) continue;
    got += (VALUE[r.status] ?? 0) * VASTU_PRIORITY_WEIGHT[r.priority];
  }
  return got;
}

/** "Vastu: Mostly aligned, was Some considerations." (the result words, EC-015 D-EC-1501). */
export function vastuLine(before: VastuPlanLabel, after: VastuPlanLabel): string {
  const a = vastuResultWords(after);
  const b = vastuResultWords(before);
  return before === after
    ? VASTU_EDIT_COPY.vastu_same.replace('{after}', a)
    : VASTU_EDIT_COPY.vastu_line.replace('{after}', a).replace('{before}', b);
}

const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

// ---------------------------------------------------------------------------------------------
// Questions

function modeOffQuestion(): ImproveVastuResult {
  return {
    kind: 'question',
    reason: 'mode_off',
    text: VASTU_EDIT_COPY.mode_off,
    options: [
      { id: VASTU_EDIT_OPTION.turn_on, label: VASTU_EDIT_COPY.turn_on },
      { id: VASTU_EDIT_OPTION.not_now, label: VASTU_EDIT_COPY.not_now },
    ],
  };
}

function noDirectionQuestion(): ImproveVastuResult {
  return {
    kind: 'question',
    reason: 'no_direction',
    text: VASTU_NO_DIRECTION_TEXT,
    options: [
      { id: VASTU_EDIT_OPTION.set_front, label: VASTU_EDIT_COPY.set_front },
      { id: VASTU_EDIT_OPTION.show_compass, label: VASTU_EDIT_COPY.show_compass },
    ],
  };
}

/**
 * The question to ask before any search, or null: Vastu off (or not chosen, read as off until
 * SD-26) asks to turn it on, never silently; no north and no facing asks for the direction,
 * never a guess (spec requirements 5 and 6).
 */
export function vastuEditQuestion(
  plan: PlanScene,
  requirements: VastuRequirements,
): Extract<ImproveVastuResult, { kind: 'question' }> | null {
  if (requirements.vastu_mode !== 'follow' && requirements.vastu_mode !== 'practical')
    return modeOffQuestion() as Extract<ImproveVastuResult, { kind: 'question' }>;
  const north = resolveNorth(plan, {
    north: requirements.north ?? null,
    facing: requirements.facing ?? null,
  });
  if (!north) return noDirectionQuestion() as Extract<ImproveVastuResult, { kind: 'question' }>;
  return null;
}

// ---------------------------------------------------------------------------------------------
// Candidates

interface Candidate {
  call: PlanToolCall;
  /** The rule this candidate is for (for the no-help reasons). */
  rule: VastuRuleResult;
  /** The room the candidate moves. */
  room: string;
  order: number;
}

interface Failure {
  rule_id: string;
  stage: CheckStage | 'no_gain' | 'size' | 'no_partner';
  detail: string;
}

function centroidZone(an: PlanAnalysis, roomId: string, report: VastuReport): Zone | null {
  const g = an.rooms.find((r) => r.room.id === roomId);
  if (!g?.polygon || !report.grid) return null;
  return GRID_3X3.zoneOfPoint(report.grid, areaCentroid(g.polygon));
}

const PLAN_ZONES: readonly PlanZone[] = ['ne', 'se', 'sw', 'nw'];
const NO_PARTNER = 'there is no room of a similar size there to swap with';

/** Rooms a lock names (a room or its size): Vastu never moves or swaps them (D-BF-1943). */
function lockedRooms(locks: readonly Lock[]): Set<string> {
  return new Set(
    locks
      .filter((l) => (l.kind === 'room' || l.kind === 'room_size') && l.room_id)
      .map((l) => l.room_id!),
  );
}

function candidatesFor(
  plan: PlanScene,
  report: VastuReport,
  rules: readonly VastuRuleResult[],
  locked: ReadonlySet<string>,
  scopeRoom: string | null,
  max: number,
  failures: Failure[],
): Candidate[] {
  const out: Candidate[] = [];
  const analyses = new Map<string, PlanAnalysis>();
  const an = (level: string) => {
    let a = analyses.get(level);
    if (!a) {
      a = analysePlan(plan, level);
      analyses.set(level, a);
    }
    return a;
  };
  const sorted = rules
    .map((r, i) => ({ r, i }))
    .sort(
      (a, b) =>
        VASTU_PRIORITY_WEIGHT[b.r.priority] - VASTU_PRIORITY_WEIGHT[a.r.priority] || a.i - b.i,
    );
  for (const { r: rule } of sorted) {
    const direction = rule.direction ?? [];
    for (const piece of rule.rooms) {
      if (out.length >= max) return out;
      if (piece.status === 'matches' || piece.status === 'not_evaluated') continue;
      if (scopeRoom && piece.id !== scopeRoom) continue;
      const room = plan.rooms.find((x) => x.id === piece.id);
      if (!room) continue;
      if (locked.has(room.id)) {
        failures.push({
          rule_id: rule.rule_id,
          stage: 'lock',
          detail: `you asked to keep ${roomWords(room)}`,
        });
        continue;
      }
      const a = an(room.level_id);
      const own = a.rooms.find((g) => g.room.id === room.id)?.net_area_mm2 ?? 0;
      // 1. Swaps with a room of similar size whose centre is in an accepted zone.
      const partners = plan.rooms
        .filter(
          (o) =>
            o.id !== room.id &&
            o.level_id === room.level_id &&
            o.type !== room.type &&
            !locked.has(o.id) &&
            swapPartnerOk(o),
        )
        .map((o) => ({
          o,
          area: a.rooms.find((g) => g.room.id === o.id)?.net_area_mm2 ?? 0,
          zone: centroidZone(a, o.id, report),
        }))
        .filter(
          (x) =>
            x.area > 0 &&
            x.zone !== null &&
            direction.includes(x.zone) &&
            Math.abs(x.area - own) <= own * VASTU_SWAP_AREA_SHARE,
        )
        .sort(
          (p, q) => Math.abs(p.area - own) - Math.abs(q.area - own) || (p.o.id < q.o.id ? -1 : 1),
        );
      if (!partners.length)
        failures.push({
          rule_id: rule.rule_id,
          stage: 'no_partner',
          detail: NO_PARTNER,
        });
      for (const p of partners) {
        if (out.length >= max) return out;
        out.push({
          call: { name: 'swap_rooms', args: { a: room.id, b: p.o.id } },
          rule,
          room: room.id,
          order: out.length,
        });
      }
      // 2. Moves to each accepted zone that `move_room` knows (corners; BF-071).
      for (const z of direction) {
        if (out.length >= max) return out;
        if (!(PLAN_ZONES as readonly string[]).includes(z)) continue;
        out.push({
          call: { name: 'move_room', args: { room: { id: room.id }, to: z as PlanZone } },
          rule,
          room: room.id,
          order: out.length,
        });
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Words for a choice

function roomAreasByName(plan: PlanScene): Map<string, number> {
  const out = new Map<string, number>();
  for (const level of plan.levels) {
    const a = analysePlan(plan, level.id);
    for (const g of a.rooms) {
      const key = `${g.room.name}|${g.room.type}`;
      out.set(key, (out.get(key) ?? 0) + (g.net_area_mm2 ?? 0));
    }
  }
  return out;
}

/** Rooms whose area changes by less than this are not named (about 5 sq ft; BF-192's
 * `VASTU_COST_MIN_MM2`, D-BF-1923). */
const AREA_MIN_MM2 = 450_000;

function describeChoice(
  plan: PlanScene,
  call: PlanToolCall,
  after: PlanScene,
  before: VastuReport,
  report: VastuReport,
  units: SimpleUnits,
  stepSummary: string,
): Pick<
  VastuChoice,
  'moves' | 'rule_changes' | 'area_changes' | 'tradeoffs' | 'vastu_line' | 'area_change_mm2'
> {
  const name = (id: string) => {
    const r = plan.rooms.find((x) => x.id === id);
    return r ? roomWords(r) : 'a room';
  };
  const moves =
    call.name === 'swap_rooms'
      ? `${cap(name(call.args.a))} and ${name(call.args.b)} change places.`
      : stepSummary;
  const rule_changes: VastuRuleChange[] = [];
  for (const r1 of report.results) {
    const r0 = before.results.find((x) => x.rule_id === r1.rule_id);
    if (!r0 || r0.status === r1.status) continue;
    rule_changes.push({
      rule_id: r1.rule_id,
      element: r1.element,
      before: r0.status,
      after: r1.status,
      text: `${cap(elementWords(r1.element))}: ${VASTU_STATUS_LABEL[r1.status]}, was ${VASTU_STATUS_LABEL[r0.status]}.`,
    });
  }
  const a0 = roomAreasByName(plan);
  const a1 = roomAreasByName(after);
  const area_changes: VastuAreaChange[] = [];
  let total = 0;
  for (const room of plan.rooms) {
    const key = `${room.name}|${room.type}`;
    if (area_changes.some((x) => `${x.name}` === room.name)) continue;
    const b = a0.get(key) ?? 0;
    const f = a1.get(key) ?? 0;
    total += Math.abs(f - b);
    if (Math.abs(f - b) >= AREA_MIN_MM2)
      area_changes.push({ name: room.name, before_mm2: b, after_mm2: f });
  }
  const tradeoffs = area_changes.map((x) => {
    const d = x.after_mm2 - x.before_mm2;
    const r = plan.rooms.find((y) => y.name === x.name);
    const who = r ? roomWords(r) : x.name;
    return `${cap(who)} gets ${areaText(Math.abs(d), units)} ${d < 0 ? 'smaller' : 'larger'}.`;
  });
  return {
    moves: moves.slice(0, 300),
    rule_changes,
    area_changes,
    tradeoffs: tradeoffs.slice(0, 20),
    vastu_line: vastuLine(before.label, report.label),
    area_change_mm2: total,
  };
}

// ---------------------------------------------------------------------------------------------
// No help: the reasons, one per rule, from BF-192's reason codes

function reasonWords(f: Failure): string {
  switch (f.stage) {
    case 'lock':
      return f.detail.startsWith('you asked')
        ? f.detail
        : 'a move there would change something you asked to keep';
    case 'hard_check': {
      const id = /\b([A-Z]{2,}(?:-[A-Z0-9]+)+)\b/.exec(f.detail)?.[1];
      return id
        ? `a move there ${hardCheckReasonWords(id)}`
        : 'a move there would add an Important issue';
    }
    case 'measured_length':
      return 'a move there would change a length you gave or that was measured on site';
    case 'geometry':
    case 'reference':
    case 'schema':
      return 'there is no space for it there without making another room too small';
    case 'size':
      return 'the room there is too small for it';
    case 'no_gain':
      return 'the moves Tatva tried did not match more of your preferences';
    case 'no_partner':
      return f.detail;
  }
}

/** Priority of the reasons when one rule failed in several ways: the person's own choices first. */
const STAGE_RANK: Record<Failure['stage'], number> = {
  lock: 0,
  measured_length: 1,
  hard_check: 2,
  geometry: 3,
  reference: 3,
  schema: 3,
  size: 4,
  no_partner: 5,
  no_gain: 6,
};

function noHelpReasons(rules: readonly VastuRuleResult[], failures: readonly Failure[]): string[] {
  const out: string[] = [];
  for (const r of rules) {
    const mine = failures
      .filter((f) => f.rule_id === r.rule_id)
      .sort((a, b) => STAGE_RANK[a.stage] - STAGE_RANK[b.stage]);
    const f = mine[0];
    const why = f ? reasonWords(f) : 'Tatva found no move to try';
    out.push(`${vastuWantedWords(r.element, r.direction ?? [])}: ${why}.`);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------

/**
 * One Vastu change for the plan, or why there is none. Never changes `plan`: the caller applies
 * the chosen commands as one undo step.
 */
export function improveVastu(
  plan: PlanScene,
  requirements: VastuRequirements,
  args: ImproveVastuArgs,
  opts: ImproveVastuOptions = {},
): ImproveVastuResult {
  const now = opts.now ?? (() => Date.now());
  const started = now();
  const budget = opts.budget_ms ?? VASTU_IMPROVE_BUDGET_MS;
  const max = Math.max(0, Math.min(opts.max_candidates ?? VASTU_IMPROVE_MAX_CANDIDATES, 500));
  const units = opts.units ?? simpleUnits(plan.display_units);
  const locks = opts.locks ?? [];
  const over = () => now() - started > budget;
  const budgetError = (): ImproveVastuResult => ({
    kind: 'error',
    reason: 'budget',
    text: VASTU_EDIT_COPY.error,
  });

  const ask = vastuEditQuestion(plan, requirements);
  if (ask) return ask;
  for (const id of args.keep ?? [])
    if (!locks.some((l) => l.id === id))
      return { kind: 'error', reason: 'unknown_lock', text: 'Tatva is not keeping that.' };

  let scopeRoom: string | null = null;
  if (args.scope !== 'plan') {
    const r = resolveRoomRef(plan, args.scope, opts.selection ?? [], {
      level_id: opts.level_id ?? null,
    });
    if (!r.ok)
      return r.kind === 'question'
        ? { kind: 'question', reason: 'ambiguous', text: r.question, options: r.options }
        : { kind: 'error', reason: 'unknown_room', text: r.message };
    scopeRoom = r.room_id;
  }

  const before = evaluateVastu(plan, requirements);
  if (before.north === null) return noDirectionQuestion();
  const evaluated = before.results.filter(
    (r) => r.status !== 'not_evaluated' && r.status !== 'not_applicable',
  );
  if (!before.results.length || !evaluated.length)
    return { kind: 'no_help', text: VASTU_EDIT_COPY.no_rules, reasons: [], tried: 0 };
  const inScope = scopeRoom
    ? evaluated.filter((r) => r.rooms.some((x) => x.id === scopeRoom))
    : evaluated;
  if (scopeRoom && !inScope.length) {
    const room = plan.rooms.find((x) => x.id === scopeRoom)!;
    return {
      kind: 'no_help',
      text: VASTU_EDIT_COPY.room_no_rule.replace('{room}', roomWords(room)),
      reasons: [],
      tried: 0,
    };
  }
  const failing = inScope.filter(
    (r) =>
      (r.status === 'does_not_match' || r.status === 'partly_matches') &&
      (r.direction?.length ?? 0) > 0,
  );
  if (!failing.length)
    return { kind: 'no_help', text: VASTU_EDIT_COPY.already, reasons: [], tried: 0 };

  const scopedIds = new Set(failing.map((r) => r.rule_id));
  const score0 = vastuMatchScore(before.results);
  const scoped0 = vastuMatchScore(before.results, scopedIds);
  const failures: Failure[] = [];
  const candidates = candidatesFor(
    plan,
    before,
    failing,
    lockedRooms(locks),
    scopeRoom,
    max,
    failures,
  );

  // Pass 1 (cheap): the commands on a copy and the Vastu match; only a gain goes on.
  type Scored = Candidate & {
    commands: PlanCommand[];
    after: PlanScene;
    report: VastuReport;
    gain: number;
    summary: string;
  };
  const scored: Scored[] = [];
  const seen = new Set<string>();
  for (const c of candidates) {
    if (over()) return budgetError();
    let commands: PlanCommand[];
    let summary = '';
    if (c.call.name === 'swap_rooms') {
      commands = [{ type: 'swap_rooms', a: c.call.args.a, b: c.call.args.b }];
    } else if (c.call.name === 'move_room') {
      const r = roomOpCommands(c.call, plan, '', {
        locks,
        units,
        selection: opts.selection ?? [],
        level_id: opts.level_id ?? null,
      });
      if (!r.ok) {
        failures.push({
          rule_id: c.rule.rule_id,
          stage: r.reason_kind === 'lock' ? 'lock' : 'geometry',
          detail: r.detail,
        });
        continue;
      }
      commands = r.commands;
      summary = r.summary;
      // BF-071's move may itself be a swap: the same partners only (D-BF-1943).
      const swap = commands.length === 1 && commands[0]!.type === 'swap_rooms' ? commands[0] : null;
      if (swap?.type === 'swap_rooms') {
        const other = plan.rooms.find((x) => x.id === (swap.a === c.room ? swap.b : swap.a));
        if (other && !swapPartnerOk(other)) {
          failures.push({ rule_id: c.rule.rule_id, stage: 'no_partner', detail: NO_PARTNER });
          continue;
        }
      }
    } else continue;
    // A swap of a with b is the same change as b with a (a `move_room` may be a swap too).
    const only = commands.length === 1 ? commands[0]! : null;
    const key =
      only?.type === 'swap_rooms'
        ? `swap:${[only.a, only.b].sort().join(',')}`
        : JSON.stringify(commands);
    if (seen.has(key)) continue;
    seen.add(key);
    let after: PlanScene;
    try {
      after = applyPlanCommands(plan, commands);
    } catch {
      failures.push({ rule_id: c.rule.rule_id, stage: 'geometry', detail: '' });
      continue;
    }
    if (c.call.name === 'swap_rooms' && swapTooSmall(plan, after, [c.call.args.a, c.call.args.b])) {
      failures.push({ rule_id: c.rule.rule_id, stage: 'size', detail: '' });
      continue;
    }
    const report = evaluateVastu(after, requirements);
    const gain = vastuMatchScore(report.results) - score0;
    const scopedGain = vastuMatchScore(report.results, scopedIds) - scoped0;
    if (!(gain > 1e-9) || !(scopedGain > 1e-9)) {
      failures.push({ rule_id: c.rule.rule_id, stage: 'no_gain', detail: '' });
      continue;
    }
    scored.push({ ...c, commands, after, report, gain, summary });
  }

  // Pass 2: the full order, best first, until three choices pass.
  const described = scored.map((s) => ({
    s,
    d: describeChoice(plan, s.call, s.after, before, s.report, units, s.summary),
  }));
  described.sort(
    (a, b) =>
      b.s.gain - a.s.gain || a.d.area_change_mm2 - b.d.area_change_mm2 || a.s.order - b.s.order,
  );
  const choices: VastuChoice[] = [];
  for (const { s, d } of described) {
    if (choices.length >= VASTU_IMPROVE_CHOICES) break;
    if (over()) return budgetError();
    const step = checkToolStep(s.call, plan, '', {
      locks,
      units,
      selection: opts.selection ?? [],
      level_id: opts.level_id ?? null,
      confirm_measured: false,
    });
    if (!step.ok) {
      failures.push({ rule_id: s.rule.rule_id, stage: step.stage, detail: step.detail });
      continue;
    }
    if (JSON.stringify(step.commands) !== JSON.stringify(s.commands)) {
      // The checked commands differ from the scored ones (should not happen): score them again.
      const report = evaluateVastu(step.after, requirements);
      if (!(vastuMatchScore(report.results) - score0 > 1e-9)) continue;
    }
    choices.push({
      call: s.call,
      commands: step.commands,
      after: step.after,
      report: s.report,
      gain: s.gain,
      ...d,
      rooms: [...new Set(step.rooms)],
    });
  }
  if (!choices.length)
    return {
      kind: 'no_help',
      text: VASTU_EDIT_COPY.no_help,
      reasons: noHelpReasons(failing, failures),
      tried: candidates.length,
    };
  const want = Math.round(args.choice ?? 1) - 1;
  const index = Math.max(0, Math.min(choices.length - 1, want));
  return {
    kind: 'proposal',
    before,
    choices,
    index,
    tried: candidates.length,
    elapsed_ms: now() - started,
  };
}

/** A swap that puts a room type into a room below that type's minimum size (the checks' own
 * table) when it was not below it before. */
function swapTooSmall(before: PlanScene, after: PlanScene, ids: readonly string[]): boolean {
  const small = (plan: PlanScene, id: string, as: PlanScene['rooms'][number]) => {
    const room = plan.rooms.find((r) => r.id === id);
    if (!room) return true;
    const g = analysePlan(plan, room.level_id).rooms.find((x) => x.room.id === id);
    if (!g) return true;
    const min = roomMinimum(plan, as);
    return g.net_area_mm2 < min.min_area_mm2 || g.least_width_mm < min.min_width_mm;
  };
  const [a, b] = ids as [string, string];
  for (const [id, other] of [
    [a, b],
    [b, a],
  ] as const) {
    const now = after.rooms.find((r) => r.id === id);
    const was = before.rooms.find((r) => r.id === other);
    if (!now || !was) return true;
    if (small(after, id, now) && !small(before, other, was)) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------------------------
// Explanations ("check the kitchen placement", "is my home 100% Vastu?")

/** The Vastu line for one room, or null when no active rule reads it (the selected-room card). */
export function vastuRoomLine(
  plan: PlanScene,
  roomId: string,
  requirements: VastuRequirements,
): string | null {
  if (requirements.vastu_mode !== 'follow' && requirements.vastu_mode !== 'practical') return null;
  const report = evaluateVastu(plan, requirements);
  const r = report.results.find((x) => x.rooms.some((y) => y.id === roomId));
  if (!r) return null;
  if (r.status === 'not_evaluated') return `Vastu: ${r.text}`;
  return `Vastu: ${VASTU_STATUS_LABEL[r.status]}. ${r.text}`;
}

/**
 * "Check the master bedroom placement": the room's Vastu from the report, from Tatva's rule table,
 * with no change. `roomId` null explains the whole plan (the certainty answer).
 */
export function vastuExplanation(
  plan: PlanScene,
  requirements: VastuRequirements,
  roomId: string | null,
  certainty = false,
): { text: string; sources: string[] } {
  const head = certainty ? `${VASTU_EDIT_COPY.certainty} ` : '';
  if (requirements.vastu_mode !== 'follow' && requirements.vastu_mode !== 'practical')
    return { text: `${head}${VASTU_EDIT_COPY.mode_off}`, sources: [] };
  const report = evaluateVastu(plan, requirements);
  if (report.north === null) return { text: `${head}${VASTU_NO_DIRECTION_TEXT}`, sources: [] };
  const rows = roomId
    ? report.results.filter((r) => r.rooms.some((x) => x.id === roomId))
    : report.results;
  if (roomId && !rows.length) {
    const room = plan.rooms.find((x) => x.id === roomId);
    const words = room ? roomWords(room) : 'that room';
    return {
      text: `${VASTU_EDIT_COPY.rule_table}: ${VASTU_EDIT_COPY.room_no_rule.replace('{room}', words)}`,
      sources: [],
    };
  }
  // BF-195 (D-BF-1956): the whole plan lists the rules that could be read and counts the rest, so
  // the answer stays short with the option A rules on; a room lists every rule about it.
  const shown = roomId ? rows : rows.filter((r) => r.status !== 'not_evaluated');
  const hidden = rows.length - shown.length;
  const lines = shown.map((r) =>
    r.status === 'not_evaluated'
      ? `${cap(elementWords(r.element))}: ${r.text}`
      : `${cap(elementWords(r.element))}: ${VASTU_STATUS_LABEL[r.status]}. ${r.text}`,
  );
  if (hidden > 0) lines.push(VASTU_EDIT_COPY.not_checked.replace('{n}', String(hidden)));
  const label = roomId ? '' : ` Plan: ${vastuResultWords(report.label)}.`;
  const assumed = report.assumed && report.assumed_text ? ` ${report.assumed_text}` : '';
  return {
    text: `${head}${VASTU_EDIT_COPY.rule_table}:${label} ${lines.join(' ')}${assumed}`
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 2_000),
    // The answer's sources hold at most 10 ids (`InterpretResult`).
    sources: shown.map((r) => r.rule_id).slice(0, 10),
  };
}

/**
 * BF-195 (D-BF-1955): the guarantee refusal for "is my home 100% Vastu?", with the Vastu check
 * run: Tatva never certifies a home, and says how the design matches the preferences chosen. At
 * most 300 characters (`InterpretResult` refusal message).
 */
export function vastuCertifyRefusalText(plan: PlanScene, requirements: VastuRequirements): string {
  let summary: string;
  if (requirements.vastu_mode !== 'follow' && requirements.vastu_mode !== 'practical')
    summary = VASTU_EDIT_COPY.mode_off;
  else {
    const report = evaluateVastu(plan, requirements);
    const of = report.counts.matches + report.counts.partly_matches + report.counts.does_not_match;
    if (report.north === null) summary = VASTU_NO_DIRECTION_TEXT;
    else if (of === 0) summary = VASTU_EDIT_COPY.certify_none;
    else
      summary = VASTU_EDIT_COPY.certify_summary
        .replace('{label}', report.label)
        .replace('{met}', String(report.counts.matches))
        .replace('{of}', String(of));
  }
  return `${VASTU_EDIT_COPY.certify_never} ${summary}`.replace(/\s+/g, ' ').trim().slice(0, 300);
}
