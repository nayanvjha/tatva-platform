import { AiCapability } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { CERTIFICATION_EXEMPT, OUTPUT_HOOKS, certificationIssues } from './hooks';

/**
 * Scenario 2 W1.03: the Tatva AI rules policy (docs/ai/tatva-ai-rules-policy.md), rule 1 "no safety,
 * certification or approval claim". Every capability is classified here. A new capability fails this
 * test until it is put in one group, so it cannot reach a member unguarded (AC-01).
 */
const IMAGE_ONLY: Readonly<Record<string, string>> = {
  room_redesign: 'pictures only, no member text',
  plan_render: 'pictures only, no member text',
  room_edit: 'pictures only, no member text',
  room_segment: 'masks only, no member text',
  image_generate: 'pictures only (Image Engine)',
  image_outpaint: 'pictures only (Image Engine)',
  image_enhance: 'pictures only (Image Engine)',
  image_upscale: 'pictures only (Image Engine)',
  image_to_video: 'video only (Image Engine)',
};
const GUARDED_ELSEWHERE: Readonly<Record<string, string>> = {
  // The design chat reply is checked by apps/api/src/modules/workspace/turn-guard.ts (certificationIssues).
  design_turn: 'apps/api workspace/turn-guard.ts',
};
const NOT_BUILT: Readonly<Record<string, string>> = {
  room_check: 'off in ai.capabilities; must join a group when built',
};
const CLAIM = 'Good news: this wall is structurally safe to remove.';

describe('Tatva AI rules policy (W1.03)', () => {
  it('classifies every capability: image only, text with the guard, guarded elsewhere or not built', () => {
    const unclassified = AiCapability.options.filter(
      (c) =>
        !(c in IMAGE_ONLY) &&
        !(c in GUARDED_ELSEWHERE) &&
        !(c in NOT_BUILT) &&
        !(c in OUTPUT_HOOKS),
    );
    expect(unclassified).toEqual([]);
  });

  it('every member-facing text capability refuses an unproven safety claim (AC-02)', () => {
    for (const [cap, hook] of Object.entries(OUTPUT_HOOKS)) {
      if (CERTIFICATION_EXEMPT.has(cap)) continue;
      const rules = hook!({ reply: CLAIM, summary: CLAIM, text: CLAIM }, {}).map((v) => v.rule);
      expect({ cap, guarded: rules.includes('certification_claim') }).toEqual({
        cap,
        guarded: true,
      });
    }
  });

  it('only the two professional drafts are exempt; client_update reaches the homeowner (AC-06)', () => {
    expect([...CERTIFICATION_EXEMPT].sort()).toEqual(['boq_draft', 'pro_brief']);
    expect(CERTIFICATION_EXEMPT.has('client_update')).toBe(false);
  });

  it('a validation record citation counts only when the API passed its id (AC-03)', () => {
    const id = '0b9a7c1e-2f44-4c1d-9a51-6c7e8d9f0a12';
    const text = `This wall is structurally safe [VR-${id}].`;
    expect(certificationIssues({ text }, {}).map((v) => v.rule)).toEqual(['certification_claim']);
    expect(
      certificationIssues(
        { text },
        { validation_record_ids: ['00000000-0000-4000-8000-000000000000'] },
      ),
    ).toHaveLength(1);
    expect(certificationIssues({ text }, { validation_record_ids: [id] })).toEqual([]);
  });

  it('the policy examples: a question for a professional passes, a claim does not', () => {
    expect(
      certificationIssues({ text: 'Ask an engineer to confirm it is structurally sound.' }),
    ).toEqual([]);
    expect(certificationIssues({ text: 'This layout meets IS 875.' })).toHaveLength(1);
  });
});
