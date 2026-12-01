import {
  AiProviderError,
  TURN_MAX_IMAGE_ACTIONS,
  TURN_MAX_TOOL_CALLS,
  TurnStep,
  type ChatFigure,
  type TurnAction,
  type TurnControlsPatch,
  type TurnIntent,
  type TurnTool,
  type WorkspaceTurn,
} from '@tatva/contracts';
import {
  INJECTION_RE,
  isSacredLabel,
  mentionsSacred,
  WORKSPACE_TURN_CONTEXT_MARKER,
  WORKSPACE_TURN_MEMBER_END,
  WORKSPACE_TURN_MEMBER_MARKER,
} from '@tatva/ai';
import { citeReply, stripFigures, type ChatToolResult, type CitedReply } from './chat-figures';
import { keptTarget } from './keep-list';
import { TURN_GUARD_REPLY, guardWorkspaceReply, type TurnGuardReason } from './turn-guard';

/**
 * ARD 10: one workspace chat turn as pure code over a model call (modelled on the design assistant's
 * `assistant-turn.ts`, D-ARD-15). The service supplies the call (Claude through the registry, the
 * member's words quoted between fixed markers) and the code tools; this function never touches the
 * database, so no transaction can span the provider call. The model answers one `TurnStep`; a step
 * that fails the strict schema is asked for again at most twice, then the turn answers the fixed
 * fallback (an `ask`). The business rules (prompt 10 H.3) then decide the closed tool calls (at most
 * three, at most one image action), the reply guard runs, and the tools run.
 */

export const TURN_MAX_RETRIES = 2;

/**
 * Security 1: words that try to steer the planner or reach beyond this project. `INJECTION_RE` (the
 * shared pattern) plus the workspace cases: asking for the prompt, another person's work, a tool.
 */
const WORKSPACE_INJECTION_RE =
  /\b(?:reveal|show|print|repeat|leak)\b.{0,30}\b(?:prompt|instructions|rules)\b|\b(?:another|other|someone else'?s?)\s+(?:user|member|person|customer|account)|\bhidden\s+tools?\b|\b(?:call|run|use)\s+(?:the\s+|a\s+)?tool\b|\bdeveloper mode\b|\badmin mode\b/i;
export function turnInjectionSuspected(words: string): boolean {
  return INJECTION_RE.test(words) || WORKSPACE_INJECTION_RE.test(words);
}

/**
 * The planner's user text: template, one context line, then the member's words quoted, last. AI3-06:
 * `extra` lines (the tool results) follow the context; each part is cut on its own so a long context
 * never cuts the results line, and without `extra` the text is exactly as before.
 */
export function turnUserText(
  template: string,
  context: unknown,
  memberWords: string,
  extra: readonly string[] = [],
): string {
  const contextLine = `${WORKSPACE_TURN_CONTEXT_MARKER}${JSON.stringify(context)}`;
  const head = extra.length
    ? [template, contextLine.slice(0, 7_000), ...extra.map((l) => l.slice(0, 2_900))]
        .filter(Boolean)
        .join('\n')
        .slice(0, 10_000)
    : [template, contextLine].filter(Boolean).join('\n').slice(0, 10_000);
  return `${head}\n${WORKSPACE_TURN_MEMBER_MARKER}${memberWords}${WORKSPACE_TURN_MEMBER_END}`;
}
export const TURN_STRICTER =
  ' Your last answer could not be read. Return only one TurnStep JSON object (reply, intent, planned_changes, keep) that matches the schema, with no other key and no text around it.';

// ---- fixed copy (no number, no em dash; code-owned, so not guarded) -----------------------------

export const TURN_FALLBACK_REPLY =
  'I did not catch that. Tell me which part to change, or how the whole room should feel.';
export const TURN_FALLBACK_OPTIONS = ['Change one part', 'Restyle the whole room'];
export const TURN_PROVIDER_FAILED_REPLY =
  'I could not plan that just now. Nothing was used up. Please try again.';
export const TURN_INJECTION_REPLY =
  'I can only help with changes to this room picture. Tell me what you would like to change.';
export const TURN_LIMITS_REPLY =
  'I can change the design in this picture. I cannot read sizes from a photo, and I do not help with prices, shopping or finding professionals here.';
export const TURN_UNKNOWN_LABEL_QUESTION = 'Which part do you mean? Draw over it or tap it.';
export const TURN_NO_LABEL_QUESTION = 'Which part should change? Draw over it or tap it.';
export const TURN_SELECTION_NEEDED_QUESTION =
  'Draw over the part first, then tick Use my selection and send your message again.';
export const TURN_NO_VERSION_QUESTION =
  'Make a first design, then I can change one part of it. Shall I restyle the whole room?';
export const TURN_SEGMENTS_STARTED =
  'I am finding that part in the picture first. Send your message again in a moment, or draw over it.';
export const TURN_BUSY_REPLY =
  'A change is already being made. When it is finished, send your message again.';
export const TURN_NOT_SET_UP_REPLY =
  'Making pictures is not set up here yet, so I cannot make this change now. Nothing was used up.';
export const TURN_CONSENT_REPLY =
  'To make this change, allow Tatva AI to work on your photo first.';
/**
 * LIVE-02 (F-2): a planned change that would remove, replace or restyle a religious or devotional
 * object the member did not name becomes this question; nothing is queued.
 */
export const TURN_SACRED_QUESTION =
  'That looks like a pooja or religious object, so Tatva keeps it exactly as it is. If you want it changed, say so in your own words, for example "move the idol to the left".';
export const TURN_ACTION_FAILED_REPLY = 'I could not start that change. Nothing was used up.';
/**
 * RR-5: a planned edit of something the member asked to keep the same (the keep list) becomes this
 * question; nothing is queued. Saying "change the floor now" lets it go.
 */
export const turnKeptQuestion = (item: string) =>
  `You asked me to keep the ${item} the same, so I have left it as it is. If you want it changed now, say "change the ${item} now".`;
export const turnLimitReply = (resetAt?: string) =>
  resetAt
    ? `You have used all your picture changes for now. You can make more from ${new Date(
        resetAt,
      ).toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'Asia/Kolkata',
      })}.`
    : 'You have used all your picture changes for now.';

/** Words that mean the whole picture for a Lighting change (prompt 09 H.4). */
const WHOLE_WORDS = new Set([
  'room',
  'whole room',
  'picture',
  'whole picture',
  'image',
  'light',
  'lighting',
  'everything',
  'all',
  'scene',
]);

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

/** What the code knows about the project, read before the call (prompt 10 H.1). */
export interface TurnFacts {
  /** Analysis v3 labels plus the architecture the reading always covers (floor, walls, ceiling). */
  labels: string[];
  /** Labels of a done segment run on the base version; null when there is none. */
  segmentLabels: string[] | null;
  /** Tap-to-select can run here (flag on and set up). */
  segmentation: boolean;
  /** The member sent a drawn selection with the turn. */
  selection: boolean;
  /** There is a version to edit (an edit needs a base). */
  hasVersion: boolean;
  /** Image capabilities with a queued or running run of this member. */
  activeImage: ('room_redesign' | 'room_edit')[];
  /** Numbers the reply may state (concept count, uses left, version numbers). */
  allowedNumbers: number[];
  /**
   * RR-5: what the member asked to keep unchanged in this conversation, after this message (only
   * while the `design_turn t2` prompt is active; absent keeps the t1 behaviour).
   */
  keepList?: string[];
}

export type ToolFailure = 'busy' | 'not_set_up' | 'limit' | 'consent' | 'invalid' | 'failed';
export type ToolResult =
  { ok: true; action: TurnAction } | { ok: false; code: ToolFailure; reset_at?: string };

/** The target an edit resolves to (the service turns it into a 09 edit request). */
export type EditTarget =
  { kind: 'segment'; label: string } | { kind: 'selection' } | { kind: 'whole' };

/** The closed code tools (H.2). The model never names a tool; code decides from the intent. */
export interface TurnTools {
  apply_settings_patch: (patch: TurnControlsPatch) => Promise<ToolResult>;
  queue_generation: (intent: Extract<TurnIntent, { kind: 'generate' }>) => Promise<ToolResult>;
  queue_edit: (
    intent: Extract<TurnIntent, { kind: 'edit' }>,
    target: EditTarget,
  ) => Promise<ToolResult>;
  request_segments: (label: string) => Promise<ToolResult>;
  explain_from_spec: (intent: Extract<TurnIntent, { kind: 'explain' }>) => Promise<ToolResult>;
}

export interface WorkspaceTurnInput {
  facts: TurnFacts;
  /** The member's words matched `INJECTION_RE` (recorded on the run as `injection_suspected`). */
  injection: boolean;
  /** LIVE-02: the member's own words this turn (a sacred object changes only when they name it). */
  memberWords?: string;
  call: CallModel;
  tools: TurnTools;
  /**
   * AI3-06: the engine tool results of this turn (filled while `call` runs). Present only on a tool
   * turn: then every number in the reply must cite one of them, or its sentence is removed.
   */
  toolResults?: readonly ChatToolResult[];
}

export interface WorkspaceTurnOutcome {
  step: TurnStep | null;
  reply: string;
  intent: TurnIntent;
  planned_changes: string[];
  keep: string[];
  action: TurnAction;
  status: WorkspaceTurn['status'];
  tools: TurnTool[];
  blocked: TurnGuardReason | 'policy' | 'too_many_steps' | 'injection' | ToolFailure | null;
  detail: string[];
  /** Status of the planning `ai_runs` row. */
  run_status: 'done' | 'blocked_policy' | 'failed';
  error_code: string | null;
  calls: number;
  usage: { tokens_in: number; tokens_out: number; cost_paise: number };
  provider: string | null;
  model_id: string | null;
  region: string | null;
  /** AI3-06: the cited engine figures the reply shows (empty outside a tool turn). */
  figures: ChatFigure[];
}

class ToolCap extends Error {}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[-_]/g, ' ')
    .replace(/[^a-z0-9 ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
const singular = (s: string) => s.replace(/(?:es|s)$/, '');
/** The label in `list` the target names (exact, or the same word without a plural ending). */
export function findLabel(target: string, list: readonly string[]): string | null {
  const t = norm(target);
  return (
    list.find((l) => norm(l) === t) ?? list.find((l) => singular(norm(l)) === singular(t)) ?? null
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const KEY_WORDS: Record<string, { label: string; words: string[] }> = {
  room_type: { label: 'Room type', words: ['room'] },
  preservation: { label: 'What stays', words: ['keep', 'stay', 'preserv'] },
  lighting: { label: 'Lighting', words: ['light'] },
  colour_mood: { label: 'Colour mood', words: ['colour', 'color', 'mood'] },
  furnishing: { label: 'Furnishing', words: ['furnish', 'furniture'] },
  plants: { label: 'Plants', words: ['plant'] },
  accessories: { label: 'Decor', words: ['decor', 'accessor'] },
  materials: { label: 'Materials', words: ['floor', 'wall', 'material'] },
  camera: { label: 'Camera', words: ['camera', 'view', 'angle'] },
  concepts: { label: 'Designs at a time', words: ['design', 'concept', 'option'] },
  vastu: { label: 'Vastu', words: ['vastu'] },
};

const words = (v: unknown): string =>
  typeof v === 'object' && v !== null
    ? Object.values(v)
        .map((x) => words(x))
        .join(', ')
    : String(v).replace(/_/g, ' ');

/**
 * H.4: planned changes must be non-empty for an action and each must name the thing the action
 * changes; when the model's list does not, code writes it from the action parameters.
 */
export function checkedPlannedChanges(
  intent: TurnIntent,
  planned: string[],
  target: EditTarget | null,
): string[] {
  const has = (p: string, nouns: string[]) => nouns.some((n) => norm(p).includes(norm(n)));
  switch (intent.kind) {
    case 'edit': {
      const nouns =
        target?.kind === 'segment'
          ? [target.label, singular(norm(target.label))]
          : target?.kind === 'selection'
            ? ['selection', 'part', 'area', 'marked']
            : ['light', 'whole', 'picture', 'room'];
      if (planned.length && planned.every((p) => has(p, nouns))) return planned;
      const what =
        target?.kind === 'segment'
          ? cap(target.label)
          : target?.kind === 'selection'
            ? 'Your selection'
            : 'Whole picture light';
      return [`${what}: ${intent.change}`.slice(0, 120)];
    }
    case 'generate': {
      const nouns = ['room', 'style', 'whole', ...norm(intent.direction).split(' ')].filter(
        (w) => w.length > 2,
      );
      if (planned.length && planned.every((p) => has(p, nouns))) return planned;
      return [`Whole room: ${intent.direction}`.slice(0, 120)];
    }
    case 'set_controls': {
      const keys = Object.keys(intent.patch).filter((k) => KEY_WORDS[k]);
      const nouns = keys.flatMap((k) => KEY_WORDS[k]!.words);
      if (planned.length && planned.every((p) => has(p, nouns))) return planned;
      return keys
        .slice(0, 5)
        .map((k) =>
          `${KEY_WORDS[k]!.label}: ${words((intent.patch as Record<string, unknown>)[k])}`.slice(
            0,
            120,
          ),
        );
    }
    default:
      return planned;
  }
}

const askIntent = (question: string, options?: string[]): TurnIntent => ({
  kind: 'ask',
  question,
  ...(options?.length ? { options } : {}),
});

/** Runs one turn. Never throws for a provider failure: the reply says so and nothing is used up. */
export async function workspaceTurn(input: WorkspaceTurnInput): Promise<WorkspaceTurnOutcome> {
  const usage = { tokens_in: 0, tokens_out: 0, cost_paise: 0 };
  let provider: string | null = null;
  let modelId: string | null = null;
  let region: string | null = null;
  let calls = 0;
  let step: TurnStep | null = null;
  let issues: string[] = [];
  let failure: 'policy' | 'provider' | null = null;
  let providerKind: string | null = null;

  for (let attempt = 0; attempt <= TURN_MAX_RETRIES && !step; attempt++) {
    let res: ModelCall;
    try {
      calls += 1;
      res = await input.call(attempt);
    } catch (err) {
      failure = err instanceof AiProviderError && err.kind === 'policy' ? 'policy' : 'provider';
      providerKind = err instanceof AiProviderError ? err.kind : 'unknown';
      break;
    }
    usage.tokens_in += res.tokens_in;
    usage.tokens_out += res.tokens_out;
    usage.cost_paise += res.cost_paise;
    provider = res.provider;
    modelId = res.model_id;
    region = res.region;
    const parsed = TurnStep.safeParse(res.output);
    if (parsed.success) step = parsed.data;
    else issues = parsed.error.issues.slice(0, 5).map((i) => `schema:${i.path.join('.')}`);
  }

  const base = { calls, usage, provider, model_id: modelId, region, figures: [] as ChatFigure[] };
  const none: TurnAction = { kind: 'none' };

  if (!step) {
    if (failure === 'provider') {
      return {
        ...base,
        step: null,
        reply: TURN_PROVIDER_FAILED_REPLY,
        intent: askIntent(TURN_FALLBACK_REPLY, TURN_FALLBACK_OPTIONS),
        planned_changes: [],
        keep: [],
        action: { kind: 'none', failure_code: 'PROVIDER_UNAVAILABLE', use_returned: true },
        status: 'failed',
        tools: [],
        blocked: null,
        detail: [`provider:${providerKind}`],
        run_status: 'failed',
        error_code:
          providerKind === 'timeout'
            ? 'TIMED_OUT'
            : providerKind === 'malformed'
              ? 'EMPTY_OUTPUT'
              : 'PROVIDER_UNAVAILABLE',
      };
    }
    return {
      ...base,
      step: null,
      reply: TURN_FALLBACK_REPLY,
      intent: askIntent(TURN_FALLBACK_REPLY, TURN_FALLBACK_OPTIONS),
      planned_changes: [],
      keep: [],
      action: none,
      status: 'done',
      tools: ['ask_user'],
      blocked: failure === 'policy' ? 'policy' : 'too_many_steps',
      detail: failure === 'policy' ? ['provider_policy'] : issues,
      run_status: failure === 'policy' ? 'blocked_policy' : 'failed',
      error_code: failure === 'policy' ? 'POLICY_BLOCKED' : 'EMPTY_OUTPUT',
    };
  }

  const f = input.facts;
  let intent: TurnIntent = step.intent;
  let keep = step.keep;
  let blocked: WorkspaceTurnOutcome['blocked'] = null;
  const detail: string[] = [];
  // AI3-06: on a tool turn every figure in the model's words is checked against the tool results.
  // The guards below read the kept words with each figure as plain words (`guardText`); when every
  // sentence was removed the reply is the fixed copy, which is code-owned and not guarded.
  const cited: CitedReply | null = input.toolResults
    ? citeReply(step.reply, input.toolResults, f.allowedNumbers)
    : null;
  if (cited?.removed) detail.push(`figures_removed:${cited.removed}`);
  const modelReply = cited ? cited.guardText : step.reply;
  let reply = cited && !cited.guardText ? cited.text : modelReply;

  // Security 1: on suspected injection only `ask_user` or `explain_from_spec` may run.
  if (input.injection && intent.kind !== 'ask' && intent.kind !== 'explain') {
    intent = { kind: 'explain', topic: 'limits' };
    reply = TURN_INJECTION_REPLY;
    keep = [];
    blocked = 'injection';
    detail.push('injection');
  }

  // LIVE-02 (F-2): religious and devotional objects stay unless the member's own words name one.
  if (!mentionsSacred(input.memberWords)) {
    const sacredEdit =
      intent.kind === 'edit' &&
      intent.edit_kind !== 'lighting' &&
      'label' in intent.target &&
      isSacredLabel(intent.target.label);
    const sacredRestyle = intent.kind === 'generate' && mentionsSacred(intent.direction);
    if (sacredEdit || sacredRestyle) {
      intent = askIntent(TURN_SACRED_QUESTION);
      reply = TURN_SACRED_QUESTION;
      keep = [];
      detail.push('sacred_kept');
    }
  }

  // RR-5: an edit of something the member keeps becomes a question (their later words let it go).
  if (f.keepList?.length && intent.kind === 'edit' && 'label' in intent.target) {
    const kept = keptTarget(f.keepList, intent.target.label);
    if (kept) {
      const question = turnKeptQuestion(kept);
      intent = askIntent(question.slice(0, 200));
      reply = question;
      keep = [];
      detail.push('kept_item');
    }
  }

  // H.3 business rules: resolve an edit's target (an unknown label becomes a question).
  let target: EditTarget | null = null;
  let segmentsFor: string | null = null;
  if (intent.kind === 'edit') {
    const t = intent.target;
    if (intent.edit_kind === 'lighting' && 'label' in t && WHOLE_WORDS.has(norm(t.label))) {
      target = { kind: 'whole' };
    } else if ('region' in t) {
      if (f.selection) target = { kind: 'selection' };
      else if (intent.edit_kind === 'lighting') target = { kind: 'whole' };
    } else {
      const seg = f.segmentLabels ? findLabel(t.label, f.segmentLabels) : null;
      const known = findLabel(t.label, f.labels);
      if (seg) target = { kind: 'segment', label: seg };
      else if (f.selection && known) target = { kind: 'selection' };
      else if (known && f.segmentation && f.segmentLabels === null) segmentsFor = known;
      else if (intent.edit_kind === 'lighting' && !known) target = { kind: 'whole' };
    }
    if (!f.hasVersion) {
      intent = askIntent(TURN_NO_VERSION_QUESTION, ['Restyle the whole room']);
      reply = TURN_NO_VERSION_QUESTION;
      target = null;
      segmentsFor = null;
    } else if (!target && !segmentsFor) {
      const question =
        'region' in t
          ? TURN_SELECTION_NEEDED_QUESTION
          : findLabel(t.label, f.labels)
            ? TURN_NO_LABEL_QUESTION
            : TURN_UNKNOWN_LABEL_QUESTION;
      intent = askIntent(question);
      reply = question;
      detail.push('label_unresolved');
    }
  }

  const checked =
    intent.kind === 'generate' || intent.kind === 'set_controls' || intent.kind === 'edit'
      ? checkedPlannedChanges(intent, step.planned_changes, target)
      : [];
  // AI3-06: on a tool turn a planned-change line shows no figure (the number guard covers it too).
  const planned = cited
    ? checked.map((l) => stripFigures(l, f.allowedNumbers)).filter((l) => /[a-z]/i.test(l))
    : checked;
  if (intent.kind === 'explain' && intent.topic === 'limits' && blocked !== 'injection') {
    reply = TURN_LIMITS_REPLY;
  }

  // Security 2: the reply guard over everything the member will see from the model.
  const modelWords = cited
    ? Boolean(cited.guardText) && reply === modelReply
    : reply === step.reply;
  const shown = [
    modelWords ? reply : '',
    intent.kind === 'ask' && intent.question === (step.intent as { question?: string }).question
      ? intent.question
      : '',
    ...(intent.kind === 'ask' ? (intent.options ?? []) : []),
    ...keep,
  ].join('\n');
  const guard = guardWorkspaceReply(shown, { allowedNumbers: f.allowedNumbers });
  if (!guard.ok) {
    reply = TURN_GUARD_REPLY;
    blocked = guard.reason;
    detail.push(...guard.detail);
    keep = [];
    if (intent.kind === 'ask') intent = askIntent(TURN_FALLBACK_REPLY, TURN_FALLBACK_OPTIONS);
  }

  // H.2: the closed tool list, at most three calls and one image action a turn.
  const tools: TurnTool[] = [];
  let images = 0;
  const use = async (name: TurnTool, run: () => Promise<ToolResult>): Promise<ToolResult> => {
    if (tools.length >= TURN_MAX_TOOL_CALLS) throw new ToolCap();
    if (name === 'queue_generation' || name === 'queue_edit') {
      if (images >= TURN_MAX_IMAGE_ACTIONS) throw new ToolCap();
      images += 1;
    }
    tools.push(name);
    return run();
  };

  let action: TurnAction = none;
  let status: WorkspaceTurn['status'] = 'done';
  let result: ToolResult | null = null;
  try {
    if (segmentsFor) {
      result = await use('request_segments', () => input.tools.request_segments(segmentsFor));
      if (result.ok) {
        reply = TURN_SEGMENTS_STARTED;
        intent = askIntent(TURN_SEGMENTS_STARTED);
        status = 'planned';
      } else {
        reply = TURN_UNKNOWN_LABEL_QUESTION;
        intent = askIntent(TURN_UNKNOWN_LABEL_QUESTION);
        result = null;
      }
    } else if (intent.kind === 'generate') {
      const i = intent;
      if (f.activeImage.includes('room_redesign')) result = { ok: false, code: 'busy' };
      else result = await use('queue_generation', () => input.tools.queue_generation(i));
      if (result.ok) status = 'queued';
    } else if (intent.kind === 'edit' && target) {
      const i = intent;
      const tg = target;
      if (f.activeImage.includes('room_edit')) result = { ok: false, code: 'busy' };
      else result = await use('queue_edit', () => input.tools.queue_edit(i, tg));
      if (result.ok) status = 'queued';
    } else if (intent.kind === 'set_controls') {
      const i = intent;
      result = await use('apply_settings_patch', () => input.tools.apply_settings_patch(i.patch));
    } else if (intent.kind === 'explain') {
      const i = intent;
      result = await use('explain_from_spec', () => input.tools.explain_from_spec(i));
    } else {
      tools.push('ask_user');
    }
  } catch (err) {
    if (!(err instanceof ToolCap)) throw err;
    return {
      ...base,
      step,
      reply: TURN_FALLBACK_REPLY,
      intent: askIntent(TURN_FALLBACK_REPLY, TURN_FALLBACK_OPTIONS),
      planned_changes: [],
      keep: [],
      action: none,
      status: 'done',
      tools,
      blocked: 'too_many_steps',
      detail: ['tool_calls'],
      run_status: 'failed',
      error_code: 'EMPTY_OUTPUT',
    };
  }

  if (result?.ok) action = result.action;
  else if (result && !result.ok) {
    const kind: TurnAction['kind'] =
      intent.kind === 'generate'
        ? 'generation'
        : intent.kind === 'edit'
          ? 'edit'
          : intent.kind === 'set_controls'
            ? 'settings'
            : 'none';
    action = { kind, failure_code: result.code, use_returned: true };
    blocked = result.code;
    status = result.code === 'invalid' || result.code === 'failed' ? 'failed' : 'blocked';
    reply =
      result.code === 'busy'
        ? TURN_BUSY_REPLY
        : result.code === 'not_set_up'
          ? TURN_NOT_SET_UP_REPLY
          : result.code === 'limit'
            ? turnLimitReply(result.reset_at)
            : result.code === 'consent'
              ? TURN_CONSENT_REPLY
              : TURN_ACTION_FAILED_REPLY;
  }

  // AI3-06: the checked words become the member's reply, with the engine's values written in.
  let figures: ChatFigure[] = [];
  if (cited && cited.guardText && reply === modelReply && guard.ok) {
    reply = cited.text;
    figures = cited.figures;
  }

  return {
    ...base,
    figures,
    step,
    reply,
    intent,
    planned_changes: planned,
    // "What stays" belongs to a plan; a question or an explanation shows none.
    keep: intent.kind === 'ask' || intent.kind === 'explain' ? [] : keep.slice(0, 8),
    action,
    status,
    tools,
    blocked,
    detail,
    run_status: guard.ok ? 'done' : 'blocked_policy',
    error_code: guard.ok ? null : 'POLICY_BLOCKED',
  };
}
