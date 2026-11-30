import { describe, expect, it } from 'vitest';
import { DesignOutputStatus } from './design-status';
import {
  AI_PICTURE_FOOTER,
  OUTPUT_LEVEL_LABELS,
  OutputLevel,
  PlanVersionStatus,
  outputLevel,
} from './output-level';

describe('outputLevel (W1.01)', () => {
  it('a Tatva AI picture is level 1 whatever else is said', () => {
    for (const designStatus of DesignOutputStatus.options)
      for (const planStatus of PlanVersionStatus.options)
        expect(
          outputLevel({ madeWithAi: true, designStatus, planStatus, hasApproval: true }),
        ).toEqual({ output_level: 1, output_level_reason: 'Made with Tatva AI' });
  });

  it.each([
    ['visual_concept', 1],
    ['preliminary_design', 2],
    ['dimensioned_design', 2],
    ['auto_checked', 3],
    ['professionally_reviewed', 3],
    ['approved_for_production', 3],
  ] as const)('design status %s without an approval is level %i', (designStatus, level) => {
    expect(outputLevel({ designStatus }).output_level).toBe(level);
  });

  it.each([
    ['ai_generated', 2],
    ['user_edited', 2],
    ['rule_checked', 2],
    ['geometry_validated', 3],
    ['professionally_reviewed', 3],
    ['site_verified', 3],
    ['execution_approved', 3],
  ] as const)('plan status %s without an approval is level %i', (planStatus, level) => {
    expect(outputLevel({ planStatus }).output_level).toBe(level);
  });

  it('AC-03: professionally_reviewed with no approval is 3, "No professional approval recorded"', () => {
    expect(outputLevel({ planStatus: 'professionally_reviewed', hasApproval: false })).toEqual({
      output_level: 3,
      output_level_reason: 'No professional approval recorded',
    });
  });

  it('level 4 needs an approvals row', () => {
    expect(outputLevel({ planStatus: 'execution_approved', hasApproval: true })).toEqual({
      output_level: 4,
      output_level_reason: 'Professional approval recorded',
    });
    // An approval never lifts a lower status.
    expect(outputLevel({ planStatus: 'user_edited', hasApproval: true }).output_level).toBe(2);
  });

  it('AC-06: missing or unknown input is level 1 "Not checked", never higher', () => {
    expect(outputLevel({})).toEqual({ output_level: 1, output_level_reason: 'Not checked' });
    expect(outputLevel({ planStatus: null })).toEqual(outputLevel({}));
    expect(outputLevel({ planStatus: 'architect_says_ok', hasApproval: true }).output_level).toBe(
      1,
    );
  });

  it('the lower of a design and a plan level wins', () => {
    expect(
      outputLevel({ designStatus: 'visual_concept', planStatus: 'geometry_validated' })
        .output_level,
    ).toBe(1);
    expect(
      outputLevel({ designStatus: 'auto_checked', planStatus: 'user_edited' }).output_level,
    ).toBe(2);
  });

  it('never returns level 5 yet, and labels say Tatva AI, never bare AI', () => {
    expect(OutputLevel.safeParse(0).success).toBe(false);
    expect(OutputLevel.safeParse(6).success).toBe(false);
    expect(AI_PICTURE_FOOTER).toBe('Made with Tatva AI. Level 1: Visual idea only');
    for (const label of Object.values(OUTPUT_LEVEL_LABELS)) expect(label).not.toMatch(/—/);
  });
});
