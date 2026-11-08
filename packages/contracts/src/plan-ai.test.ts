import { describe, expect, it } from 'vitest';
import {
  AdminAiSettings,
  AiCapabilitiesSetting,
  AiCapability,
  AiCapabilityLive,
  PlanAiCapability,
  PlanAiStatus,
  PlanBriefDraftOutput,
  PlanEditStepOutput,
  PlanExplanationOutput,
} from './index';
import { z } from './zod';

/** DS-042 (D-DS-200, D-DS-201): the Studio capabilities and their placeholder shapes. */

const emptyDraft = {
  home: null,
  bedrooms: null,
  bathrooms: null,
  kitchen: null,
  extras: [],
  priorities: [],
  vastu: null,
  told: { plot: null, facing: null, budget: null },
  questions: [],
  flags: { injection_suspected: false },
};

describe('Studio AI capabilities (DS-042)', () => {
  it('adds the four Studio values to AiCapability and leaves AiCapabilityLive unchanged', () => {
    for (const c of PlanAiCapability.options) expect(AiCapability.options).toContain(c);
    expect(AiCapability.options).toHaveLength(12);
    expect(AiCapabilityLive.options).toEqual([
      'room_analysis',
      'room_redesign',
      'design_brief',
      'moodboard',
    ]);
  });

  it('accepts a stored ai.capabilities value without the new keys (missing reads as off)', () => {
    const stored = {
      room_analysis: false,
      design_brief: false,
      room_redesign: false,
      moodboard: false,
      design_assistant: false,
    };
    const parsed = AiCapabilitiesSetting.parse(stored);
    expect(parsed.plan_brief).toBeUndefined();
    expect(AiCapabilitiesSetting.parse({ ...stored, plan_render: false }).plan_render).toBe(false);
    expect(AiCapabilitiesSetting.safeParse({ ...stored, plan_unknown: false }).success).toBe(false);
  });

  it('lets staff pause every capability', () => {
    expect(AdminAiSettings.safeParse({ paused_capabilities: AiCapability.options }).success).toBe(
      true,
    );
  });

  it('keeps the output shapes strict and free of coordinate keys', () => {
    expect(PlanBriefDraftOutput.safeParse(emptyDraft).success).toBe(true);
    expect(PlanBriefDraftOutput.safeParse({ ...emptyDraft, plot_width_mm: 9000 }).success).toBe(
      false,
    );
    expect(
      PlanBriefDraftOutput.safeParse({ ...emptyDraft, told: { plot: null, facing: null } }).success,
    ).toBe(false);
    const step = { reply: 'Noted.', tools: [], flags: { injection_suspected: false } };
    expect(PlanEditStepOutput.safeParse(step).success).toBe(true);
    expect(
      PlanEditStepOutput.safeParse({
        ...step,
        tools: [{ name: 'move_wall', args: { wall_id: 'w1', x: 1.5 } }],
      }).success,
    ).toBe(false);
    expect(
      PlanExplanationOutput.safeParse({
        explanations: [{ rule_id: 'room.min_area', text: 'This room is small for a bedroom.' }],
        flags: { injection_suspected: false },
      }).success,
    ).toBe(true);
    for (const schema of [PlanBriefDraftOutput, PlanEditStepOutput, PlanExplanationOutput]) {
      const keys = JSON.stringify(z.toJSONSchema(schema));
      expect(keys).not.toMatch(/"(?:x|y|z|[a-z_]*_mm|rotation(?:_deg)?|position)"/);
    }
  });

  it('describes every Studio capability in PlanAiStatus', () => {
    const off = { enabled: false, reason: 'capability_off' as const };
    expect(
      PlanAiStatus.parse({
        capabilities: { plan_brief: off, plan_edit: off, plan_explain: off, plan_render: off },
      }),
    ).toBeTruthy();
    expect(
      PlanAiStatus.safeParse({ capabilities: { plan_brief: off, plan_edit: off } }).success,
    ).toBe(false);
  });
});
