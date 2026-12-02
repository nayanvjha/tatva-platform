import { describe, expect, it } from 'vitest';
import { ApprovalCreate } from './approvals';
import { certificationClaims } from './design-status';
import {
  ENGINEERING_INDICATOR_NOTE,
  ENGINEERING_METHOD_IDS,
  ENGINEERING_METHOD_VERSIONS,
  ENGINEERING_NEEDS_ENGINEER,
  ENGINEERING_SOURCE_LABELS,
  ENGINEERING_STATUS_LABELS,
  MemberCheckItem,
  ValidateProjectRequest,
} from './engineering-checks';

describe('AI3-10 engineering check contracts', () => {
  it('takes the T7 shelf and refuses unknown keys, loads and sizes', () => {
    const t7 = {
      kind: 'shelf',
      span_mm: 1_800,
      thickness_mm: 12,
      material: 'plywood_mr',
      load: 'books',
      mounting: 'floating',
    };
    expect(ValidateProjectRequest.parse({ items: [t7] }).items).toHaveLength(1);
    expect(ValidateProjectRequest.parse({})).toEqual({});
    expect(MemberCheckItem.safeParse({ ...t7, load: 'tv' }).success).toBe(false);
    expect(MemberCheckItem.safeParse({ ...t7, span_mm: 18.5 }).success).toBe(false);
    expect(MemberCheckItem.safeParse({ ...t7, safe: true }).success).toBe(false);
    expect(ValidateProjectRequest.safeParse({ items: [], extra: 1 }).success).toBe(false);
    expect(
      ValidateProjectRequest.safeParse({ items: Array.from({ length: 11 }, () => t7) }).success,
    ).toBe(false);
  });

  it('every method has a version', () => {
    for (const id of ENGINEERING_METHOD_IDS) expect(ENGINEERING_METHOD_VERSIONS[id]).toBe('1');
  });

  it('no label a member reads claims safety, a pass or certification, and none says bare AI', () => {
    const words = [
      ...Object.values(ENGINEERING_STATUS_LABELS),
      ...Object.values(ENGINEERING_SOURCE_LABELS),
      ENGINEERING_NEEDS_ENGINEER,
      ENGINEERING_INDICATOR_NOTE,
    ];
    for (const w of words) {
      expect(certificationClaims(w)).toEqual([]);
      expect(w).not.toMatch(/\bpass(es)?\b|\bsafe\b/i);
      expect(w.replace(/Tatva AI/g, '')).not.toMatch(/\bAI\b/);
    }
  });

  it('the approval body takes a design scope and record ids, nothing else new', () => {
    const base = {
      subject_kind: 'design_version',
      subject_id: '00000000-0000-4000-8000-000000000001',
      version: 2,
      scope: 'design',
      decision: 'approved',
      wording_version: 'design-scope-approve-v1',
    };
    expect(ApprovalCreate.parse(base)).toEqual(base);
    expect(
      ApprovalCreate.parse({
        ...base,
        design_scope: 'structural',
        validation_record_ids: ['00000000-0000-4000-8000-000000000002'],
      }).design_scope,
    ).toBe('structural');
    expect(ApprovalCreate.safeParse({ ...base, design_scope: 'safety' }).success).toBe(false);
    expect(ApprovalCreate.safeParse({ ...base, validation_record_ids: [] }).success).toBe(false);
    expect(ApprovalCreate.safeParse({ ...base, credential_ref: 'coa:1' }).success).toBe(false);
  });
});
