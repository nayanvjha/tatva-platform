import { z } from './zod';

/**
 * AI3-05 (TATVA-DOCS/43-TATVA-AI-3): the workflow context switch, `ai.workflows.context` (seed 095).
 *
 * When `enabled` is true, the capabilities listed in `capabilities` add one context block to their
 * system text: the active instruction rules of the workflow's domains (`ai_rules`, kind
 * `instruction`, status `active`) and the top knowledge items for the request (`knowledge_items`,
 * status `active`). Off by seed, so live prompts stay byte-identical until staff switch it on through
 * `POST /admin/ai/settings` (`workflow_context`).
 */
export const AiWorkflowContextCapability = z.enum([
  'design_turn',
  'design_spec',
  'moodboard',
  'design_brief',
]);
export type AiWorkflowContextCapability = z.infer<typeof AiWorkflowContextCapability>;

export const AiWorkflowsContextSetting = z
  .object({
    enabled: z.boolean(),
    capabilities: z
      .array(AiWorkflowContextCapability)
      .max(AiWorkflowContextCapability.options.length),
    /**
     * IE-M4: also add the approved design relations (`knowledge_relations`) of the request's style,
     * materials and room, each with its explanation. Absent or false means off (seed 100 has no
     * field). Only applies to a capability the switch above already covers.
     */
    relations: z.boolean().optional(),
  })
  .strict();
export type AiWorkflowsContextSetting = z.infer<typeof AiWorkflowsContextSetting>;

/** The seeded value (seed 095): off for every capability. */
export const AI_WORKFLOWS_CONTEXT_OFF: AiWorkflowsContextSetting = {
  enabled: false,
  capabilities: [],
};
