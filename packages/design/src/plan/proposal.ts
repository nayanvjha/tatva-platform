import type {
  PlanAreaChange,
  PlanAssistantProposal,
  PlanAssistantTurnResult,
  PlanFinding,
  PlanScene,
} from '@tatva/contracts';
import { analysePlan } from './analyse';
import type { PlanCommand } from './commands';
import { EDIT_EXAMPLES, parsePlanEdit, previewCommands } from './language';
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

export function buildProposal(
  plan: PlanScene,
  commands: readonly PlanCommand[],
  summary: string,
  before: readonly PlanFinding[] = validatePlan(plan),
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
  const error = findings_added.find((f) => f.severity === 'error');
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
      ...(error
        ? {
            apply_blocked:
              `This change would add a problem the checks treat as an error: ${error.message.replace(/\.$/, '')}. Discard it or ask for a different change.`.slice(
                0,
                300,
              ),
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
