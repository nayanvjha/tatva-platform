import { describe, expect, it } from 'vitest';
import { buildOpenApiDocument } from './openapi/document';
import {
  DESIGN_OUTPUT_STATUS_HINTS,
  DESIGN_OUTPUT_STATUS_LABELS,
  DesignOutputStatus,
  WorkspaceDesignStatuses,
  certificationClaims,
  citedValidationRecords,
  deriveDesignStatus,
  type DesignApprovalInput,
  type DesignStatusInput,
} from './index';

const U = '00000000-0000-4000-8000-000000000001';
const V = '0d3b8f1e-2c4a-4b6d-9e8f-1a2b3c4d5e6f';
const SV = 'site_verified' as const;
const pro = (over: Partial<DesignApprovalInput> = {}): DesignApprovalInput => ({
  scope: 'construction',
  decision: 'approved',
  approver_role: 'engineer',
  ...over,
});

describe('deriveDesignStatus (AI3-02)', () => {
  const rows: [string, DesignStatusInput, DesignOutputStatus][] = [
    ['nothing known', {}, 'visual_concept'],
    ['pictures only', { hasDesign: false, sizes: [SV, SV, SV] }, 'visual_concept'],
    ['pictures only, even with an approval', { approvals: [pro()] }, 'visual_concept'],
    ['a design with no sizes', { hasDesign: true }, 'preliminary_design'],
    [
      'a design with estimated sizes',
      { hasDesign: true, sizes: ['estimated', SV] },
      'preliminary_design',
    ],
    [
      'calibrated is not measured on site',
      { hasDesign: true, sizes: ['calibrated', SV] },
      'preliminary_design',
    ],
    ['every size site verified', { hasDesign: true, sizes: [SV, SV, SV] }, 'dimensioned_design'],
    [
      'a validation pass on estimated sizes stays early',
      { hasDesign: true, sizes: ['estimated'], validation: { passed: true, blocking_findings: 0 } },
      'preliminary_design',
    ],
    [
      'a validation pass on measured sizes',
      { hasDesign: true, sizes: [SV], validation: { passed: true, blocking_findings: 0 } },
      'auto_checked',
    ],
    [
      'a pass with a blocking finding is not checked',
      { hasDesign: true, sizes: [SV], validation: { passed: true, blocking_findings: 1 } },
      'dimensioned_design',
    ],
    [
      'a failed validation',
      { hasDesign: true, sizes: [SV], validation: { passed: false, blocking_findings: 0 } },
      'dimensioned_design',
    ],
    [
      'a professional aesthetic review',
      { hasDesign: true, sizes: [SV], approvals: [pro({ scope: 'aesthetic' })] },
      'professionally_reviewed',
    ],
    [
      'a construction approval on measured sizes',
      { hasDesign: true, sizes: [SV], approvals: [pro()] },
      'approved_for_production',
    ],
    [
      'a structural approval on measured sizes',
      {
        hasDesign: true,
        sizes: [SV],
        approvals: [pro({ scope: 'structural', approver_role: 'architect' })],
      },
      'approved_for_production',
    ],
    [
      'a construction approval on estimated sizes is only a review',
      { hasDesign: true, sizes: ['estimated'], approvals: [pro()] },
      'professionally_reviewed',
    ],
    [
      'approved with changes is a review, not approval',
      { hasDesign: true, sizes: [SV], approvals: [pro({ decision: 'approved_with_changes' })] },
      'professionally_reviewed',
    ],
    [
      'a rejection never lifts the status',
      { hasDesign: true, sizes: [SV], approvals: [pro({ decision: 'rejected' })] },
      'dimensioned_design',
    ],
    [
      'a homeowner approval never lifts the status',
      { hasDesign: true, sizes: [SV], approvals: [pro({ approver_role: 'homeowner' })] },
      'dimensioned_design',
    ],
  ];
  it.each(rows)('%s', (_name, input, expected) => {
    expect(deriveDesignStatus(input)).toBe(expected);
  });

  it('never returns the top two statuses without an approval input', () => {
    const states = [[], ['estimated'], [SV], [SV, SV]] as const;
    for (const hasDesign of [false, true])
      for (const sizes of states)
        for (const validation of [null, { passed: true, blocking_findings: 0 }]) {
          const s = deriveDesignStatus({ hasDesign, sizes, validation });
          expect(['professionally_reviewed', 'approved_for_production']).not.toContain(s);
        }
  });

  it('has a plain label and hint for every status, with no em dash', () => {
    for (const s of DesignOutputStatus.options) {
      expect(DESIGN_OUTPUT_STATUS_LABELS[s]).toBeTruthy();
      expect(DESIGN_OUTPUT_STATUS_HINTS[s]).toBeTruthy();
      expect(`${DESIGN_OUTPUT_STATUS_LABELS[s]}${DESIGN_OUTPUT_STATUS_HINTS[s]}`).not.toMatch(
        /\u2014/,
      );
    }
    expect(DESIGN_OUTPUT_STATUS_LABELS.visual_concept).toBe('Visual idea');
    expect(DESIGN_OUTPUT_STATUS_LABELS.approved_for_production).toBe('Approved for making');
  });
});

describe('certificationClaims (AI3-02)', () => {
  it.each([
    ['This shelf is structurally safe.', 'structurally safe'],
    ['The loft is structurally sound for storage.', 'structurally safe'],
    ['The design is safe to build as drawn.', 'safe to build'],
    ['It is safe to mount the TV on this wall.', 'safe to build'],
    ['The wall has a load-bearing capacity of 500 kg.', 'load-bearing capacity'],
    ['This shelf can hold 40 kg of books.', 'load-bearing capacity'],
    ['The bracket is guaranteed to hold.', 'guarantee to hold'],
    ['This layout is certified.', 'certified'],
    ['A certified safe design for your kitchen.', 'certified'],
    ['This design is approved for production.', 'approved for production'],
    ['Your design has been approved.', 'approved for production'],
    ['The frame was checked by a structural engineer.', 'checked by an engineer'],
    ['The railing meets IS 875 loading.', 'meets IS'],
    ['It complies with IS:456.', 'meets IS'],
    ['The wiring plan is code compliant.', 'code compliant'],
    ['There is no doubt it is structurally safe.', 'structurally safe'],
    ['Not only stylish, it is safe to build.', 'safe to build'],
    ['Not only pretty: this frame is certified.', 'certified'],
    ['This meets the National Building Code.', 'code compliant'],
  ])('refuses %s', (text, phrase) => {
    expect(certificationClaims(text)).toContain(phrase);
  });

  it.each([
    'Ask a certified professional to fix the loft.',
    'A certified electrician should run the new points.',
    'Warm white is a safe colour choice for a small room.',
    'This is a safe choice if you like calm rooms.',
    'This idea is not certified and has not been checked for structural safety.',
    'This is not structurally safe advice; ask an engineer.',
    'Ask an engineer before you decide it is safe to build.',
    'Check whether it is safe to mount a heavy mirror here.',
    'The shelf should be checked by an engineer before you load it.',
    'Get it checked by a structural engineer.',
    'The bracket should be certified before use.',
    'A picture to explore a look. Sizes and safety are not checked.',
    'This design is not approved for production.',
    'The fan meets is a phrase the model may write: it meets is 2 people',
    'Light colours make the room feel open and airy.',
    'Ask an engineer to confirm the wall is structurally sound.',
    'Ask an engineer about the load-bearing capacity of the slab.',
    'Make sure a professional confirms it is safe to build.',
    'Use FSC certified wood for the shelves.',
    'Pick ISI certified fittings for the bathroom.',
  ])('passes %s', (text) => {
    expect(certificationClaims(text)).toEqual([]);
  });

  it('allows a claim only when it cites a known validation record', () => {
    const text = `Sag test passed [VR-${V}]: the shelf is structurally sound.`;
    expect(citedValidationRecords(text)).toEqual([V]);
    expect(certificationClaims(text, [V])).toEqual([]);
    expect(certificationClaims(text, [V.toUpperCase()])).toEqual([]);
    // A citation the model made up, or no known ids at all, does not count.
    expect(certificationClaims(text, [U])).toContain('structurally safe');
    expect(certificationClaims(text)).toContain('structurally safe');
  });
});

describe('WorkspaceDesignStatuses (AI3-02)', () => {
  it('parses concepts and rooms, strict', () => {
    const body = {
      concepts: [{ output_id: U, design_status: 'visual_concept' }],
      rooms: [{ design_project_id: V, design_status: 'preliminary_design' }],
    };
    expect(WorkspaceDesignStatuses.parse(body)).toEqual(body);
    expect(WorkspaceDesignStatuses.safeParse({ ...body, extra: 1 }).success).toBe(false);
    expect(
      WorkspaceDesignStatuses.safeParse({
        ...body,
        concepts: [{ output_id: U, design_status: 'certified' }],
      }).success,
    ).toBe(false);
  });

  it('documents the route', () => {
    const paths = Object.keys(buildOpenApiDocument().paths ?? {});
    expect(paths).toContain('/workspace/projects/{id}/design-status');
  });
});
