import {
  type Lock,
  LOCKS_MAX,
  type PlanAssistantProposal,
  type PlanFinding,
  type PlanScene,
  PlanToolCall,
} from '@tatva/contracts';
import { analysePlan, type PlanAnalysis } from './analyse';
import { isQuoteOf } from './brief-draft';
import { applyPlanCommands, type PlanCommand } from './commands';
import type { SimpleUnits } from './display-units';
import { PlanCommandError } from './errors';
import { engineFindings, isHardFinding } from './hard-checks';
import {
  checkLocks,
  describeLock,
  lockFromRef,
  type LockChange,
  nextLockId,
  plotLockBreaches,
  removeLockQuestion,
  wholeLock,
} from './locks';
import { buildProposal } from './proposal';
import type { RefOption } from './refs';
import type { CatalogueFurnitureEntry } from './furniture/catalogue';
import type { PlacementConfig } from './furniture/placement';
import { furnitureToolCommands, isFurnitureCall } from './furniture/tool-ops';
import { isRoomOpCall, roomOpCommands, roomsBelowMinimum } from './room-ops';
import {
  PART_PROPOSAL_ELSEWHERE,
  planToolCommands,
  type PlanToolNumber,
  type PlanToolRefusal,
  trustChanged,
} from './tools';
import { buildableEnvelope } from './site';
import { validatePlan } from './validate';
import { pointInPolygon, type Point } from '../geometry';
import type { VastuRequirements } from './vastu/evaluate';
import { improveVastu, type VastuChoice } from './vastu/improve';
import { vastuSettingsFromBrief } from './vastu/rules';

/**
 * BF-070 (D-BF-0702; REVIEW): one tool call to a design step, `{ commands, lock_changes }`. The
 * plan tools go through `planToolCommands` unchanged (no lock changes); `add_lock` and
 * `remove_lock` give lock changes and never a plan command. A room reference that fits more than
 * one room is refused as `ambiguous` with the question to ask (spec `08` rule 2), never a guess.
 * `remove_lock` is always a proposal whose summary is the question "Stop keeping the Pooja room?":
 * it needs Apply, like every change. The locks are then checked by `runDesign`.
 */

export interface PlanToolStepOptions {
  an?: PlanAnalysis;
  /** The locks active now. */
  locks?: readonly Lock[];
  selection?: readonly string[];
  level_id?: string | null;
  /** The new lock's id (default: the next free `lock-n`). */
  lock_id?: string;
  /** The new lock's time, ISO UTC (default: now). */
  now?: string;
  /** BF-071: the person's units for the room tools' sentences (default: the plan's). */
  units?: SimpleUnits;
  /**
   * BF-194: the Vastu settings, north and facing `improve_vastu` reads (default: the plan's
   * brief, with no north beyond the plan's own).
   */
  vastu?: VastuRequirements | null;
  /** BF-194: the Vastu search's time budget in milliseconds (default `VASTU_IMPROVE_BUDGET_MS`). */
  vastu_budget_ms?: number;
  /**
   * BF-092 / DS-035: the catalogue variants the screen read, for `place_furniture` with a
   * `catalogue_id` and `furnish_room` with real products (default: none, so generic only).
   */
  catalogue?: readonly CatalogueFurnitureEntry[];
  /** IE-M1c/d/e: the placement rules the server switched on (default: all off). */
  placement?: PlacementConfig;
}

/** BF-194: what an `improve_vastu` step found, for the preview (the chosen change and how many
 * others there are). */
export interface VastuStepInfo {
  choice: VastuChoice;
  /** 1-based number of the choice shown, and how many there are (at most three). */
  index: number;
  count: number;
  tried: number;
  elapsed_ms: number;
}

/** BF-194: the search ran out of time or failed; the plan is unchanged (spec section 14). */
export class VastuSearchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VastuSearchError';
  }
}

export type PlanToolStepResult =
  | {
      ok: true;
      commands: PlanCommand[];
      lock_changes: LockChange[];
      numbers: PlanToolNumber[];
      rooms: string[];
      summary: string;
      /** BF-194: set for `improve_vastu`. */
      vastu?: VastuStepInfo;
      /** BF-091: the furniture preview's piece lines (section 8). */
      pieces?: string[];
    }
  | {
      ok: false;
      reason_kind: PlanToolRefusal;
      detail: string;
      /** For `ambiguous`: the question and the rooms to pick from. */
      question?: { text: string; options: RefOption[] };
      /** BF-091: for furniture that does not fit, the "Could not fit" lines. */
      pieces?: string[];
    };

/** BF-194: the settings `improve_vastu` reads when the caller gives none (the plan's brief). */
function vastuOf(plan: PlanScene, given: VastuRequirements | null | undefined): VastuRequirements {
  if (given) return given;
  return { ...vastuSettingsFromBrief(plan.brief), facing: plan.facing ?? null };
}

function improveStep(
  call: Extract<PlanToolCall, { name: 'improve_vastu' }>,
  plan: PlanScene,
  said: string,
  opts: PlanToolStepOptions,
): PlanToolStepResult {
  if (!isQuoteOf(said, call.args.quote))
    return { ok: false, reason_kind: 'ungrounded', detail: 'those words are not in the request' };
  const r = improveVastu(
    plan,
    vastuOf(plan, opts.vastu),
    {
      scope: call.args.scope,
      ...(call.args.keep ? { keep: call.args.keep } : {}),
      ...(call.args.choice ? { choice: call.args.choice } : {}),
    },
    {
      locks: opts.locks ?? [],
      selection: opts.selection ?? [],
      level_id: opts.level_id ?? null,
      ...(opts.units ? { units: opts.units } : {}),
      ...(opts.vastu_budget_ms ? { budget_ms: opts.vastu_budget_ms } : {}),
    },
  );
  switch (r.kind) {
    case 'proposal': {
      const choice = r.choices[r.index]!;
      return {
        ok: true,
        commands: choice.commands,
        lock_changes: [],
        numbers: [],
        rooms: choice.rooms,
        summary: choice.moves,
        vastu: {
          choice,
          index: r.index + 1,
          count: r.choices.length,
          tried: r.tried,
          elapsed_ms: r.elapsed_ms,
        },
      };
    }
    case 'question':
      return {
        ok: false,
        reason_kind: 'ambiguous',
        detail: r.text,
        question: { text: r.text, options: r.options },
      };
    case 'no_help':
      return {
        ok: false,
        reason_kind: 'no_space',
        detail: [r.text, ...r.reasons].join('\n').slice(0, 2_000),
      };
    case 'error':
      if (r.reason === 'budget') throw new VastuSearchError(r.text);
      return {
        ok: false,
        reason_kind: r.reason === 'unknown_room' ? 'unknown_room' : 'unsupported',
        detail: r.text,
      };
  }
}

export function planToolStep(
  call: PlanToolCall,
  plan: PlanScene,
  said: string,
  opts: PlanToolStepOptions = {},
): PlanToolStepResult {
  const locks = opts.locks ?? [];
  if (call.name === 'remove_lock') {
    const lock = locks.find((l) => l.id === call.args.lock_id);
    if (!lock)
      return { ok: false, reason_kind: 'unsupported', detail: 'Tatva is not keeping that.' };
    return {
      ok: true,
      commands: [],
      lock_changes: [{ op: 'remove', lock_id: lock.id }],
      numbers: [],
      rooms: lock.room_id && plan.rooms.some((r) => r.id === lock.room_id) ? [lock.room_id] : [],
      summary: removeLockQuestion(lock, plan),
    };
  }
  // AHS-P02.7: a model could name a part tool in a plan_edit step; it is never applied here.
  if (call.name === 'propose_part_spec' || call.name === 'propose_part_edit')
    return { ok: false, reason_kind: 'unsupported', detail: PART_PROPOSAL_ELSEWHERE };
  if (call.name === 'improve_vastu') return improveStep(call, plan, said, opts);
  if (isRoomOpCall(call)) {
    // BF-071 (D-BF-0710): the room tools resolve rooms through `resolveRoomRef` and place them
    // on a copy, skipping any candidate that breaks a lock.
    const r = roomOpCommands(call, plan, said, {
      selection: opts.selection ?? [],
      level_id: opts.level_id ?? null,
      locks,
      ...(opts.units ? { units: opts.units } : {}),
    });
    return r.ok ? { ...r, lock_changes: [] } : r;
  }
  if (isFurnitureCall(call)) {
    // BF-091 (D-BF-0911): pieces through `resolveFurnitureRef`, rooms through `resolveRoomRef`,
    // and the engine's placement; furniture never changes a lock.
    const r = furnitureToolCommands(call, plan, said, {
      selection: opts.selection ?? [],
      level_id: opts.level_id ?? null,
      ...(opts.units ? { units: opts.units } : {}),
      ...(opts.catalogue ? { catalogue: opts.catalogue } : {}),
      ...(opts.placement ? { placement: opts.placement } : {}),
    });
    return r.ok ? { ...r, lock_changes: [] } : r;
  }
  if (call.name !== 'add_lock') {
    const r = planToolCommands(call, plan, said, opts.an ?? analysePlan(plan));
    return r.ok ? { ...r, lock_changes: [] } : r;
  }

  const { what, size_only, quote } = call.args;
  if (!isQuoteOf(said, quote))
    return {
      ok: false,
      reason_kind: 'ungrounded',
      detail: 'the words to keep are not in the request',
    };
  const base = {
    id: opts.lock_id ?? nextLockId(locks),
    created_at: opts.now ?? new Date().toISOString(),
  };
  let lock: Lock;
  if (what === 'outer_walls' || what === 'plot') {
    lock = wholeLock(what, quote, base);
  } else {
    const made = lockFromRef(plan, what, quote, {
      ...base,
      size_only: size_only ?? false,
      selection: opts.selection ?? [],
      level_id: opts.level_id ?? null,
    });
    if (!made.ok)
      return made.kind === 'question'
        ? {
            ok: false,
            reason_kind: 'ambiguous',
            detail: made.question,
            question: { text: made.question, options: made.options },
          }
        : { ok: false, reason_kind: 'unknown_room', detail: made.message };
    lock = made.lock;
  }
  const same = locks.find(
    (l) => l.kind === lock.kind && (l.room_id ?? null) === (lock.room_id ?? null),
  );
  if (same)
    return {
      ok: true,
      commands: [],
      lock_changes: [],
      numbers: [],
      rooms: lock.room_id ? [lock.room_id] : [],
      summary: `Tatva is already keeping that (${describeLock(same, plan)}).`,
    };
  if (locks.length >= LOCKS_MAX)
    return {
      ok: false,
      reason_kind: 'unsupported',
      detail: `You can keep up to ${LOCKS_MAX} things at once. Stop keeping one first.`,
    };
  return {
    ok: true,
    commands: [],
    lock_changes: [{ op: 'add', lock }],
    numbers: [],
    rooms: lock.room_id ? [lock.room_id] : [],
    summary: `${describeLock(lock, plan)}.`,
  };
}

// ---------------------------------------------------------------------------------------------
// BF-071: the validation order (spec `08` section 5)

/** The step of the validation order that stopped a tool call. */
export type CheckStage =
  'schema' | 'reference' | 'lock' | 'geometry' | 'hard_check' | 'measured_length';

export interface CheckToolStepOptions extends PlanToolStepOptions {
  /** The person confirmed moving a length they gave or that was measured on site (BF-073). */
  confirm_measured?: boolean;
}

export type CheckToolStepResult =
  | {
      ok: true;
      commands: PlanCommand[];
      lock_changes: LockChange[];
      numbers: PlanToolNumber[];
      rooms: string[];
      summary: string;
      /** BF-091: the furniture preview's piece lines. */
      pieces?: string[];
      /** The plan after the step (the plan itself for a lock-only or requirement step). */
      after: PlanScene;
      /** The preview to show; null when the step has no plan command (a lock change). */
      proposal: PlanAssistantProposal | null;
      /** BF-194: set for `improve_vastu`. */
      vastu?: VastuStepInfo;
    }
  | {
      ok: false;
      stage: CheckStage;
      reason_kind: PlanToolRefusal;
      detail: string;
      question?: { text: string; options: RefOption[] };
      /** BF-091: for furniture that does not fit, the "Could not fit" lines. */
      pieces?: string[];
      /** For `lock`, `hard_check` and `measured_length`: the preview with Apply off and its
       * `blocked_reason`, so the screen can say what would change and why it cannot. */
      proposal?: PlanAssistantProposal;
    };

const findingKey = (f: PlanFinding) =>
  `${f.rule_id}|${[...f.element_ids].sort().join(',')}|${f.level_id ?? ''}`;

/** BF-071: tools whose first room is the change itself; for the others (adding a room or a
 * bathroom, opening the kitchen) a named room losing or gaining space is a trade-off. */
const SUBJECT_TOOLS: readonly PlanToolCall['name'][] = [
  'resize_room_by',
  'remove_room',
  'move_room',
  'set_room_finish',
  'improve_vastu',
];

const STAGE_OF: Partial<Record<PlanToolRefusal, CheckStage>> = {
  unknown_room: 'reference',
  ambiguous: 'reference',
  no_space: 'geometry',
  would_break_check: 'geometry',
  trust_field: 'geometry',
  lock: 'lock',
};

/**
 * BF-071 (D-BF-0713): one tool call through the validation order of spec `08` section 5, in one
 * function every tool uses. The first failing step stops the chain and names its reason:
 *
 * 1. schema (the closed tool list, strict shapes);
 * 2. references resolve to exactly one room (`resolveRoomRef`: a question, never a guess), and
 *    every number is quoted from the person's words;
 * 3. locks (`checkLocks`, `plotLockBreaches`) on a copy;
 * 4. geometry on the copy: the commands apply, no trust field changes (`trustChanged`), every room
 *    that was closed stays closed, nothing is built outside the plot's buildable area, and every
 *    room whose size changed stays at or above its minimum;
 * 5. hard checks (the BF-042 class: coverage and FAR, a door to every room, stairs);
 * 6. a length the person gave or that was measured on site is not moved unless they confirmed;
 * 7. soft checks are listed in the preview, never blocking; then the proposal.
 *
 * Nothing is applied: the caller applies `commands` (and `lock_changes`) as one undo step with
 * `runDesign`, or drops them. A step that partly applies is impossible.
 */
export function checkToolStep(
  call: unknown,
  plan: PlanScene,
  said: string,
  opts: CheckToolStepOptions = {},
): CheckToolStepResult {
  // 1. Schema.
  const parsed = PlanToolCall.safeParse(call);
  if (!parsed.success)
    return {
      ok: false,
      stage: 'schema',
      reason_kind: 'schema',
      detail: 'That change is not one Tatva can make.',
    };
  // 2. References and quoted numbers (the tool mapper resolves every room).
  const step = planToolStep(parsed.data, plan, said, opts);
  if (!step.ok)
    return {
      ok: false,
      stage: STAGE_OF[step.reason_kind] ?? 'schema',
      reason_kind: step.reason_kind,
      detail: step.detail,
      ...(step.question ? { question: step.question } : {}),
      ...(step.pieces ? { pieces: step.pieces } : {}),
    };
  if (!step.commands.length) return { ...step, after: plan, proposal: null };
  let after: PlanScene;
  try {
    after = applyPlanCommands(plan, step.commands);
  } catch (err) {
    if (err instanceof PlanCommandError) {
      // BF-198 (D-BF-1982): a size change far bigger than the plot breaks the walls on the way;
      // its true reason is that it does not fit, not the wall that broke first.
      const tooBig = beyondPlot(plan, step.commands);
      return {
        ok: false,
        stage: 'geometry',
        reason_kind: tooBig ? 'no_space' : 'would_break_check',
        detail: tooBig ?? err.message,
      };
    }
    throw err;
  }
  const locks = opts.locks ?? [];
  const before = validatePlan(plan);
  const preview = (extra: { block_hard?: boolean; check_measured?: boolean } = {}) => {
    const built = buildProposal(plan, step.commands, step.summary, before, {
      locks,
      ...(opts.units ? { units: opts.units } : {}),
      primary_rooms: SUBJECT_TOOLS.includes(parsed.data.name)
        ? step.rooms.slice(0, 1)
        : isRoomOpCall(parsed.data)
          ? []
          : step.rooms,
      confirm_measured: opts.confirm_measured ?? false,
      ...extra,
    });
    if (!built.ok) return undefined;
    return step.vastu ? withVastu(built.proposal, step.vastu) : built.proposal;
  };
  // 3. Locks.
  const breaches = locks.length
    ? [...plotLockBreaches(step.commands, locks), ...checkLocks(plan, after, locks)]
    : [];
  if (breaches.length) {
    const proposal = preview();
    return {
      ok: false,
      stage: 'lock',
      reason_kind: 'lock',
      detail: breaches[0]!.message,
      ...(proposal ? { proposal } : {}),
    };
  }
  // 4. Geometry on the copy.
  if (trustChanged(plan, after))
    return {
      ok: false,
      stage: 'geometry',
      reason_kind: 'trust_field',
      detail: 'That change would alter where a measurement came from or a review.',
    };
  const geometry = geometryProblem(plan, after, before);
  if (geometry) {
    const tooBig = beyondPlot(plan, step.commands);
    return {
      ok: false,
      stage: 'geometry',
      reason_kind: tooBig ? 'no_space' : 'would_break_check',
      detail: tooBig ?? geometry,
    };
  }
  // 5. Hard checks.
  const had = new Set([...before, ...engineFindings(plan)].filter(isHardFinding).map(findingKey));
  const hard = [...validatePlan(after), ...engineFindings(after)].find(
    (f) => isHardFinding(f) && !had.has(findingKey(f)),
  );
  if (hard) {
    const proposal = preview({ block_hard: true });
    return {
      ok: false,
      stage: 'hard_check',
      reason_kind: 'would_break_check',
      detail: `This would add an Important issue: ${hard.message.replace(/\.$/, '')}.`.slice(
        0,
        300,
      ),
      ...(proposal ? { proposal } : {}),
    };
  }
  // 6. Measured lengths, then 7. the proposal (soft findings are listed, never blocking).
  const proposal = preview({ check_measured: true });
  if (!proposal)
    return {
      ok: false,
      stage: 'geometry',
      reason_kind: 'would_break_check',
      detail: 'That change could not be made.',
    };
  if (proposal.blocked_reason === 'measured_length')
    return {
      ok: false,
      stage: 'measured_length',
      reason_kind: 'trust_field',
      detail: proposal.apply_blocked ?? 'Confirm to go ahead.',
      proposal,
    };
  // BF-091: a furniture preview lists its pieces (section 8) instead of the room-size lines.
  if (step.pieces?.length) return { ...step, after, proposal: { ...proposal, lines: step.pieces } };
  return { ...step, after, proposal };
}

/**
 * BF-194: the Vastu lines in a proposal (spec requirement 8): the Vastu label before and after
 * and each changed rule first, then the engine's lines; the trade-offs are the room areas that
 * change, followed by name so a swap reads right.
 */
function withVastu(p: PlanAssistantProposal, v: VastuStepInfo): PlanAssistantProposal {
  const lines = [
    v.choice.vastu_line,
    ...v.choice.rule_changes.map((r) => r.text),
    ...p.lines,
  ].slice(0, 40);
  return {
    ...p,
    summary: v.choice.moves.slice(0, 300),
    lines: lines.map((l) => l.slice(0, 200)),
    tradeoffs: [...v.choice.tradeoffs, ...(p.tradeoffs ?? [])]
      .filter((t, i, a) => a.indexOf(t) === i)
      .slice(0, 20)
      .map((t) => t.slice(0, 200)),
  };
}

/** Corners closer than this to the allowed area's edge count as inside it. */
const BEYOND_SLACK_MM = 25;

/**
 * BF-198 (D-BF-1982, BF-170-R3): the true reason a room-size change cannot be made when it would
 * take the room past the plot (a plan without a site) or past the area the plot's rules allow
 * (a plan with a site), or null. Only for changes that move sides of one room
 * (`move_room_side`; east is +x and north is -y, as `moveRoomSideByCompass` reads them). It is
 * asked only after the change failed, so a change that applies keeps its preview and checks.
 */
export function beyondPlot(plan: PlanScene, commands: readonly PlanCommand[]): string | null {
  const sides = commands.filter(
    (c): c is Extract<PlanCommand, { type: 'move_room_side' }> => c.type === 'move_room_side',
  );
  if (!sides.length || sides.length !== commands.length) return null;
  const id = sides[0]!.id;
  if (sides.some((c) => c.id !== id)) return null;
  const room = plan.rooms.find((r) => r.id === id);
  if (!room) return null;
  const g = analysePlan(plan, room.level_id).rooms.find((r) => r.room.id === id);
  if (!g?.polygon) return null;
  const xs = g.polygon.map((p) => p.x);
  const ys = g.polygon.map((p) => p.y);
  const box = {
    x0: Math.min(...xs),
    x1: Math.max(...xs),
    y0: Math.min(...ys),
    y1: Math.max(...ys),
  };
  for (const c of sides) {
    if (c.side === 'east') box.x1 += c.delta_mm;
    else if (c.side === 'west') box.x0 -= c.delta_mm;
    else if (c.side === 'north') box.y0 -= c.delta_mm;
    else box.y1 += c.delta_mm;
  }
  if (box.x1 <= box.x0 || box.y1 <= box.y0) return null;
  let ring: Point[] | null = null;
  let where: string;
  if (plan.site) {
    const env = buildableEnvelope(plan.site);
    if (!env.ok) return null;
    ring = env.polygon;
    where = 'past the area the plot rules allow you to build on';
  } else if (plan.plot) {
    const W = plan.plot.width.value_mm;
    const D = plan.plot.depth.value_mm;
    ring = [
      { x: 0, y: 0 },
      { x: W, y: 0 },
      { x: W, y: D },
      { x: 0, y: D },
    ];
    where = 'past the edge of the plot';
  } else return null;
  const k = BEYOND_SLACK_MM;
  const corners: Point[] = [
    { x: box.x0 + k, y: box.y0 + k },
    { x: box.x1 - k, y: box.y0 + k },
    { x: box.x1 - k, y: box.y1 - k },
    { x: box.x0 + k, y: box.y1 - k },
  ];
  if (corners.every((p) => pointInPolygon(p, ring))) return null;
  return `That change does not fit: ${room.name} would reach ${where}. Try a smaller change.`;
}

/** Step 4's plain reason, or null: a closed room left open, a room removed by accident, building
 * outside the buildable area, or a changed room under its minimum size. */
function geometryProblem(
  plan: PlanScene,
  after: PlanScene,
  before: readonly PlanFinding[],
): string | null {
  for (const level of plan.levels) {
    if (!after.levels.some((l) => l.id === level.id)) continue;
    const a0 = analysePlan(plan, level.id);
    const a1 = analysePlan(after, level.id);
    for (const g1 of a1.rooms) {
      const g0 = a0.rooms.find((g) => g.room.id === g1.room.id);
      if ((g0 ? g0.polygon : true) && !g1.polygon)
        return `This would leave ${g1.room.name} without closed walls.`;
    }
  }
  const outside = (fs: readonly PlanFinding[]) =>
    new Set(fs.filter((f) => f.rule_id === 'PL-SITE-01' && f.severity !== 'info').map(findingKey));
  const was = outside(before);
  for (const k of outside(validatePlan(after)))
    if (!was.has(k)) return 'This would build outside the area the plot rules allow.';
  const small = roomsBelowMinimum(plan, after)[0];
  if (small) return `This would make ${small.name} smaller than the minimum size the checks use.`;
  return null;
}
