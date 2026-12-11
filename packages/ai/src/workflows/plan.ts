import { WORKFLOWS } from './registry';
import { isProviderStep, type WorkflowId, type WorkflowStep } from './types';

/**
 * AI3-05: what a member asked for, in router words. The turn planner's intent kinds map onto these
 * (`generate` to redesign, `edit` to edit, `explain` and `ask` to question; `set_controls` runs no
 * workflow). Other entries name the studio flows that start without a chat turn.
 */
export type WorkflowIntent =
  | 'generate'
  | 'edit'
  | 'explain'
  | 'ask'
  | 'set_controls'
  | 'furniture'
  | 'spatial'
  | 'moodboard'
  // AI3-07: "Start from an idea" categories other than furniture.
  | 'ceiling'
  | 'wall'
  | 'exterior'
  // AHS-P02.6: model or change a piece of furniture (a part spec proposal, then its preview).
  | 'model';

export interface WorkflowProjectState {
  /** A room photo is on the project. */
  hasPhoto: boolean;
  /** At least one design version exists to change. */
  hasVersion: boolean;
  /** The member typed the room's sizes (the dimensions-first path). */
  hasRoomSizes?: boolean;
}

/**
 * Picks the workflow for an intent and the project's state; null when none applies (a controls
 * change, or a photo flow with no photo yet). Pure.
 */
export function pickWorkflow(
  intent: WorkflowIntent,
  state: WorkflowProjectState,
): WorkflowId | null {
  switch (intent) {
    case 'generate':
      if (state.hasPhoto) return 'room_redesign';
      return state.hasRoomSizes ? 'spatial_plan' : null;
    case 'edit':
      if (state.hasVersion) return 'region_edit';
      return state.hasPhoto ? 'room_redesign' : null;
    case 'explain':
    case 'ask':
      return 'project_question';
    case 'furniture':
      return 'furniture_concept';
    case 'spatial':
      return 'spatial_plan';
    case 'moodboard':
      return 'moodboard';
    case 'ceiling':
      return 'ceiling_concept';
    case 'wall':
      return 'wall_concept';
    case 'exterior':
      return 'exterior_concept';
    case 'model':
      return 'furniture_model_edit';
    case 'set_controls':
      return null;
  }
}

/** An output made earlier: which step made it, from which inputs. */
export interface ExistingOutput {
  step_id: string;
  input_hash: string;
}

export interface WorkflowPlanInput {
  intent: WorkflowIntent;
  state: WorkflowProjectState;
  /** The hash of this request's inputs (the gateway's `input_hash`). */
  inputHash: string;
  /** Per-step input hashes where a step's inputs differ from the request's. */
  stepInputHashes?: Readonly<Record<string, string>>;
  /** Outputs that already exist on this project. */
  existing?: readonly ExistingOutput[];
  /** Optional steps the caller leaves out (a required step here is ignored). */
  omit?: readonly string[];
}

/**
 * * `run`: the step runs now.
 * * `reuse`: a provider step whose output already exists for the same inputs (no second call).
 * * `omitted`: an optional step the caller left out.
 * * `await_human`: the run stops here until a person chooses.
 */
export type PlannedStepAction = 'run' | 'reuse' | 'omitted' | 'await_human';

export interface PlannedStep {
  step: WorkflowStep;
  action: PlannedStepAction;
  input_hash: string;
}

export interface WorkflowPlan {
  workflow: WorkflowId;
  /** The steps up to and including the first human step; nothing after it is planned. */
  steps: PlannedStep[];
  /** The human step the run stops at, or null when the run goes to the end. */
  stopped_at: string | null;
}

/**
 * The step list for one request, or null when no workflow applies. A provider step (`claude`,
 * `gemini`) whose output exists for the same input hash is `reuse`; engine and retrieval steps
 * always run (they are cheap and their data may have changed). The plan ends at the first human
 * step.
 */
export function planWorkflow(input: WorkflowPlanInput): WorkflowPlan | null {
  const id = pickWorkflow(input.intent, input.state);
  return id ? planWorkflowById(id, input) : null;
}

/**
 * AHS-P02.6: the same plan for a workflow named directly. `geometry_preview` has no intent (it
 * starts from a stored piece, not from words), so the executor plans it by id. Same rules as
 * `planWorkflow`: reuse a provider step made with the same inputs, leave out optional steps the
 * caller omits, stop at the first human step.
 */
export function planWorkflowById(
  id: WorkflowId,
  input: Omit<WorkflowPlanInput, 'intent' | 'state'>,
): WorkflowPlan {
  const made = new Set((input.existing ?? []).map((e) => `${e.step_id}\u0000${e.input_hash}`));
  const omit = new Set(input.omit ?? []);
  const steps: PlannedStep[] = [];
  for (const step of WORKFLOWS[id].steps) {
    const hash = input.stepInputHashes?.[step.id] ?? input.inputHash;
    if (step.executor === 'human') {
      steps.push({ step, action: 'await_human', input_hash: hash });
      return { workflow: id, steps, stopped_at: step.id };
    }
    const action: PlannedStepAction =
      step.optional && omit.has(step.id)
        ? 'omitted'
        : isProviderStep(step) && made.has(`${step.id}\u0000${hash}`)
          ? 'reuse'
          : 'run';
    steps.push({ step, action, input_hash: hash });
  }
  return { workflow: id, steps, stopped_at: null };
}

/** The ids of the steps a plan runs now (not reused, omitted or waiting). */
export function stepsToRun(plan: WorkflowPlan): string[] {
  return plan.steps.filter((s) => s.action === 'run').map((s) => s.step.id);
}
