import type {
  AdaptCandidateV2,
  AssistantAsk,
  AssistantBrief,
  AssistantLayoutsResult,
  AssistantNumber,
  AssistantToolCall,
  AssistantToolName,
  BriefConflict,
  BriefPatch,
  DesignDna,
  DesignSceneAny,
  LibraryItem,
  ValidationReport,
  WallSide,
} from '@tatva/contracts';
import { ADAPT_METHOD, adaptRoom } from './adapt';
import {
  type BriefPatchResult,
  applyBriefPatch,
  briefNumbers,
  checkBriefConflicts,
  conflictNumbers,
  weightsScore,
} from './brief';
import { upgradeScene } from './outline';
import { type QuantityLine, quantities } from './quantities';
import { type RuleSet, rulesForScene } from './rules';
import { type BenchProposal, proposeBenchOptions } from './sizing';
import { validateScene } from './validate';

/**
 * TB-9 tools facade (D-TB-72; 27/04 section 5). Typed, pure wrappers over the engine for the
 * assistant's orchestrator. Every tool returns its result and the numbers it produced, each with a
 * unit and a source, for the number guard. No tool changes the scene: there is no approve, save,
 * move, add or resize tool, and layouts come only from `adaptRoom` as proposals (AC-05).
 */

export const ASSISTANT_TOOLS: readonly AssistantToolName[] = [
  'get_project_state',
  'update_brief',
  'ask_user',
  'check_conflicts',
  'propose_layouts',
  'propose_bench_options',
  'validate_scene',
  'compute_quantities',
];

export interface ToolContext {
  /** The project's current saved scene, or null when the project has no room yet. */
  scene: DesignSceneAny | null;
  brief: AssistantBrief;
  /** This turn's member text: the only place a told length may come from. */
  memberText: string;
  rules?: RuleSet;
  dna?: DesignDna | null;
  library?: readonly LibraryItem[];
}

export type ToolOutput<T> =
  | { status: 'ok'; result: T; numbers: AssistantNumber[] }
  | { status: 'needs_input'; result: null; missing: string[]; reason: string; numbers: [] }
  | {
      status: 'refused';
      result: { conflicts: BriefConflict[] };
      reason: string;
      numbers: AssistantNumber[];
    };

const ok = <T>(result: T, numbers: AssistantNumber[]): ToolOutput<T> => ({
  status: 'ok',
  result,
  numbers,
});
const needsRoom = <T>(): ToolOutput<T> => ({
  status: 'needs_input',
  result: null,
  missing: ['room'],
  reason: 'This project has no room yet. Draw the room first.',
  numbers: [],
});
const mm = (value: number, source: string): AssistantNumber => ({
  value: Math.round(value),
  unit: 'mm',
  source,
});
const nos = (value: number, source: string): AssistantNumber => ({ value, unit: 'nos', source });

// ---------------------------------------------------------------------------------------------

export interface ProjectState {
  room: {
    schema_version: 1 | 2;
    name: string;
    room_type: string;
    width_mm: number;
    depth_mm: number;
    ceiling_height_mm: number;
    states: { width: string; depth: string; ceiling_height: string };
    openings: { id: string; kind: 'door' | 'window'; wall: WallSide; width_mm: number }[];
    objects: { id: string; label: string; category: string; locked: boolean }[];
  } | null;
  brief: AssistantBrief;
}

export function getProjectState(ctx: ToolContext): ToolOutput<ProjectState> {
  const s = ctx.scene;
  const numbers = briefNumbers(ctx.brief);
  if (!s) return ok({ room: null, brief: ctx.brief }, numbers);
  const r = s.room;
  numbers.push(
    mm(r.width.value_mm, 'room width'),
    mm(r.depth.value_mm, 'room depth'),
    mm(r.ceiling_height.value_mm, 'room ceiling height'),
    ...r.openings.map((o) => mm(o.width.value_mm, `${o.id} width`)),
    ...s.objects.flatMap((o) => [mm(o.width_mm, `${o.id} width`), mm(o.depth_mm, `${o.id} depth`)]),
    nos(r.openings.length, 'openings'),
    nos(s.objects.length, 'pieces in the room'),
  );
  return ok(
    {
      room: {
        schema_version: s.schema_version,
        name: r.name,
        room_type: r.room_type,
        width_mm: r.width.value_mm,
        depth_mm: r.depth.value_mm,
        ceiling_height_mm: r.ceiling_height.value_mm,
        states: {
          width: r.width.state,
          depth: r.depth.state,
          ceiling_height: r.ceiling_height.state,
        },
        openings: r.openings.map((o) => ({
          id: o.id,
          kind: o.kind,
          wall: o.wall,
          width_mm: o.width.value_mm,
        })),
        objects: s.objects.map((o) => ({
          id: o.id,
          label: o.label,
          category: o.category,
          locked: o.locked,
        })),
      },
      brief: ctx.brief,
    },
    numbers,
  );
}

/** Merges a patch into the brief (a new brief; the context is not changed). */
export function updateBrief(ctx: ToolContext, patch: BriefPatch): ToolOutput<BriefPatchResult> {
  const res = applyBriefPatch(ctx.brief, patch, ctx.memberText);
  return ok(res, briefNumbers(res.brief));
}

export function askUser(_ctx: ToolContext, ask: AssistantAsk): ToolOutput<AssistantAsk> {
  return ok({ question: ask.question, suggestions: [...ask.suggestions] }, []);
}

export function checkConflicts(ctx: ToolContext): ToolOutput<{ conflicts: BriefConflict[] }> {
  if (!ctx.scene) return needsRoom();
  const conflicts = checkBriefConflicts(ctx.brief, ctx.scene, {
    rules: ctx.rules ?? rulesForScene(ctx.scene),
    ...(ctx.library ? { library: ctx.library } : {}),
  });
  return ok({ conflicts }, [...conflictNumbers(conflicts), nos(conflicts.length, 'conflicts')]);
}

/**
 * Layouts from `adaptRoom`, ranked with the brief's weights, as the v2 result shape (a v1 room is
 * upgraded losslessly). With conflicts open the tool refuses unless `anyway` is set; then the open
 * conflicts travel with the proposal (D-TB-71).
 */
export function proposeLayouts(
  ctx: ToolContext,
  args: { anyway?: boolean } = {},
): ToolOutput<AssistantLayoutsResult> {
  if (!ctx.scene) return needsRoom();
  const rules = ctx.rules ?? rulesForScene(ctx.scene);
  const conflicts = checkBriefConflicts(ctx.brief, ctx.scene, {
    rules,
    ...(ctx.library ? { library: ctx.library } : {}),
  });
  if (conflicts.length && !args.anyway) {
    return {
      status: 'refused',
      result: { conflicts },
      reason: 'open_conflicts',
      numbers: conflictNumbers(conflicts),
    };
  }
  const candidates = adaptRoom(ctx.scene, {
    dna: ctx.dna ?? null,
    rules,
    weights: ctx.brief.weights,
    people: ctx.brief.people,
    ...(ctx.library ? { library: ctx.library } : {}),
  });
  const v2: AdaptCandidateV2[] = candidates.map((c) => ({ ...c, scene: upgradeScene(c.scene) }));
  const numbers: AssistantNumber[] = [
    nos(v2.length, 'layouts proposed'),
    ...conflictNumbers(conflicts),
  ];
  for (const c of v2) {
    numbers.push(
      nos(c.validation.errors, `${c.strategy} errors`),
      nos(c.validation.warnings, `${c.strategy} warnings`),
      ...c.scene.objects.flatMap((o) => [
        mm(o.width_mm, `${c.strategy} ${o.id} width`),
        mm(o.depth_mm, `${c.strategy} ${o.id} depth`),
      ]),
    );
  }
  return ok(
    {
      method: ADAPT_METHOD,
      dna: ctx.dna ?? null,
      candidates: v2,
      weights: ctx.brief.weights,
      conflicts,
      anyway: conflicts.length > 0,
    },
    numbers,
  );
}

export function proposeBench(
  ctx: ToolContext,
  args: { wall: WallSide; users?: number; storage?: boolean },
): ToolOutput<BenchProposal> {
  if (!ctx.scene) return needsRoom();
  const p = proposeBenchOptions(ctx.scene, {
    wall: args.wall,
    ...(args.users !== undefined ? { users: args.users } : {}),
    ...(args.storage !== undefined ? { storage: args.storage } : {}),
    rules: ctx.rules ?? rulesForScene(ctx.scene),
  });
  const numbers: AssistantNumber[] = [
    mm(p.wall_length_mm, `${p.wall} wall length`),
    mm(p.free_run_mm, `${p.wall} wall free run`),
    nos(p.users, 'bench users'),
  ];
  for (const o of p.options) {
    numbers.push(
      mm(o.length_mm, `bench ${o.key} length`),
      mm(o.depth_mm, `bench ${o.key} depth`),
      mm(o.seat_height_mm, `bench ${o.key} seat height`),
      nos(o.seats_comfortable, `bench ${o.key} seats comfortable`),
      nos(o.seats_tight, `bench ${o.key} seats tight`),
    );
    if (o.front_clear_mm !== null) numbers.push(mm(o.front_clear_mm, `bench ${o.key} front clear`));
    if (o.shortfall_mm !== null) numbers.push(mm(o.shortfall_mm, `bench ${o.key} shortfall`));
  }
  return ok(p, numbers);
}

export function validateTool(ctx: ToolContext): ToolOutput<ValidationReport> {
  if (!ctx.scene) return needsRoom();
  const report = validateScene(ctx.scene, { rules: ctx.rules ?? rulesForScene(ctx.scene) });
  const numbers: AssistantNumber[] = [
    nos(report.errors, 'validator errors'),
    nos(report.warnings, 'validator warnings'),
  ];
  for (const f of report.findings) {
    if (f.measured_mm !== null && f.measured_mm !== undefined)
      numbers.push(mm(f.measured_mm, `${f.rule_id} measured`));
    if (f.required_mm !== null && f.required_mm !== undefined)
      numbers.push(mm(f.required_mm, `${f.rule_id} required`));
  }
  return ok(report, numbers);
}

export function computeQuantities(ctx: ToolContext): ToolOutput<QuantityLine[]> {
  if (!ctx.scene) return needsRoom();
  const lines = quantities(ctx.scene);
  const unit = (u: QuantityLine['unit']): AssistantNumber['unit'] =>
    u === 'm²' ? 'm2' : u === 'm' ? 'm' : 'nos';
  return ok(
    lines,
    lines.map((l) => ({ value: l.quantity, unit: unit(l.unit), source: `quantity ${l.id}` })),
  );
}

/** The weighted score of each candidate, for the orchestrator's summary (not shown as a number). */
export function layoutScores(result: AssistantLayoutsResult, people: number | null = null) {
  return result.candidates.map((c) => ({
    strategy: c.strategy,
    ...weightsScore(c.scene, result.weights, people),
  }));
}

/** Runs one typed tool call. Exhaustive over `AssistantToolCall`. */
export function runTool(call: AssistantToolCall, ctx: ToolContext): ToolOutput<unknown> {
  switch (call.tool) {
    case 'get_project_state':
      return getProjectState(ctx);
    case 'update_brief':
      return updateBrief(ctx, call.patch);
    case 'ask_user':
      return askUser(ctx, call.ask);
    case 'check_conflicts':
      return checkConflicts(ctx);
    case 'propose_layouts':
      return proposeLayouts(ctx, call.anyway !== undefined ? { anyway: call.anyway } : {});
    case 'propose_bench_options':
      return proposeBench(ctx, {
        wall: call.wall,
        ...(call.users !== undefined ? { users: call.users } : {}),
        ...(call.storage !== undefined ? { storage: call.storage } : {}),
      });
    case 'validate_scene':
      return validateTool(ctx);
    case 'compute_quantities':
      return computeQuantities(ctx);
  }
}
