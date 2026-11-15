import type {
  Lock,
  PlanAreaChange,
  PlanAssistantProposal,
  PlanAssistantTurnResult,
  PlanFinding,
  PlanMeasuredLengthChange,
  PlanProposalBlockedReason,
  PlanScene,
} from '@tatva/contracts';
import { analysePlan, type PlanAnalysis, simplify, wallGeoms } from './analyse';
import type { PlanCommand } from './commands';
import { areaText, feetInches, metres, type SimpleUnits, simpleUnits } from './display-units';
import { engineFindings, isHardFinding } from './hard-checks';
import { EDIT_EXAMPLES, parsePlanEdit, previewCommands } from './language';
import { checkLocks, describeLock, plotLockBreaches } from './locks';
import { trustChanged } from './tools';
import { validatePlan } from './validate';

/**
 * DS-045 proposal card (sub-tasks 7, 10 and 13; D-DS-263). The same preview for both readers: the
 * commands run on a copy of the plan, the checks run before and after, and the card lists the
 * engine's area lines, each room's area before and after, the checks that appear and disappear,
 * and the rooms touched. A change that adds an error-severity check is shown with Apply off and
 * the reason. A change the engine refuses, or one that would change a trust field, is not a
 * proposal. Nothing here applies a change: the editor does, through its undo history.
 */

const findingKey = (f: PlanFinding) =>
  `${f.rule_id}|${[...f.element_ids].sort().join(',')}|${f.level_id ?? ''}`;

const m2 = (mm2: number) => Math.round(mm2 / 100_000) / 10;

export type ProposalBuild =
  | { ok: true; proposal: PlanAssistantProposal; after: PlanScene }
  | { ok: false; kind: 'would_break_check' | 'trust_field'; error: string };

/**
 * BF-071 options (spec `07` section 5; D-BF-0713). Without them `buildProposal` behaves as before
 * for the PS-1 reader, plus `tradeoffs` and an empty `locks_checked`.
 */
export interface ProposalOptions {
  /** Active locks: their labels are listed, and a change that breaks one is blocked (`lock`). */
  locks?: readonly Lock[];
  /** The person's units for trade-off sentences (default: the plan's display units). */
  units?: SimpleUnits;
  /** Rooms the person named: trade-offs list what ELSE changes. */
  primary_rooms?: readonly string[];
  /** Also block on any new hard finding (BF-042 class), not only on a new error. */
  block_hard?: boolean;
  /** Block a change that moves a length the person gave or that was measured on site
   * (`measured_length`), unless `confirm_measured` (BF-073 builds the confirm control). */
  check_measured?: boolean;
  confirm_measured?: boolean;
}

/** Square millimetres in one square foot (for "about 20 sq ft smaller"). */
const MM2_PER_SQ_FT = 92_903.04;

function bbox(an: PlanAnalysis, id: string): { w: number; d: number; rect: boolean } | null {
  const g = an.rooms.find((r) => r.room.id === id);
  if (!g?.polygon) return null;
  const xs = g.polygon.map((p) => p.x);
  const ys = g.polygon.map((p) => p.y);
  return {
    w: Math.max(...xs) - Math.min(...xs),
    d: Math.max(...ys) - Math.min(...ys),
    rect: simplify(g.polygon).length === 4,
  };
}

/** Each floor's analysis, once. */
function analyses(plan: PlanScene): Map<string, PlanAnalysis> {
  return new Map(plan.levels.map((l) => [l.id, analysePlan(plan, l.id)]));
}

/**
 * BF-071: what else moves, as plain sentences in the person's units (spec `07` section 5): a room
 * that becomes narrower or wider (east to west) or shallower or deeper (north to south) by at
 * least an inch (or 50 mm), an outline that is not a rectangle that becomes smaller or larger by
 * at least a square foot, and a room that is removed. The change's own room is left out.
 */
export function proposalTradeoffs(
  before: PlanScene,
  after: PlanScene,
  units: SimpleUnits,
  primary: readonly string[] = [],
): string[] {
  const len = (mm: number) => (units === 'metric' ? metres(mm) : feetInches(mm));
  const step = units === 'metric' ? 50 : 25.4;
  const a0 = analyses(before);
  const a1 = analyses(after);
  const out: string[] = [];
  for (const r1 of after.rooms) {
    if (primary.includes(r1.id)) continue;
    const r0 = before.rooms.find((r) => r.id === r1.id);
    const an1 = a1.get(r1.level_id);
    if (!an1) continue;
    // A new room is the change itself (the summary says so), not a trade-off.
    if (!r0) continue;
    const an0 = a0.get(r0.level_id);
    if (!an0) continue;
    const s0 = bbox(an0, r0.id);
    const s1 = bbox(an1, r1.id);
    if (!s0 || !s1) continue;
    const name = r1.name;
    if (s0.rect && s1.rect) {
      const dw = s1.w - s0.w;
      const dd = s1.d - s0.d;
      if (Math.abs(dw) >= step)
        out.push(`${name} becomes ${len(Math.abs(dw))} ${dw < 0 ? 'narrower' : 'wider'}.`);
      if (Math.abs(dd) >= step)
        out.push(`${name} becomes ${len(Math.abs(dd))} ${dd < 0 ? 'shallower' : 'deeper'}.`);
      continue;
    }
    const g0 = an0.rooms.find((g) => g.room.id === r0.id)!;
    const g1 = an1.rooms.find((g) => g.room.id === r1.id)!;
    const da = g1.net_area_mm2 - g0.net_area_mm2;
    if (Math.abs(da) >= MM2_PER_SQ_FT)
      out.push(
        `${name} becomes about ${areaText(Math.abs(da), units)} ${da < 0 ? 'smaller' : 'larger'}.`,
      );
  }
  for (const r0 of before.rooms)
    if (!primary.includes(r0.id) && !after.rooms.some((r) => r.id === r0.id))
      out.push(`${r0.name} is removed.`);
  return out.slice(0, 20).map((t) => t.slice(0, 200));
}

const MEASURED: readonly PlanMeasuredLengthChange['source'][] = ['user', 'site_verified'];

/** BF-071: walls whose length the person gave (`user`) or that were measured on site, which the
 * change removes or makes longer or shorter by more than 1 mm. */
export function measuredLengthChanges(
  before: PlanScene,
  after: PlanScene,
): PlanMeasuredLengthChange[] {
  const g0 = wallGeoms(before);
  const g1 = wallGeoms(after);
  const out: PlanMeasuredLengthChange[] = [];
  for (const w of before.walls) {
    const source = w.length.source;
    if (!(MEASURED as readonly string[]).includes(source)) continue;
    const l0 = g0.get(w.id)?.length_mm;
    if (l0 === undefined) continue;
    const l1 = after.walls.some((x) => x.id === w.id) ? g1.get(w.id)?.length_mm : undefined;
    if (l1 !== undefined && Math.abs(l1 - l0) <= 1) continue;
    out.push({
      wall_id: w.id,
      source: source as PlanMeasuredLengthChange['source'],
      before_mm: Math.round(l0),
      after_mm: l1 === undefined ? null : Math.round(l1),
    });
  }
  return out.slice(0, 40);
}

export function buildProposal(
  plan: PlanScene,
  commands: readonly PlanCommand[],
  summary: string,
  before: readonly PlanFinding[] = validatePlan(plan),
  opts: ProposalOptions = {},
): ProposalBuild {
  const pv = previewCommands(plan, [...commands]);
  if (!pv.ok || !pv.after)
    return {
      ok: false,
      kind: 'would_break_check',
      error: pv.error ?? 'That change could not be made.',
    };
  const after = pv.after;
  if (trustChanged(plan, after))
    return {
      ok: false,
      kind: 'trust_field',
      error: 'That change would alter where a measurement came from or a review.',
    };
  const found = validatePlan(after);
  const had = new Set(before.map(findingKey));
  const has = new Set(found.map(findingKey));
  const findings_added = found.filter((f) => !had.has(findingKey(f)));
  const findings_removed = before.filter((f) => !has.has(findingKey(f)));
  const a0 = analysePlan(plan);
  const a1 = analysePlan(after);
  const area_changes: PlanAreaChange[] = [];
  const touched = new Set<string>();
  for (const g1 of a1.rooms) {
    const g0 = a0.rooms.find((r) => r.room.id === g1.room.id);
    const b = g0?.polygon ? m2(g0.area_mm2) : 0;
    const a = g1.polygon ? m2(g1.area_mm2) : 0;
    if (b !== a)
      area_changes.push({ room_id: g1.room.id, name: g1.room.name, before_m2: b, after_m2: a });
    if (b !== a || g0?.room.name !== g1.room.name || g0?.room.type !== g1.room.type)
      touched.add(g1.room.id);
  }
  for (const c of commands) {
    const ids = [
      'id' in c ? c.id : undefined,
      'a' in c && typeof c.a === 'string' ? c.a : undefined,
      'b' in c && typeof c.b === 'string' ? c.b : undefined,
    ];
    for (const id of ids)
      if (typeof id === 'string' && plan.rooms.some((r) => r.id === id)) touched.add(id);
  }
  for (const o of a1.openings)
    if (!plan.openings.some((x) => x.id === o.opening.id))
      for (const s of o.sides) if (s) touched.add(s);
  const units = opts.units ?? simpleUnits(plan.display_units);
  const locks = opts.locks ?? [];
  // BF-071 (D-BF-0713): why Apply is off, first match wins: a lock, a new Important issue, a
  // measured length moved without the person confirming it.
  let blocked: { reason: PlanProposalBlockedReason; text: string } | null = null;
  const breaches = locks.length
    ? [...plotLockBreaches(commands, locks), ...checkLocks(plan, after, locks)]
    : [];
  if (breaches.length) blocked = { reason: 'lock', text: breaches[0]!.message };
  const error = findings_added.find((f) => f.severity === 'error');
  if (!blocked && error)
    blocked = {
      reason: 'new_important_issue',
      text: `This change would add a problem the checks treat as an error: ${error.message.replace(/\.$/, '')}. Discard it or ask for a different change.`,
    };
  if (!blocked && opts.block_hard) {
    const had = new Set([...before, ...engineFindings(plan)].filter(isHardFinding).map(findingKey));
    const hard = [...found, ...engineFindings(after)].find(
      (f) => isHardFinding(f) && !had.has(findingKey(f)),
    );
    if (hard)
      blocked = {
        reason: 'new_important_issue',
        text: `This would add an Important issue: ${hard.message.replace(/\.$/, '')}. Discard it or ask for a different change.`,
      };
  }
  let measured: PlanMeasuredLengthChange[] = [];
  if (!blocked && opts.check_measured && !opts.confirm_measured) {
    measured = measuredLengthChanges(plan, after);
    const m = measured[0];
    if (m) {
      const len = units === 'metric' ? metres(m.before_mm) : feetInches(m.before_mm);
      blocked = {
        reason: 'measured_length',
        text:
          m.source === 'site_verified'
            ? `This would change the ${len} wall length measured on site. Confirm to go ahead.`
            : `This would change the ${len} wall length you gave. Confirm to go ahead.`,
      };
    }
  }
  return {
    ok: true,
    after,
    proposal: {
      summary: summary.slice(0, 300),
      commands: commands.map((c) => ({ ...c })),
      lines: pv.lines.slice(0, 40),
      area_changes: area_changes.slice(0, 100),
      findings_added: findings_added.slice(0, 100),
      findings_removed: findings_removed.slice(0, 100),
      room_ids: [...touched].slice(0, 100),
      tradeoffs: proposalTradeoffs(plan, after, units, opts.primary_rooms ?? []),
      locks_checked: locks.map((l) => describeLock(l, plan).slice(0, 120)).slice(0, 20),
      ...(blocked
        ? {
            apply_blocked: blocked.text.slice(0, 300),
            blocked_reason: blocked.reason,
            ...(measured.length ? { measured_lengths: measured } : {}),
          }
        : {}),
    },
  };
}

/** The selected room when exactly one room is selected ("this room"). */
export function selectedRoom(plan: PlanScene, selection: readonly string[]): string | null {
  const rooms = selection.filter((id) => plan.rooms.some((r) => r.id === id));
  return rooms.length === 1 ? rooms[0]! : null;
}

/**
 * The PS-1 fixed reader in the turn's shape (sub-task 13): the switch is off, or the model failed.
 * Runs in the browser and on the server alike. When it cannot read the request it offers the
 * phrases it does read.
 */
export function grammarTurn(
  text: string,
  plan: PlanScene,
  selection: readonly string[] = [],
): Omit<PlanAssistantTurnResult, 'fallback_reason' | 'run_id'> {
  const parsed = parsePlanEdit(text, plan, selectedRoom(plan, selection));
  if (!parsed.ok)
    return {
      reader: 'grammar',
      reply: parsed.reason.slice(0, 600),
      proposal: null,
      examples: [...EDIT_EXAMPLES],
    };
  const built = buildProposal(plan, parsed.commands, parsed.summary);
  if (!built.ok)
    return {
      reader: 'grammar',
      reply: `${parsed.summary} That cannot be done: ${built.error}`.slice(0, 600),
      proposal: null,
    };
  return { reader: 'grammar', reply: parsed.summary.slice(0, 600), proposal: built.proposal };
}
