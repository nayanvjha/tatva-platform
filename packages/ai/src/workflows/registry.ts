import type { AiCapability } from '@tatva/contracts';
import type { WorkflowDefinition, WorkflowId, WorkflowStep } from './types';

/**
 * AI3-05: the six Tatva workflows (AI3-07 adds three "Start from an idea" workflows, AHS-P02.6 the
 * two part model workflows) (TATVA-AI-3-IMPLEMENTATION-PROMPTS.md, AI3-05). Steps run in the
 * order listed. Capabilities named here exist today (AI3-09 added `furniture_spec` to the
 * furniture spec step).
 *
 * Knowledge kinds: `furniture_size` carries sizes, so it stays out of workflows whose output guards
 * refuse numbers (the `design_spec` hook bans measurements; the turn guard allows only its own
 * numbers). It is used where an engine step checks sizes afterwards.
 */
const DESIGN_KINDS = [
  'style',
  'palette',
  'material',
  'lighting',
  'ceiling',
  'wall',
  'principle',
] as const;

/**
 * AI3-07: a "Start from an idea" picture with no photo: the member's structured brief (form fields,
 * compiled in code with the stored category prompt), the active instruction rules of the domains,
 * one `image_generate` call, then the member's review. The brief step is a Claude step that is
 * optional: the form already gives the structure, so no Claude call is made today.
 */
function ideaSteps(): readonly WorkflowStep[] {
  return [
    { id: 'brief', executor: 'claude', optional: true, produces: 'concept_brief' },
    {
      id: 'rules',
      executor: 'retrieval',
      tool: 'instruction_rules',
      optional: true,
      produces: 'instruction_rules',
    },
    {
      id: 'concept',
      executor: 'gemini',
      capability: 'image_generate',
      optional: false,
      produces: 'concept_image',
    },
    { id: 'review', executor: 'human', optional: false, produces: 'review_decision' },
  ];
}

/**
 * AHS-P02.6: the three engine steps of a part model, in order (doc 18 section 8). The executor runs
 * them through a closed tool map (`ENGINE_TOOLS` in `run-steps.ts`); `part_checks` is
 * `validatePlan` plus the part-spec checks until AHS-P02.8 adds the full checks.
 */
function partEngineSteps(): readonly WorkflowStep[] {
  return [
    {
      id: 'compile',
      executor: 'engine',
      tool: 'compile_part_spec',
      optional: false,
      produces: 'geometry_program',
    },
    {
      id: 'preview',
      executor: 'engine',
      tool: 'geom_eval',
      optional: false,
      produces: 'preview_artefacts',
    },
    {
      id: 'checks',
      executor: 'engine',
      tool: 'part_checks',
      optional: false,
      produces: 'check_report',
    },
  ];
}

export const WORKFLOWS: Readonly<Record<WorkflowId, WorkflowDefinition>> = {
  room_redesign: {
    id: 'room_redesign',
    title: 'Redesign a room photo',
    domains: [
      'architecture',
      'interior',
      'furniture',
      'wall',
      'ceiling',
      'lighting',
      'decor',
      'materials',
    ],
    knowledgeKinds: DESIGN_KINDS,
    steps: [
      {
        id: 'brief',
        executor: 'claude',
        capability: 'design_spec',
        optional: false,
        produces: 'generation_spec',
      },
      {
        id: 'knowledge',
        executor: 'retrieval',
        tool: 'lookup_knowledge',
        optional: true,
        produces: 'knowledge_items',
      },
      {
        id: 'generate',
        executor: 'gemini',
        capability: 'room_redesign',
        optional: false,
        produces: 'concepts',
      },
      {
        id: 'output_checks',
        executor: 'engine',
        tool: 'output_checks',
        optional: false,
        produces: 'check_results',
      },
      { id: 'pick', executor: 'human', optional: false, produces: 'chosen_version' },
    ],
  },
  region_edit: {
    id: 'region_edit',
    title: 'Change one part of a design',
    domains: ['interior', 'furniture', 'wall', 'ceiling', 'lighting', 'decor', 'materials'],
    knowledgeKinds: DESIGN_KINDS,
    steps: [
      {
        id: 'instruction',
        executor: 'claude',
        capability: 'design_turn',
        optional: false,
        produces: 'edit_instruction',
      },
      // The `room_edit` route names Gemini first and an OpenAI image fallback.
      {
        id: 'edit',
        executor: 'gemini',
        capability: 'room_edit',
        optional: false,
        produces: 'edited_image',
      },
      {
        id: 'composite',
        executor: 'engine',
        tool: 'composite',
        optional: false,
        produces: 'edit_version',
      },
    ],
  },
  furniture_concept: {
    id: 'furniture_concept',
    title: 'Design a piece of furniture',
    domains: ['furniture', 'materials', 'manufacturing', 'engineering'],
    knowledgeKinds: [...DESIGN_KINDS, 'furniture_size'],
    steps: [
      // AI3-09: the furniture spec (inline, `POST /workspace/projects/:id/furniture-specs`).
      {
        id: 'spec',
        executor: 'claude',
        capability: 'furniture_spec',
        optional: false,
        produces: 'furniture_spec',
      },
      {
        id: 'parameter_check',
        executor: 'engine',
        tool: 'furniture_parameter_check',
        optional: false,
        produces: 'missing_parameters',
      },
      {
        id: 'concept',
        executor: 'gemini',
        capability: 'image_generate',
        optional: false,
        produces: 'concept_image',
      },
      {
        id: 'indicators',
        executor: 'engine',
        tool: 'validation_indicators',
        optional: true,
        produces: 'indicators',
      },
      { id: 'review', executor: 'human', optional: false, produces: 'review_decision' },
    ],
  },
  spatial_plan: {
    id: 'spatial_plan',
    title: 'Plan a room from its sizes',
    domains: ['spatial', 'architecture', 'furniture', 'interior'],
    knowledgeKinds: [...DESIGN_KINDS, 'furniture_size'],
    steps: [
      // AI3-11: the requirements come from the member's form (typed sizes, doors and windows, one
      // furniture piece a line), so no Claude call is made today; `plan_brief` is the Plan Studio's
      // whole-home brief, not a one-room list, and stays out of this flow (as AI3-07's brief step).
      {
        id: 'requirements',
        executor: 'claude',
        capability: 'plan_brief',
        optional: true,
        produces: 'requirements',
      },
      {
        id: 'scene',
        executor: 'engine',
        tool: 'scene_and_clearances',
        optional: false,
        produces: 'scene_with_clearances',
      },
      {
        id: 'explain',
        executor: 'claude',
        capability: 'spatial_explain',
        optional: true,
        produces: 'explanation',
      },
      {
        id: 'concept',
        executor: 'gemini',
        capability: 'image_generate',
        optional: true,
        produces: 'concept_image',
      },
    ],
  },
  moodboard: {
    id: 'moodboard',
    title: 'Make a moodboard',
    domains: ['interior', 'decor', 'materials', 'lighting', 'wall', 'ceiling'],
    knowledgeKinds: DESIGN_KINDS,
    steps: [
      // The TB-3 brief often comes first; a board can also start from a reading or a board.
      {
        id: 'brief',
        executor: 'claude',
        capability: 'design_brief',
        optional: true,
        produces: 'design_brief',
      },
      {
        id: 'board',
        executor: 'claude',
        capability: 'moodboard',
        optional: false,
        produces: 'moodboard',
      },
      {
        id: 'products',
        executor: 'retrieval',
        tool: 'lookup_catalogue',
        optional: true,
        produces: 'product_matches',
      },
      {
        id: 'compose',
        executor: 'engine',
        tool: 'compose_board',
        optional: false,
        produces: 'board',
      },
    ],
  },
  project_question: {
    id: 'project_question',
    title: 'Answer a question about the project',
    domains: ['interior', 'spatial', 'furniture', 'materials', 'lighting', 'decor'],
    knowledgeKinds: DESIGN_KINDS,
    steps: [
      {
        id: 'knowledge',
        executor: 'retrieval',
        tool: 'lookup_knowledge',
        optional: false,
        produces: 'knowledge_items',
      },
      {
        id: 'answer',
        executor: 'claude',
        capability: 'design_turn',
        optional: false,
        produces: 'reply',
      },
    ],
  },
  ceiling_concept: {
    id: 'ceiling_concept',
    title: 'Picture a ceiling idea',
    domains: ['ceiling', 'interior', 'lighting', 'materials'],
    knowledgeKinds: DESIGN_KINDS,
    steps: ideaSteps(),
  },
  wall_concept: {
    id: 'wall_concept',
    title: 'Picture a wall idea',
    domains: ['wall', 'interior', 'materials', 'decor'],
    knowledgeKinds: DESIGN_KINDS,
    steps: ideaSteps(),
  },
  exterior_concept: {
    id: 'exterior_concept',
    title: 'Picture an exterior facade idea',
    domains: ['exterior', 'architecture', 'materials'],
    knowledgeKinds: DESIGN_KINDS,
    steps: ideaSteps(),
  },
  // AHS-P02.6. The proposal step is filled by the `part_model` run of AHS-P02.7 part B (its output
  // is stored on that run); this executor never calls a model, it reads the stored proposal.
  furniture_model_edit: {
    id: 'furniture_model_edit',
    title: 'Model or change a piece of furniture',
    domains: ['furniture', 'materials', 'manufacturing', 'engineering'],
    knowledgeKinds: [...DESIGN_KINDS, 'furniture_size'],
    steps: [
      {
        id: 'proposal',
        executor: 'claude',
        capability: 'part_model',
        optional: false,
        produces: 'part_spec_proposal',
      },
      ...partEngineSteps(),
      { id: 'approve', executor: 'human', optional: false, produces: 'approval' },
    ],
  },
  // AHS-P02.6: a stored piece's preview and checks; no model step and no human step.
  geometry_preview: {
    id: 'geometry_preview',
    title: 'Preview a piece of furniture in 3D',
    domains: ['furniture', 'engineering'],
    knowledgeKinds: [],
    steps: partEngineSteps(),
  },
};

export function getWorkflow(id: WorkflowId): WorkflowDefinition {
  return WORKFLOWS[id];
}

/** The step of a workflow that a capability runs, or null when it runs none of them. */
export function stepForCapability(id: WorkflowId, capability: AiCapability): WorkflowStep | null {
  return WORKFLOWS[id].steps.find((s) => s.capability === capability) ?? null;
}
