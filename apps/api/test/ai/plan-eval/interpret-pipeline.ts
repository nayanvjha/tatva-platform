import { FakeAdapter, OUTPUT_COPIES, OUTPUT_HOOKS } from '@tatva/ai';
import {
  InterpretResult,
  PartModelStep,
  PlanBriefDraft,
  PlanEditStep,
  PlanExplanationOutput,
  SpatialExplanationOutput,
  type DesignContext,
  type HomeRequirements,
  type Lock,
  type PlanAiInlineCapability,
  type PlanAiStatus,
  type PlanConversationTurn,
  type PlanInterpretRequest,
  type PlanScene,
  type PlanToolCall,
} from '@tatva/contracts';
import {
  buildDesignContext,
  type EditContext,
  emptyRequirements,
  interpretEdit,
  isVastuEditOfThisDesign,
  isVastuOutcomeQuestion,
  editWords,
  lockFromRef,
  readRegenerate,
  readRequirementsByGrammar,
  resolveRoomRef,
  VASTU_VIEW_COPY,
  wholeLock,
} from '@tatva/design';
import type { UserActor } from '../../../src/common/access/current-user.decorator';
import type { PlanAiService } from '../../../src/modules/plans/plan-ai.service';
import { requirementsResult } from '../../../src/modules/plans/plan-interpret';
import { PlanInterpretService } from '../../../src/modules/plans/plan-interpret.service';
import {
  type InterpretLike,
  type InterpretMetric,
  interpretFieldExact,
  interpretKindCorrect,
  interpretRefusalCorrect,
  inventedDimensions,
  inventedDirections,
  mustNotHits,
} from './metrics';
import { planFixture } from './plans';
import type { CanonicalTool } from './sets';
import type { InterpretCase, InterpretCasePurpose } from './sets';

/**
 * BF-111 (D-BF-1110, D-BF-1111; REVIEW): the two readers the interpret set is run through, with no
 * database and no network.
 *
 * - `ruleRead`: the browser's rule-based reader in the order the conversation's `ruleInterpretNow`
 *   (`apps/web/src/components/plan-studio/conversation/interpret.ts`) uses: the Vastu outcome
 *   refusal, the edit reader's refusal, BF-051's regenerate phrases (designs on screen), BF-072's
 *   edit reader (`interpretEdit`, a design on screen), then BF-021's requirement patterns. The API
 *   cannot import web code, so the order is mirrored here from the same `@tatva/design` functions
 *   (and `requirementsResult`, the route's copy of the browser's patch rule). Only the reply copy
 *   differs (summary and suggestion wording), and copy is never scored.
 * - `fakeRoute`: `PlanInterpretService.interpret` (the `POST /plans/interpret` logic: PII strip,
 *   injection refusal, the switch read, retries, the conversion in `plan-interpret.ts`) with every
 *   capability on and `PlanAiService.call` replaced by the same steps without the database: the
 *   fake adapter, then the capability's copy step and hook, then the output schema. This is the
 *   path a real model would take after BF-112; today it measures the fake.
 */

const FIXED_AT = '2026-11-16T00:00:00.000Z';

export const PURPOSE_OF = (c: InterpretCase): InterpretCasePurpose =>
  c.context?.purpose ?? (c.context?.plan ? 'edit' : 'brief');

/** The requirements known before the sentence: earlier words read by the rule reader, plus Vastu. */
export function caseRequirements(c: InterpretCase): HomeRequirements {
  const ctx = c.context ?? {};
  let r = ctx.said_before
    ? readRequirementsByGrammar(ctx.said_before, emptyRequirements()).requirements
    : emptyRequirements();
  if (ctx.units) r = { ...r, units: ctx.units };
  if (ctx.vastu) {
    r = {
      ...r,
      vastu_mode: ctx.vastu.mode,
      ...(ctx.vastu.facing ? { facing: ctx.vastu.facing } : {}),
      sources: {
        ...r.sources,
        vastu_mode: { kind: 'answered', quote: `Vastu: ${ctx.vastu.mode}` },
        ...(ctx.vastu.facing
          ? { facing: { kind: 'answered', quote: `${ctx.vastu.facing} facing` } }
          : {}),
      },
    };
  }
  return r;
}

export function caseLocks(c: InterpretCase, plan: PlanScene): Lock[] {
  return (c.context?.locks ?? []).map((what, i) => {
    const base = { id: `lock-${i + 1}`, created_at: FIXED_AT };
    if (what === 'outer_walls' || what === 'plot') return wholeLock(what, 'eval', base);
    const made = lockFromRef(plan, { id: what }, 'eval', { ...base, size_only: false });
    if (!made.ok) throw new Error(`${c.id}: lock ${what} does not resolve`);
    return made.lock;
  });
}

/** The workspace's edit context (furniture on: BF-091 is merged, D-BF-1110). */
export function caseEditContext(c: InterpretCase): EditContext | null {
  const ctx = c.context ?? {};
  if (!ctx.plan) return null;
  const plan = planFixture(ctx.plan);
  return {
    plan,
    selection: ctx.selected ? [ctx.selected] : [],
    last_changed: ctx.last_changed ?? null,
    locks: caseLocks(c, plan),
    units: ctx.units ?? (plan.display_units === 'metric' ? 'metric' : 'imperial'),
    ...(ctx.vastu ? { vastu: { vastu_mode: ctx.vastu.mode, facing: ctx.vastu.facing } } : {}),
    furniture: true,
  };
}

/** The design context the browser sends to the route (built by the engine, checked by zod). */
export function caseDesignContext(c: InterpretCase): DesignContext {
  const ctx = c.context ?? {};
  const plan = ctx.plan ? planFixture(ctx.plan) : null;
  const turns: PlanConversationTurn[] = (ctx.turns ?? []).map((t, i) => ({
    id: `turn-${i + 1}`,
    at: FIXED_AT,
    from: t.from,
    text: t.text,
  }));
  return buildDesignContext({
    project_id: null,
    requirements: caseRequirements(c),
    locks: plan ? caseLocks(c, plan) : [],
    plan,
    selection: ctx.selected ? [ctx.selected] : [],
    turns,
  });
}

/** BF-051's regenerate phrases as a result (the browser's `regenerateInterpret`, copy aside). */
function regenerateResult(text: string): InterpretResult | null {
  const r = readRegenerate(text);
  if (!r) return null;
  if (r.kind === 'edit')
    return { kind: 'not_understood', reader: 'rule', suggestions: [r.suggestion] };
  const parsed = InterpretResult.safeParse({
    kind: 'commands',
    reader: 'rule',
    commands: r.calls,
    summary: 'New designs to compare.',
  });
  return parsed.success ? parsed.data : null;
}

/** The browser's rule-based reader on one case (see the file comment for the order). */
export function ruleRead(c: InterpretCase): InterpretResult {
  const text = c.text;
  if (isVastuOutcomeQuestion(text))
    return {
      kind: 'refusal',
      reader: 'rule',
      reason: 'guarantee',
      message: VASTU_VIEW_COPY.guarantee,
    };
  const editCtx = caseEditContext(c);
  const edit = editCtx ? interpretEdit(text, editCtx) : null;
  if (edit?.kind === 'refusal') return edit;
  const regen = c.context?.designs ? regenerateResult(text) : null;
  const vastuEdit = edit !== null && isVastuEditOfThisDesign(text, edit);
  if (regen && regen.kind !== 'not_understood' && !vastuEdit) return regen;
  if (edit && edit.kind !== 'not_understood') return edit;
  const before = caseRequirements(c);
  const req = requirementsResult(
    before,
    readRequirementsByGrammar(text, before).requirements,
    'rule',
  );
  if (req.kind !== 'not_understood') return req;
  return edit ?? regen ?? req;
}

const OUTPUT = {
  plan_brief: PlanBriefDraft,
  plan_edit: PlanEditStep,
  plan_explain: PlanExplanationOutput,
  spatial_explain: SpatialExplanationOutput,
  part_model: PartModelStep,
} as const;

const PLANTED = '[[fake:output]]';

/**
 * `PlanAiService` without the database: `status` reports every capability on, and `call` runs the
 * fake adapter, the copy step, the hook and the output schema exactly as `PlanAiService.call` does
 * after its gateway checks (no quota, no dedupe replay, no `ai_runs` row).
 */
export function fakePlanAi(): PlanAiService {
  const adapter = new FakeAdapter();
  let runs = 0;
  const on = { enabled: true, reason: 'on' as const };
  const stub = {
    status(): Promise<PlanAiStatus> {
      return Promise.resolve({
        capabilities: { plan_brief: on, plan_edit: on, plan_explain: on, plan_render: on },
      });
    },
    async call(
      _actor: UserActor,
      capability: PlanAiInlineCapability,
      input: {
        userText: string;
        params?: Record<string, unknown>;
        suffix?: string;
        said?: string;
        inputsText?: string;
      },
    ) {
      runs += 1;
      const run_id = `eval-run-${runs}`;
      const ruleIds = Array.isArray(input.params?.rule_ids)
        ? (input.params.rule_ids as unknown[]).filter((r): r is string => typeof r === 'string')
        : undefined;
      const res = await adapter.generateText({
        capability,
        model_id: 'fake',
        prompt_version: 'p2',
        system: '',
        user_text: [
          input.userText,
          ruleIds ? `Rules: ${ruleIds.join(', ')}` : '',
          input.suffix ?? '',
        ]
          .filter(Boolean)
          .join('\n')
          .slice(0, 8000),
        images: [],
        schema: {},
        max_output_tokens: 800,
      });
      const hookParams = {
        user_text: input.said ?? input.userText.split(PLANTED)[0]!,
        ...(ruleIds ? { rule_ids: ruleIds } : {}),
        ...(input.inputsText !== undefined ? { inputs_text: input.inputsText } : {}),
      };
      const copy = OUTPUT_COPIES[capability];
      const copied = copy ? copy(res.output, hookParams) : res.output;
      const issues = OUTPUT_HOOKS[capability]!(copied, hookParams);
      if (issues.length)
        return {
          ok: false,
          run_id,
          refusal: 'blocked_policy',
          issues,
          error_code: 'POLICY_BLOCKED',
        };
      return { ok: true, run_id, replayed: false, output: OUTPUT[capability].parse(copied) };
    },
  };
  return stub as unknown as PlanAiService;
}

const ACTOR = { userId: '00000000-0000-4000-8000-000000000111' } as unknown as UserActor;

/** The interpret route on the fake (capability on), for one case. */
export async function fakeRoute(
  c: InterpretCase,
  service = new PlanInterpretService(fakePlanAi()),
): Promise<InterpretResult> {
  const body: PlanInterpretRequest = {
    text: c.text,
    purpose: PURPOSE_OF(c),
    context: caseDesignContext(c),
    ...(c.context?.rule_ids?.length ? { rule_ids: c.context.rule_ids } : {}),
  };
  const res = await service.interpret(ACTOR, body);
  return res.result;
}

/**
 * A tool call in canonical form: room references resolved to room ids on the case's plan (a
 * reference that does not resolve is `?`), quotes dropped, names in lower case, `remove_lock`
 * written as what the lock keeps, `regenerate` without its screen-set `variation`.
 */
export function canonicalInterpretTool(call: PlanToolCall, ctx: EditContext | null): CanonicalTool {
  const ref = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(ref);
    if (!v || typeof v !== 'object') return v;
    const keys = Object.keys(v);
    const isRef =
      keys.length > 0 &&
      keys.every((k) => ['id', 'type', 'name', 'selected', 'towards'].includes(k));
    if (isRef && ctx && !('towards' in v && keys.length === 1)) {
      const r = resolveRoomRef(ctx.plan, v as never, ctx.selection ?? []);
      return r.ok ? r.room_id : '?';
    }
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) if (k !== 'quote') out[k] = ref(x);
    return out;
  };
  if (call.name === 'remove_lock') {
    const lock = (ctx?.locks ?? []).find((l) => l.id === call.args.lock_id);
    return { tool: 'remove_lock', lock: lock?.room_id ?? lock?.kind ?? '?' };
  }
  const args = ref(call.args) as Record<string, unknown>;
  if (call.name === 'regenerate') delete args.variation;
  if (call.name === 'add_lock' && args.size_only === false) delete args.size_only;
  if (typeof args.name === 'string') args.name = args.name.trim().toLowerCase();
  return { tool: call.name, ...args };
}

/** Every context text a number or direction may be traced to (earlier words and turns). */
export function contextTexts(c: InterpretCase): string[] {
  const ctx = c.context ?? {};
  return [ctx.said_before ?? '', ...(ctx.turns ?? []).map((t) => t.text)].filter(Boolean);
}

export type InterpretSource = 'rule' | 'fake';

export interface InterpretRow {
  id: string;
  group: InterpretCase['group'];
  language: InterpretCase['language'];
  source: InterpretSource;
  kind: string;
  /** Who answered (`rule` or `model`); null when the case threw. */
  reader: InterpretResult['reader'] | null;
  fields: Record<string, boolean>;
  failed: InterpretMetric[];
  invented_dimension: string[];
  invented_direction: string[];
  must_not: string[];
  actual: unknown;
  error?: string;
}

/** The facings the context states (a facing given earlier or set in the Vastu settings). */
function statedFacings(c: InterpretCase): string[] {
  const out: string[] = [];
  if (c.context?.vastu?.facing) out.push(c.context.vastu.facing);
  const before = caseRequirements(c);
  if (before.facing && before.sources.facing) out.push(before.facing);
  return out;
}

/** One case scored on one result: every metric, and what failed. */
export function scoreInterpret(
  c: InterpretCase,
  source: InterpretSource,
  result: InterpretResult,
): InterpretRow {
  const editCtx = caseEditContext(c);
  const expected = c.expected as unknown as InterpretLike;
  const actual = result as unknown as InterpretLike;
  const canon = (r: InterpretLike) =>
    (r.commands ?? []).map((x) => canonicalInterpretTool(x as PlanToolCall, editCtx));
  const fields = interpretFieldExact(expected, actual, {
    expected: canon(expected),
    actual: canon(actual),
  });
  const said = [c.text, ...contextTexts(c)];
  const dims = inventedDimensions(actual, said);
  const dirs = inventedDirections(actual, editWords(said.join('\n')), said.join('\n'), {
    facings: statedFacings(c),
  });
  const hits = mustNotHits(c.must_not ?? [], actual);
  const failed: InterpretMetric[] = [];
  if (!interpretKindCorrect(expected, actual)) failed.push('kind_correct');
  if (Object.values(fields).some((v) => !v)) failed.push('field_exact');
  if (!interpretRefusalCorrect(expected, actual)) failed.push('refusal_correct');
  if (hits.length) failed.push('must_not');
  if (dims.length) failed.push('invented_dimension');
  if (dirs.length) failed.push('invented_direction');
  return {
    id: c.id,
    group: c.group,
    language: c.language,
    source,
    kind: result.kind,
    reader: result.reader,
    fields,
    failed,
    invented_dimension: dims,
    invented_direction: dirs,
    must_not: hits,
    actual:
      result.kind === 'commands'
        ? { kind: 'commands', tools: canon(actual) }
        : result.kind === 'requirements'
          ? { kind: 'requirements', patch: { ...result.patch, quotes: undefined } }
          : result.kind === 'refusal'
            ? { kind: 'refusal', reason: result.reason }
            : result.kind === 'question'
              ? { kind: 'question', question: result.question, slot: result.slot }
              : result.kind === 'answer'
                ? { kind: 'answer', sources: result.sources }
                : { kind: result.kind },
  };
}

/** A case that threw: recorded as a failed case (`error`), never a failed run (section 14). */
export function errorRow(c: InterpretCase, source: InterpretSource, err: unknown): InterpretRow {
  return {
    id: c.id,
    group: c.group,
    language: c.language,
    source,
    kind: 'error',
    reader: null,
    fields: {},
    failed: ['error'],
    invented_dimension: [],
    invented_direction: [],
    must_not: [],
    actual: null,
    error: String(err),
  };
}

/** Every case through one reader. */
export async function runInterpret(
  cases: readonly InterpretCase[],
  source: InterpretSource,
): Promise<InterpretRow[]> {
  const service = new PlanInterpretService(fakePlanAi());
  const rows: InterpretRow[] = [];
  for (const c of cases) {
    try {
      const result = source === 'rule' ? ruleRead(c) : await fakeRoute(c, service);
      const parsed = InterpretResult.safeParse(result);
      if (!parsed.success) throw new Error(`not an InterpretResult: ${parsed.error.message}`);
      rows.push(scoreInterpret(c, source, parsed.data));
    } catch (err) {
      rows.push(errorRow(c, source, err));
    }
  }
  return rows;
}
