import {
  ASSISTANT_BRIEF_MARKER,
  ASSISTANT_MEMBER_MARKER,
  ASSISTANT_PIECES_MARKER,
  assistantIssues,
  certificationIssues,
  stripPii,
} from '@tatva/ai';
import {
  AiProviderError,
  AssistantStep,
  type AssistantAsk,
  type AssistantBlockReason,
  type AssistantBrief,
  type AssistantIntent,
  type AssistantNumber,
  type AssistantState,
  type AssistantToolCall,
  type AssistantToolName,
  type BriefConflict,
  type BriefPatch,
  type DesignSceneAny,
} from '@tatva/contracts';
import {
  ASSISTANT_FALLBACK_REPLY,
  briefNumbers,
  emptyBrief,
  guardReply,
  runTool,
  type BriefPatchResult,
  type RuleSet,
  type ToolContext,
} from '@tatva/design';

/**
 * One design assistant turn as pure code over a model call (TB-9, D-TB-70, D-TB-71, D-TB-74,
 * D-TB-75). The orchestrator service supplies the call (the adapter through the registry) and
 * stores what this returns; the eval runs this same function on the fake. The model answers an
 * `AssistantStep`; a step that fails the strict schema or the design_assistant hook is asked for
 * again at most twice, then the turn answers the fixed fallback. The tools run here, in code, from
 * the step (the model never calls a tool and never writes a coordinate or a size, AC-05): at most
 * eight calls a turn. The reply (and any question) passes the number guard and the phrase guard,
 * or is replaced by the fixed copy with no numbers.
 */

/** The eval and e2e plant marker the fake reads (`packages/ai/src/fake.ts`); honoured in local and test only. */
export const FAKE_PLANT = '[[fake:output]]';

export const ASSISTANT_MAX_TOOL_CALLS = 8;
export const ASSISTANT_MAX_RETRIES = 2;

/** Added to the system text for each retry after a step that did not parse. */
export const ASSISTANT_STRICTER =
  ' Return only one AssistantStep JSON: reply, optional ask, brief_patch and intent. No other key, no coordinate or size.';

/** Added to a reply that passed the guards when conflicts are open. Fixed copy with no number. */
export const ASSISTANT_CONFLICT_NOTE =
  'Some of this clashes with the room. The clashes are listed with the rule and the numbers the engine found.';

export interface ModelCall {
  output: unknown;
  tokens_in: number;
  tokens_out: number;
  cost_paise: number;
  provider: string;
  model_id: string;
  region: string;
}

/** One adapter call; `attempt` is 0 for the first call and 1 or 2 for a retry. */
export type CallModel = (attempt: number) => Promise<ModelCall>;

export interface TurnInput {
  brief: AssistantBrief;
  state: AssistantState;
  scene: DesignSceneAny | null;
  /** The member's words for this turn (PII stripped, any test plant removed): told lengths and the number guard read only this. */
  memberText: string;
  call: CallModel;
  /** AI3-03: the live rule set for this scene (the API's rulebook); left out, the compiled defaults. */
  rules?: RuleSet;
}

export interface TurnOutcome {
  /** The step that parsed, or null when every attempt failed or the provider refused. */
  step: AssistantStep | null;
  reply: string;
  ask: AssistantAsk | null;
  intent: AssistantIntent;
  state: AssistantState;
  brief: AssistantBrief;
  conflicts: BriefConflict[];
  tools: AssistantToolName[];
  blocked: AssistantBlockReason | null;
  /** What a guard or the hook caught (untraced numbers, phrases, hook rules). */
  detail: string[];
  /** Run status for `ai_runs`. */
  status: 'done' | 'blocked_policy' | 'failed';
  error_code: string | null;
  calls: number;
  usage: { tokens_in: number; tokens_out: number; cost_paise: number };
  provider: string | null;
  model_id: string | null;
  region: string | null;
  /** Lengths the step quoted that the engine refused (not the member's words, no unit, ...). */
  refused_lengths: BriefPatchResult['refused'];
}

class TooManySteps extends Error {}

/**
 * The model's user text for a turn: the prompt template, the room's pieces (id and label, PII
 * stripped), the brief so far and the member's text last (`packages/ai/src/fake-assistant.ts`).
 */
export function assistantUserText(input: {
  template?: string | null;
  scene: DesignSceneAny | null;
  brief: AssistantBrief;
  sent: string;
}): string {
  const pieces = input.scene?.objects.length
    ? input.scene.objects.map((o) => `${o.id} = ${stripPii(o.label).text}`).join('; ')
    : 'none';
  return [
    input.template ?? '',
    `${ASSISTANT_PIECES_MARKER}${pieces}`,
    `${ASSISTANT_BRIEF_MARKER}${JSON.stringify(input.brief)}`,
    `${ASSISTANT_MEMBER_MARKER}${input.sent}`,
  ]
    .filter(Boolean)
    .join('\n')
    .slice(0, 8000);
}

/** Room use plus at least one want, on a project that has a room: enough to ask for layouts. */
export function briefReady(brief: AssistantBrief, scene: DesignSceneAny | null): boolean {
  const w = brief.wants;
  const wants =
    w.bed_size !== null ||
    w.wardrobe ||
    w.desk ||
    w.storage ||
    w.tv ||
    w.puja_unit ||
    w.seating > 0;
  return scene !== null && brief.room_use !== null && wants;
}

const patchIsEmpty = (p: BriefPatch) => Object.keys(p).length === 0;

/** Runs one turn. Throws only what the provider threw that is not a policy refusal. */
export async function assistantTurn(input: TurnInput): Promise<TurnOutcome> {
  const usage = { tokens_in: 0, tokens_out: 0, cost_paise: 0 };
  let provider: string | null = null;
  let modelId: string | null = null;
  let region: string | null = null;
  let calls = 0;
  let step: AssistantStep | null = null;
  let issues: string[] = [];
  let policyRefused = false;

  for (let attempt = 0; attempt <= ASSISTANT_MAX_RETRIES && !step; attempt++) {
    let res: ModelCall;
    try {
      calls += 1;
      res = await input.call(attempt);
    } catch (err) {
      if (err instanceof AiProviderError && err.kind === 'policy') {
        policyRefused = true;
        break;
      }
      throw err;
    }
    usage.tokens_in += res.tokens_in;
    usage.tokens_out += res.tokens_out;
    usage.cost_paise += res.cost_paise;
    provider = res.provider;
    modelId = res.model_id;
    region = res.region;
    const hook = assistantIssues(res.output);
    if (hook.length) {
      issues = hook.map((i) => `${i.rule}:${i.path}`);
      continue;
    }
    step = AssistantStep.parse(res.output);
  }

  const base = {
    calls,
    usage,
    provider,
    model_id: modelId,
    region,
    refused_lengths: [] as BriefPatchResult['refused'],
  };

  if (!step) {
    const coordinate = issues.some((i) => i.startsWith('coordinate:'));
    return {
      ...base,
      step: null,
      reply: ASSISTANT_FALLBACK_REPLY,
      ask: null,
      intent: 'continue',
      state: input.state,
      brief: input.brief,
      conflicts: [],
      tools: [],
      blocked: policyRefused || coordinate ? 'policy' : 'too_many_steps',
      detail: policyRefused ? ['provider_policy'] : issues,
      status: policyRefused || coordinate ? 'blocked_policy' : 'failed',
      error_code: policyRefused || coordinate ? 'POLICY_BLOCKED' : 'EMPTY_OUTPUT',
    };
  }

  // The tool loop, in code, from the typed step (D-TB-70). At most eight calls (D-TB-71).
  const tools: AssistantToolName[] = [];
  const numbers: AssistantNumber[] = [];
  let ctx: ToolContext = {
    scene: input.scene,
    brief: input.brief,
    memberText: input.memberText,
    ...(input.rules ? { rules: input.rules } : {}),
  };
  const use = (call: AssistantToolCall) => {
    if (tools.length >= ASSISTANT_MAX_TOOL_CALLS) throw new TooManySteps();
    tools.push(call.tool);
    const out = runTool(call, ctx);
    numbers.push(...out.numbers);
    return out;
  };

  let brief = input.brief;
  let conflicts: BriefConflict[] = [];
  let state: AssistantState;
  let refused: BriefPatchResult['refused'] = [];
  try {
    use({ tool: 'get_project_state' });
    if (step.intent === 'start_over') {
      brief = emptyBrief();
      state = 'intake';
    } else {
      if (!patchIsEmpty(step.brief_patch)) {
        const out = use({ tool: 'update_brief', patch: step.brief_patch });
        if (out.status === 'ok') {
          const res = out.result as BriefPatchResult;
          brief = res.brief;
          refused = res.refused;
        }
        ctx = { ...ctx, brief };
      }
      if (step.ask) use({ tool: 'ask_user', ask: step.ask });
      if (input.scene) {
        const out = use({ tool: 'check_conflicts' });
        if (out.status === 'ok')
          conflicts = (out.result as { conflicts: BriefConflict[] }).conflicts;
      }
      state = conflicts.length
        ? 'conflict'
        : step.ask
          ? 'await_user'
          : briefReady(brief, input.scene)
            ? 'ready'
            : 'briefing';
    }
  } catch (err) {
    if (!(err instanceof TooManySteps)) throw err;
    return {
      ...base,
      step,
      reply: ASSISTANT_FALLBACK_REPLY,
      ask: null,
      intent: step.intent,
      state: input.state,
      brief: input.brief,
      conflicts: [],
      tools,
      blocked: 'too_many_steps',
      detail: ['tool_calls'],
      status: 'failed',
      error_code: 'EMPTY_OUTPUT',
    };
  }

  // The reply guards (D-TB-74, D-TB-75) over the reply and any question the member will see.
  const shown = [step.reply, step.ask?.question ?? '', ...(step.ask?.suggestions ?? [])].join('\n');
  const phrased = guardReply(shown, [...numbers, ...briefNumbers(brief)], input.memberText);
  // AI3-02: no claim of safety, certification or approval (the member's own words may be quoted).
  const guarded =
    phrased.ok && certificationIssues({ shown }, { user_text: input.memberText }).length > 0
      ? {
          ok: false as const,
          reply: phrased.reply,
          reason: 'blocked_phrase' as const,
          detail: ['certification_claim'],
        }
      : phrased;
  if (!guarded.ok) {
    return {
      ...base,
      refused_lengths: refused,
      step,
      reply: ASSISTANT_FALLBACK_REPLY,
      ask: null,
      intent: step.intent,
      state: state === 'await_user' ? 'briefing' : state,
      brief,
      conflicts,
      tools,
      blocked: guarded.reason,
      detail: guarded.detail,
      status: 'blocked_policy',
      error_code: 'POLICY_BLOCKED',
    };
  }
  return {
    ...base,
    refused_lengths: refused,
    step,
    reply: conflicts.length ? `${step.reply} ${ASSISTANT_CONFLICT_NOTE}`.slice(0, 800) : step.reply,
    ask: step.ask ?? null,
    intent: step.intent,
    state,
    brief,
    conflicts,
    tools,
    blocked: null,
    detail: [],
    status: 'done',
    error_code: null,
  };
}
