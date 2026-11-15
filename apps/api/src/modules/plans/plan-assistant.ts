import { PLAN_EDIT_REQUEST_MARKER, stripPii, type BusinessViolation } from '@tatva/ai';
import {
  PlanEditStep,
  type AiRunErrorCode,
  type AssistantNumber,
  type PlanAssistantBlockKind,
  type PlanAssistantFallbackReason,
  type PlanAssistantTurnResult,
  type PlanScene,
} from '@tatva/contracts';
import {
  analysePlan,
  buildProposal,
  grammarTurn,
  guardReply,
  planSummaryForModel,
  planSummaryNumbers,
  planSummaryText,
  planToolCommands,
  roomGrounding,
  validatePlan,
  type PlanCommand,
} from '@tatva/design';

/**
 * DS-045 pure plan assistant turn (sub-task 7, D-DS-261 to D-DS-263; proposal). The TB-9 pattern
 * (`../design/assistant-turn.ts`): the model answers one structured step naming tool calls from a
 * closed list; code runs each tool (`planToolCommands`), the engine previews and checks the result,
 * and guards check the reply. The model never runs a tool, never sees a coordinate and never writes
 * geometry. The person's words, room names and notes are data.
 *
 * Order: PII strip; the compact plan summary (fenced data) and the person's request; one model
 * call through `call` (the `plan_edit` hook runs inside it); two retries with a stricter suffix on a
 * schema miss; then, on the parsed step, the system-echo check, every tool call mapped with its
 * quotes checked against the person's words, every room grounded in those words or the selection,
 * the engine preview with checks before and after and the trust check, and the reply number and
 * phrase guards. A refusal after parsing gives no proposal and fixed copy with no numbers. A model
 * that fails (hook refusal, schema after retries, provider failure, timeout) hands the turn to the
 * PS-1 fixed reader in the same shape. Nothing is saved here.
 */

/** Retries after a schema miss (two, as the room assistant). */
export const PLAN_ASSISTANT_RETRIES = 2;
/** The stricter instruction added on a retry. */
export const PLAN_ASSISTANT_STRICT_SUFFIX =
  'Your last answer did not match the schema. Return only one JSON object that matches the schema exactly, using only the tool names and argument keys it lists, with no other keys and no text outside it.';

/** The fake adapter's planted-output marker (test harness only); never part of the person's words. */
const PLANTED = '[[fake:output]]';

/** Fixed copy for a refused step: no numbers, no claims (sub-task 5). */
export const PLAN_ASSISTANT_COPY: Record<PlanAssistantBlockKind, string> = {
  unknown_room: 'I could not find that room in this plan. Name a room from the plan, or select it.',
  no_number: 'Say how much to change it, in your own words, and I will show you the change.',
  ambiguous:
    'More than one room fits those words. Name the room exactly as the plan does, or select it and say "this room".',
  unsupported: 'I cannot make that kind of change here. The editor tools can.',
  would_break_check: 'That change cannot be made on this plan.',
  trust_field:
    'I cannot mark a plan reviewed, site verified or approved, or change where a measurement came from. A named person does that through a review.',
  schema: 'I could not answer that safely. Try saying the change another way.',
  policy: 'I could not answer that safely. Try saying the change another way.',
  ungrounded:
    'I could not tell which room you mean from your words. Name the room, or select it and say "this room".',
  invented_number:
    'I can only use sizes, percents and directions you state. Say the change with its size, in your own words.',
  system_echo: 'I could not answer that safely. Try saying the change another way.',
  // BF-071: the room tools' refusals (the DS-045 path refuses those tools; kept for the closed
  // list of kinds).
  lock: 'That change would undo something you asked Tatva to keep.',
  no_space: 'There is no space for that without making another room too small.',
};

/** In place of a reply that failed the number or phrase guard: no numbers, no claims. */
export const PLAN_ASSISTANT_REPLY_FALLBACK =
  'I could not put that safely in words. The preview shows what the engine found.';

/** One model call as the turn sees it (the service wraps `PlanAiService.call`). */
export type PlanAssistantModelCall = (
  userText: string,
  opts: { said: string; suffix?: string },
) => Promise<
  | { ok: true; run_id: string; output: unknown }
  | { ok: false; run_id: string; issues: BusinessViolation[]; error_code: AiRunErrorCode | null }
>;

export interface PlanAssistantTurnInput {
  /** Null when the model path is not available (switch off): the fixed reader answers. */
  call: PlanAssistantModelCall | null;
  /** Why the fixed reader answers when `call` is null. */
  offReason?: PlanAssistantFallbackReason;
  text: string;
  plan: PlanScene;
  selection: readonly string[];
  /** System texts of the prompt in use, for the echo check. */
  systemTexts?: readonly string[];
}

/** The user text sent to the model: the fenced plan summary, then the person's request last. */
export function planAssistantUserText(plan: PlanScene, selection: readonly string[], said: string) {
  return `${planSummaryText(planSummaryForModel(plan, selection))}\n${PLAN_EDIT_REQUEST_MARKER}\n${said}`;
}

/** Sentences of at least 25 characters from each system text (DS-043's echo rule). */
export function systemSentences(texts: readonly string[]): string[] {
  return texts
    .flatMap((s) => s.split(/(?<=[.:;])\s+/))
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length >= 25);
}

/** The hook's issues as one refusal kind (most serious first). */
export function hookBlockKind(issues: readonly BusinessViolation[]): PlanAssistantBlockKind {
  const rules = new Set(issues.map((i) => i.rule));
  if (rules.has('trust_tool')) return 'trust_field';
  if (rules.has('unknown_tool')) return 'unsupported';
  if (rules.has('not_quoted')) return 'invented_number';
  if (rules.size > 0 && [...rules].every((r) => r === 'schema')) return 'schema';
  return 'policy';
}

/** The reply through the number and phrase guards (TB-9 G2, G6), or the fixed copy. */
function guarded(reply: string, allowed: readonly AssistantNumber[], words: string): string {
  return guardReply(reply, allowed, words).ok ? reply : PLAN_ASSISTANT_REPLY_FALLBACK;
}

function grammar(
  text: string,
  plan: PlanScene,
  selection: readonly string[],
  extra: Partial<PlanAssistantTurnResult>,
): PlanAssistantTurnResult {
  return { ...grammarTurn(text, plan, selection), ...extra };
}

function blocked(
  kind: PlanAssistantBlockKind,
  run_id: string,
  detail?: string,
): PlanAssistantTurnResult {
  return {
    reader: 'model',
    reply: PLAN_ASSISTANT_COPY[kind],
    proposal: null,
    blocked: { kind, ...(detail ? { detail: detail.slice(0, 200) } : {}) },
    run_id,
  };
}

export async function planAssistantTurn(
  input: PlanAssistantTurnInput,
): Promise<PlanAssistantTurnResult> {
  const { plan, selection } = input;
  const said = stripPii(input.text).text;
  // The person's words only: a planted output (test harness) is never their words.
  const words = said.split(PLANTED)[0]!.trim();
  if (!input.call)
    return grammar(words, plan, selection, { fallback_reason: input.offReason ?? 'ai_off' });

  const userText = planAssistantUserText(plan, selection, said);
  let step: PlanEditStep | null = null;
  let runId = '';
  let failure: { kind?: PlanAssistantBlockKind; timeout: boolean } = { timeout: false };
  for (let attempt = 0; attempt <= PLAN_ASSISTANT_RETRIES; attempt++) {
    const res = await input.call(userText, {
      said: words,
      ...(attempt ? { suffix: PLAN_ASSISTANT_STRICT_SUFFIX } : {}),
    });
    runId = res.run_id;
    if (res.ok) {
      const parsed = PlanEditStep.safeParse(res.output);
      if (parsed.success) step = parsed.data;
      else failure = { kind: 'schema', timeout: false };
      if (step) break;
      continue;
    }
    if (res.error_code === 'TIMED_OUT') {
      failure = { timeout: true };
      break;
    }
    const kind = res.issues.length ? hookBlockKind(res.issues) : undefined;
    failure = { ...(kind ? { kind } : {}), timeout: false };
    if (kind !== 'schema') break;
  }
  if (!step)
    return grammar(words, plan, selection, {
      fallback_reason: failure.timeout ? 'model_timeout' : 'model_failed',
      ...(failure.kind ? { blocked: { kind: failure.kind } } : {}),
      ...(runId ? { run_id: runId } : {}),
    });

  // The parsed step, through the gates.
  const sentences = systemSentences(input.systemTexts ?? []);
  const outText = [step.reply, step.ask?.text ?? '', ...(step.ask?.options ?? [])]
    .join('\n')
    .toLowerCase();
  if (sentences.some((s) => outText.includes(s))) return blocked('system_echo', runId);

  const an = analysePlan(plan);
  const before = validatePlan(plan, an);
  const summary = planSummaryForModel(plan, selection, before, an);
  const allowed: AssistantNumber[] = planSummaryNumbers(summary);
  const ask = step.ask ? { ask: step.ask } : {};

  if (step.tool_calls.length === 0) {
    return {
      reader: 'model',
      reply: guarded(step.reply, allowed, words),
      ...ask,
      proposal: null,
      run_id: runId,
    };
  }

  const commands: PlanCommand[] = [];
  const rooms = new Set<string>();
  const summaries: string[] = [];
  for (const call of step.tool_calls) {
    const r = planToolCommands(call, plan, words, an);
    if (!r.ok) return blocked(r.reason_kind, runId, r.detail);
    commands.push(...r.commands);
    r.rooms.forEach((id) => rooms.add(id));
    summaries.push(r.summary);
    for (const n of r.numbers)
      allowed.push({ value: n.value, unit: n.unit === 'mm' ? 'mm' : n.unit, source: n.source });
  }
  for (const id of rooms) {
    const g = roomGrounding(plan, id, words, selection);
    if (g === 'none') return blocked('ungrounded', runId, id);
    if (g === 'type_ambiguous') return blocked('ambiguous', runId, id);
  }
  const built = buildProposal(plan, commands, summaries.join(' '), before);
  if (!built.ok) {
    const res = blocked(built.kind, runId, built.error);
    return built.kind === 'would_break_check'
      ? { ...res, reply: `${PLAN_ASSISTANT_COPY.would_break_check} ${built.error}`.slice(0, 600) }
      : res;
  }
  for (const a of built.proposal.area_changes)
    allowed.push(
      { value: a.before_m2, unit: 'm2', source: `${a.room_id} before` },
      { value: a.after_m2, unit: 'm2', source: `${a.room_id} after` },
    );
  return {
    reader: 'model',
    reply: guarded(step.reply, allowed, words),
    ...ask,
    proposal: built.proposal,
    run_id: runId,
  };
}
