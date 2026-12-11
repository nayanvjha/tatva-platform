import { stripPii } from '@tatva/ai';
import {
  PartParamName,
  PartProposalResult,
  type PartFinding,
  type PartModelStep,
  type PlanFurniture,
  type PlanScene,
} from '@tatva/contracts';
import {
  applyPartCommand,
  partChecks,
  partProposalFromStep,
  planCheckFindings,
  specHash,
} from '@tatva/design';
import { proposalCommand } from './plan-part-steps';

/**
 * AHS-P02.7 part B: the pure half of a Tatva AI part proposal (no database, no provider), so the
 * cases run by file with planted steps through the real `part_model` hook. The service
 * (`plan-part-ai.service.ts`) checks access, calls the model and stores the result.
 */

/** How long a proposal may be approved after it was made (ESTIMATE, doc 25; not measured). */
export const PART_PROPOSAL_TTL_MS = 30 * 60_000;

/** The fixed question when Tatva AI's answer was refused by the checks or did not come back. */
export const PART_PROPOSAL_UNAVAILABLE =
  'Tatva AI could not suggest a change this time. Try saying it another way, with the size you want.';

/** A one-line field: no line breaks and no quote markers, so plan text cannot leave its line. */
const line = (s: string, max: number) =>
  s
    .replace(/<<<|>>>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

/**
 * The person's words as Tatva AI reads them and as code checks quotes against them: PII removed
 * (phone numbers and email addresses) and the `<<<` `>>>` markers taken out, so the message cannot
 * close its own quote. Empty when nothing is left.
 */
export function partModelSaid(message: string): string {
  return stripPii(message)
    .text.replace(/<<<|>>>/g, ' ')
    .trim();
}

/**
 * The request text after the prompt row's template: the piece (id, name, family or none, part
 * ids), the params that may be named, then the member message between markers (the system text
 * says it is data, never instructions). The fake adapter reads the `Piece:` and `Parts:` lines.
 */
export function partModelUserText(piece: PlanFurniture, said: string): string {
  const spec = piece.part_spec;
  return [
    `Piece: ${piece.id}`,
    `Name: ${line(piece.item.label, 60)}`,
    `Parts: ${spec ? spec.family : 'none'}`,
    ...(spec ? [`Part ids: ${spec.parts.map((p) => p.id).join(', ')}`] : []),
    ...(spec
      ? [
          `Current params: ${Object.entries(spec.params)
            .map(([k, v]) => `${k} ${v}`)
            .join(', ')}`,
        ]
      : []),
    `Params you may name (lengths): ${PartParamName.options.join(', ')}`,
    'The member message is quoted between <<< and >>>.',
    '<<<',
    said,
    '>>>',
  ].join('\n');
}

export interface PartProposalInput {
  runId: string;
  planId: string;
  baseVersion: number;
  objectId: string;
  /** The checked step, or null when the run was refused or failed. */
  step: PartModelStep | null;
  plan: PlanScene;
  said: string;
  now: Date;
}

/**
 * One step to the answer the person gets. A refused or failed run is the fixed question; a tool
 * call for another piece than the one asked about is a question (`object_mismatch`), never a
 * proposal for that piece; everything else is `partProposalFromStep` (built on a copy, quotes
 * checked, out-of-range asked about, never clamped). A proposal carries the spec hash and expires
 * after `PART_PROPOSAL_TTL_MS`. The result is parsed against the contract before it is stored.
 */
export async function partProposalResult(input: PartProposalInput): Promise<PartProposalResult> {
  const { runId, step, plan, said } = input;
  const question = (
    reason: Extract<PartProposalResult, { kind: 'question' }>['reason'],
    text: string,
    rule: string | null = null,
  ): PartProposalResult =>
    PartProposalResult.parse({
      kind: 'question',
      run_id: runId,
      reason,
      question: text.slice(0, 200),
      rule: rule ? rule.slice(0, 40) : null,
    });
  if (!step) return question('unavailable', PART_PROPOSAL_UNAVAILABLE);

  const call = step.route === 'placement' ? undefined : step.tool_calls[0];
  if (
    call &&
    (call.name === 'propose_part_spec' || call.name === 'propose_part_edit') &&
    call.args.object_id !== input.objectId &&
    plan.furniture.some((f) => f.id === call.args.object_id)
  )
    return question(
      'object_mismatch',
      'Tatva AI suggested a change to another piece. Which piece do you mean?',
    );

  const out = partProposalFromStep(step, plan, said);
  if (out.kind === 'route')
    return PartProposalResult.parse({
      kind: 'route',
      run_id: runId,
      route: 'placement',
      text: out.text,
    });
  if (out.kind === 'question') return question(out.reason, out.question, out.rule);
  return PartProposalResult.parse({
    kind: 'proposal',
    proposal: {
      proposal_id: runId,
      plan_id: input.planId,
      base_version: input.baseVersion,
      object_id: out.object_id,
      spec: out.spec,
      spec_hash: await specHash(out.spec),
      diff: out.diff,
      missing: out.missing,
      expires_at: new Date(input.now.getTime() + PART_PROPOSAL_TTL_MS).toISOString(),
    },
    summary: out.summary,
  });
}

// ---------------------------------------------------------------------------------------------
// AHS-P02.8: the part checks on a proposal and the repair loop (doc 20 section 7)

/** At most this many automatic repairs per person turn, whatever the setting says. */
export const PART_REPAIRS_MAX = 2;

/** `ai.limits.part_model.repairs` (absent: 2), never above `PART_REPAIRS_MAX`; 0 turns repair off. */
export function repairCap(setting: number | undefined): number {
  if (setting === undefined || !Number.isInteger(setting)) return PART_REPAIRS_MAX;
  return Math.max(0, Math.min(PART_REPAIRS_MAX, setting));
}

/**
 * Why the loop stopped without a passing answer: the cap, the kill switch, the capability paused,
 * the budget (the quota or the month's envelope cannot cover another call), or a repair call that
 * came back with nothing.
 */
export type RepairStop = 'cap' | 'kill_switch' | 'paused' | 'budget' | 'unavailable';

/** What a repair can fix: a refused value (layer 1) or a new plan error on the piece (layer 3). */
export type RepairClass = 'spec' | 'plan';

export interface CheckedAnswer {
  /** The answer to show (a proposal carries its check report). */
  result: PartProposalResult;
  /** The findings a repair would be asked to fix, or null when there is nothing to repair. */
  repair: { class: RepairClass; findings: PartFinding[] } | null;
  /** Geometry-class errors (the compiler, a family or the executor): logged, never sent to Claude. */
  geometry: PartFinding[];
}

const QUESTION_WRAP = /^That would not work: |\s*What would you like instead\?$/g;

/**
 * One answer through the checks. A `validation_failed` question (a value refused by the part
 * rules, layer 1) is repairable as class `spec`. A proposal is checked on a copy of the plan with
 * `partChecks` (layers 1 and 3; layer 2 waits for the preview): a layer 3 error on the piece that
 * the plan did not already have is repairable as class `plan`; a layer 1 or 2 error on a spec the
 * family generated is a geometry-class failure, never sent to Claude. Clearance shortfalls are
 * warnings and never repaired. `check` is `partChecks` (a test may plant a report).
 */
export async function checkedAnswer(
  input: PartProposalInput,
  check: typeof partChecks = partChecks,
): Promise<CheckedAnswer> {
  const result = await partProposalResult(input);
  if (result.kind === 'question' && result.reason === 'validation_failed') {
    const rule = result.rule && /^[A-Za-z0-9_.-]{1,40}$/.test(result.rule) ? result.rule : 'PS-01';
    const finding: PartFinding = {
      id: `${rule}:${input.objectId}:-`,
      rule_id: rule,
      layer: 1,
      severity: 'error',
      object_id: input.objectId,
      part_id: null,
      other_part_id: null,
      measured: null,
      allowed: null,
      unit: null,
      basis: 'geometric',
      source: null,
      message: result.question.replace(QUESTION_WRAP, '').trim().slice(0, 200) || rule,
    };
    return { result, repair: { class: 'spec', findings: [finding] }, geometry: [] };
  }
  if (result.kind !== 'proposal') return { result, repair: null, geometry: [] };
  const p = result.proposal;
  let next: PlanScene;
  try {
    next = applyPartCommand(input.plan, proposalCommand(input.plan, p));
  } catch {
    return { result, repair: null, geometry: [] };
  }
  const report = check({ scene: next, objectIds: [p.object_id] });
  const before = new Set(
    planCheckFindings(input.plan, p.object_id)
      .filter((f) => f.severity === 'error')
      .map((f) => f.rule_id),
  );
  const errors = report.findings.filter((f) => f.severity === 'error');
  const geometry = errors.filter((f) => f.layer !== 3);
  const plan = errors.filter((f) => f.layer === 3 && !before.has(f.rule_id));
  return {
    result: { ...result, checks: report },
    repair: plan.length ? { class: 'plan', findings: plan.slice(0, 20) } : null,
    geometry,
  };
}

/** Fixed rule text sent with a finding (never a plan label, a member's words or a file path). */
const RULE_TEXT: Readonly<Record<string, string>> = {
  'PS-01': 'the value is not a valid part parameter',
  'PS-03': 'a parameter is outside the family range',
  'PS-12': 'an overall size is outside the usual range for this kind of piece',
  'PS-14': 'a part must stay inside the piece it belongs to',
  'G-12': 'a part would not fit the rest of the piece',
};

/** One code-made line per finding: rule id, fixed text, the part, and computed numbers only. */
function findingLine(f: PartFinding, cls: RepairClass): string {
  const text =
    RULE_TEXT[f.rule_id] ?? (f.layer === 3 ? 'a plan rule on this piece' : 'a part rule');
  const nums =
    f.measured !== null
      ? ` (measured ${f.measured}${f.unit ? ` ${f.unit}` : ''}${f.allowed !== null ? `, allowed ${f.allowed}` : ''})`
      : '';
  // A layer 1 refusal's own text is written by code from the values (no plan label in it).
  const detail = cls === 'spec' ? `: ${line(f.message.replace(/[\\/]/g, ' '), 160)}` : '';
  return `- [${f.id}] ${f.rule_id}${f.part_id ? ` on ${f.part_id}` : ''}, ${text}${nums}${detail}`;
}

/**
 * The repair request after the usual request text: the finding ids, fixed rule text and computed
 * values only (never the mesh, a tolerance, a label or a path). Lengths in a repaired change must
 * still be quoted from the member's own words, so a repair can re-map or drop a value, or ask, but
 * never invent or clamp one.
 */
export function repairHint(
  findings: readonly PartFinding[],
  cls: RepairClass,
  attempt: number,
  cap: number,
): string {
  return [
    `Repair ${attempt} of ${cap}. Tatva checks refused the last suggestion:`,
    ...findings.slice(0, 10).map((f) => findingLine(f, cls)),
    'Change only the family params. Use only lengths the member said, quoted exactly; if none fits, ask one short question.',
  ].join('\n');
}

/** One repair attempt's audit row (written as an `ai_run_events` row under the turn's first run). */
export interface RepairEvent {
  attempt: number;
  failure_class: RepairClass;
  finding_ids: string[];
  outcome: 'ok' | 'failed' | 'stopped';
  repair_run_id: string | null;
  stop: RepairStop | null;
}

export interface RepairCall {
  runId: string;
  /** The checked step, or null when the repair run was refused or failed. */
  step: PartModelStep | null;
}

export interface RepairDeps {
  /** `repairCap(setting)`. */
  cap: number;
  /** Checked before every repair call: the kill switch, the pause list and the budget. */
  gate: () => Promise<RepairStop | null>;
  /** One more `part_model` call with the hint; a refusal before any model call is a stop. */
  call: (attempt: number, hint: string) => Promise<RepairCall | RepairStop>;
  event: (e: RepairEvent) => Promise<void>;
  check?: typeof partChecks;
}

export interface RepairOutcome {
  result: PartProposalResult;
  /** The run the answer is stored on (the last run whose answer was checked). */
  runId: string;
  repairs: number;
  stop: RepairStop | null;
  geometry: PartFinding[];
}

/**
 * Doc 20 section 7: check the answer; while it has a repairable failure, the cap allows another
 * repair and the gate passes, ask Tatva AI again with the findings. At most `cap` (never above 2)
 * repair calls per person turn, however often Tatva AI answers with another failing change. A
 * stop answers `checks_failed` with the findings (nothing is applied anywhere; the plan stays at
 * its version). With the cap at 0 the first answer is returned as it was before AHS-P02.8.
 */
export async function proposeWithRepairs(
  first: RepairCall,
  ctx: Omit<PartProposalInput, 'runId' | 'step'>,
  deps: RepairDeps,
): Promise<RepairOutcome> {
  const cap = Math.min(PART_REPAIRS_MAX, Math.max(0, deps.cap));
  let cur = first;
  let repairs = 0;
  for (;;) {
    const c = await checkedAnswer({ ...ctx, runId: cur.runId, step: cur.step }, deps.check);
    const withCount = (r: PartProposalResult): PartProposalResult =>
      r.kind === 'route' ? r : { ...r, repairs };
    if (!c.repair || cap === 0)
      return {
        result: withCount(c.result),
        runId: cur.runId,
        repairs,
        stop: null,
        geometry: c.geometry,
      };
    const ids = c.repair.findings.map((f) => f.id);
    let stop: RepairStop | null = repairs >= cap ? 'cap' : await deps.gate();
    if (!stop) {
      const attempt = repairs + 1;
      const r = await deps.call(
        attempt,
        repairHint(c.repair.findings, c.repair.class, attempt, cap),
      );
      if (typeof r === 'string') stop = r;
      else {
        repairs = attempt;
        await deps.event({
          attempt,
          failure_class: c.repair.class,
          finding_ids: ids,
          outcome: r.step ? 'ok' : 'failed',
          repair_run_id: r.runId,
          stop: null,
        });
        if (r.step) {
          cur = r;
          continue;
        }
        stop = 'unavailable';
      }
    }
    await deps.event({
      attempt: repairs,
      failure_class: c.repair.class,
      finding_ids: ids,
      outcome: 'stopped',
      repair_run_id: null,
      stop,
    });
    return {
      result: checksFailed(cur.runId, c, repairs),
      runId: cur.runId,
      repairs,
      stop,
      geometry: c.geometry,
    };
  }
}

/** The `checks_failed` question: the refusal's own question for a value, else a plan question. */
function checksFailed(runId: string, c: CheckedAnswer, repairs: number): PartProposalResult {
  const findings = c.repair?.findings ?? [];
  const first = findings[0];
  const question =
    c.repair?.class === 'spec' && c.result.kind === 'question'
      ? c.result.question
      : 'Tatva AI could not make this change fit the room. Change the size yourself, or say it another way.';
  return PartProposalResult.parse({
    kind: 'question',
    run_id: runId,
    reason: 'checks_failed',
    question: question.slice(0, 200),
    rule: first ? first.rule_id.slice(0, 40) : null,
    findings: findings.slice(0, 50),
    repairs,
  });
}
