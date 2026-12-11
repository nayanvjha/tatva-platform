import type { AiCapability, AiRuleDomain, KnowledgeKind } from '@tatva/contracts';

/**
 * AI3-05 (TATVA-DOCS/43-TATVA-AI-3, strategy section 3): a Tatva workflow is a typed list of steps,
 * each naming who runs it. This is the one place that says which kind of model does what; the model
 * ids still come only from `ai.routes` (a step names a capability, the route names the model).
 *
 * * `claude`: a text step on Claude through an existing capability.
 * * `gemini`: an image step through an existing image capability (its route may fall back to
 *   another image provider, as `room_edit` does today).
 * * `engine`: deterministic Tatva code (sizes, clearances, composites, checks).
 * * `retrieval`: a read of Tatva's own data (knowledge items, catalogue rows).
 * * `human`: a member or professional choice; a run stops here.
 */
export type WorkflowExecutor = 'claude' | 'gemini' | 'engine' | 'retrieval' | 'human';

export const WORKFLOW_IDS = [
  'room_redesign',
  'region_edit',
  'furniture_concept',
  'spatial_plan',
  'moodboard',
  'project_question',
  // AI3-07: "Start from an idea" (text to image) for ceilings, walls and exteriors; furniture
  // concepts use `furniture_concept` above.
  'ceiling_concept',
  'wall_concept',
  'exterior_concept',
  // AHS-P02.6: model or change a piece of furniture as a part spec (doc 18 section 8), and the
  // engine-only 3D preview of a stored piece. The first workflows the engine-step executor runs.
  'furniture_model_edit',
  'geometry_preview',
] as const;
export type WorkflowId = (typeof WORKFLOW_IDS)[number];

export interface WorkflowStep {
  /** Unique within its workflow, lower snake case; recorded on `ai_run_events`. */
  id: string;
  executor: WorkflowExecutor;
  /** The capability that runs a `claude` or `gemini` step (its route picks the model). */
  capability?: AiCapability;
  /** The engine or retrieval tool that runs an `engine` or `retrieval` step. */
  tool?: string;
  /** The step may be left out without breaking the steps after it. */
  optional: boolean;
  /** What the step makes, named for the step after it and for the "already made" check. */
  produces: string;
}

export interface WorkflowDefinition {
  id: WorkflowId;
  /** Plain words for staff screens and logs. */
  title: string;
  /** Rulebook domains whose active instruction rules apply to this workflow's Claude steps. */
  domains: readonly AiRuleDomain[];
  /**
   * Knowledge kinds this workflow may put in a prompt. Kinds that carry sizes stay out of
   * workflows whose output guards refuse numbers the engine did not compute.
   */
  knowledgeKinds: readonly KnowledgeKind[];
  steps: readonly WorkflowStep[];
}

/** A provider step costs a model call: it is the only kind the "already made" rule skips. */
export function isProviderStep(step: WorkflowStep): boolean {
  return step.executor === 'claude' || step.executor === 'gemini';
}
