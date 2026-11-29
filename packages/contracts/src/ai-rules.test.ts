import { describe, expect, it } from 'vitest';
import {
  AI_RULE_NEXT_STATUS,
  AiRuleConstraintValue,
  AiRuleId,
  AiRuleStatus,
  aiRuleInsertStatusAllowed,
  aiRuleTransitionProblem,
  type AiRuleTransitionInput,
} from './ai-rules';

const base: AiRuleTransitionInput = {
  from: 'draft',
  to: 'tested',
  domain: 'spatial',
  kind: 'constraint',
  approvedBy: null,
  approverNote: null,
  testResults: ['pass'],
};

describe('AI3-03 rule promotion state machine', () => {
  it('walks draft, tested, approved, active, retired one step at a time', () => {
    expect(aiRuleTransitionProblem(base)).toBeNull();
    expect(
      aiRuleTransitionProblem({ ...base, from: 'tested', to: 'approved', approvedBy: 's1' }),
    ).toBeNull();
    expect(aiRuleTransitionProblem({ ...base, from: 'approved', to: 'active' })).toBeNull();
    expect(aiRuleTransitionProblem({ ...base, from: 'active', to: 'retired' })).toBeNull();
    expect(AI_RULE_NEXT_STATUS.retired).toBeNull();
  });

  it('refuses every skip and every step back', () => {
    for (const from of AiRuleStatus.options) {
      for (const to of AiRuleStatus.options) {
        if (AI_RULE_NEXT_STATUS[from] === to) continue;
        expect(
          aiRuleTransitionProblem({ ...base, from, to, approvedBy: 's1', approverNote: 'n' }),
          `${from} -> ${to}`,
        ).toBe('not_next_step');
      }
    }
  });

  it('needs passing tests to reach tested (a constraint needs at least one)', () => {
    expect(aiRuleTransitionProblem({ ...base, testResults: [] })).toBe('tests_not_passed');
    expect(aiRuleTransitionProblem({ ...base, testResults: ['pass', 'fail'] })).toBe(
      'tests_not_passed',
    );
    expect(aiRuleTransitionProblem({ ...base, testResults: [null] })).toBe('tests_not_passed');
    expect(aiRuleTransitionProblem({ ...base, kind: 'instruction', testResults: [] })).toBeNull();
  });

  it('needs a named approver, and an engineer note for engineering rules', () => {
    const t = { ...base, from: 'tested', to: 'approved' } as const;
    expect(aiRuleTransitionProblem(t)).toBe('needs_approver');
    expect(aiRuleTransitionProblem({ ...t, approvedBy: 's1', domain: 'engineering' })).toBe(
      'needs_engineer_note',
    );
    expect(
      aiRuleTransitionProblem({
        ...t,
        approvedBy: 's1',
        domain: 'engineering',
        approverNote: '   ',
      }),
    ).toBe('needs_engineer_note');
    expect(
      aiRuleTransitionProblem({
        ...t,
        approvedBy: 's1',
        domain: 'engineering',
        approverNote: 'Checked by the structural consultant',
      }),
    ).toBeNull();
  });

  it('lets AI and staff insert drafts only', () => {
    for (const s of AiRuleStatus.options) {
      expect(aiRuleInsertStatusAllowed('ai', s)).toBe(s === 'draft');
      expect(aiRuleInsertStatusAllowed('staff', s)).toBe(s === 'draft');
    }
    expect(aiRuleInsertStatusAllowed('seed', 'active')).toBe(true);
  });

  it('checks rule ids and constraint values', () => {
    expect(AiRuleId.safeParse('FUR-BED-01').success).toBe(true);
    expect(AiRuleId.safeParse('H5-PATH').success).toBe(true);
    expect(AiRuleId.safeParse('bed-01').success).toBe(false);
    expect(AiRuleId.safeParse('BED--01').success).toBe(false);
    expect(AiRuleConstraintValue.safeParse({ value_mm: 600, preferred_mm: 750 }).success).toBe(
      true,
    );
    expect(AiRuleConstraintValue.safeParse({ value_mm: 600, preferred_mm: 500 }).success).toBe(
      false,
    );
    expect(AiRuleConstraintValue.safeParse({ value_mm: 6.5 }).success).toBe(false);
    expect(AiRuleConstraintValue.safeParse({ value_mm: 600, extra: 1 }).success).toBe(false);
  });
});
