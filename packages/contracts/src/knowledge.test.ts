import { describe, expect, it } from 'vitest';
import {
  CreateKnowledgeDraft,
  KnowledgeKey,
  KnowledgeSearchQuery,
  UpdateKnowledgeDraft,
  knowledgeContentProblem,
  knowledgeTransitionProblem,
  type KnowledgeTransitionInput,
} from './knowledge';

const base: KnowledgeTransitionInput = {
  from: 'draft',
  to: 'tested',
  reviewedBy: null,
  title: 'Oak',
  body: 'Oak, matte or oiled finish.',
};

describe('AI3-04 knowledge review order', () => {
  it('walks draft, tested, approved, active, retired one step at a time', () => {
    expect(knowledgeTransitionProblem(base)).toBeNull();
    expect(
      knowledgeTransitionProblem({ ...base, from: 'tested', to: 'approved', reviewedBy: 's1' }),
    ).toBeNull();
    expect(knowledgeTransitionProblem({ ...base, from: 'approved', to: 'active' })).toBeNull();
    expect(knowledgeTransitionProblem({ ...base, from: 'active', to: 'retired' })).toBeNull();
  });

  it('refuses skips, going back, a missing reviewer and bad content', () => {
    expect(knowledgeTransitionProblem({ ...base, to: 'active' })).toBe('not_next_step');
    expect(knowledgeTransitionProblem({ ...base, from: 'retired', to: 'active' })).toBe(
      'not_next_step',
    );
    expect(knowledgeTransitionProblem({ ...base, from: 'tested', to: 'approved' })).toBe(
      'needs_reviewer',
    );
    expect(knowledgeTransitionProblem({ ...base, body: 'As IS 456 says.' })).toBe('content');
  });

  it('keeps standard text, money and em dashes out of Tatva wording', () => {
    expect(knowledgeContentProblem('Follow BIS here')).toBe('standard_text');
    expect(knowledgeContentProblem('IS:1172 says')).toBe('standard_text');
    expect(knowledgeContentProblem('About Rs 500 a sheet')).toBe('money');
    expect(knowledgeContentProblem('₹ 900')).toBe('money');
    expect(knowledgeContentProblem('a \u2014 b')).toBe('em_dash');
    expect(knowledgeContentProblem('  ')).toBe('empty');
    expect(knowledgeContentProblem('Pale wood, soft textiles; is easy to live with.')).toBeNull();
  });
});

describe('AI3-04 knowledge schemas', () => {
  it('checks keys and fills draft defaults', () => {
    expect(KnowledgeKey.safeParse('style.japandi').success).toBe(true);
    expect(KnowledgeKey.safeParse('Role Main').success).toBe(false);
    const d = CreateKnowledgeDraft.parse({ title: 'T', body: 'B', basis: 'assumption' });
    expect(d).toMatchObject({ region: null, tags: [], value: {}, budget_band: null });
    expect(UpdateKnowledgeDraft.safeParse({}).success).toBe(false);
    expect(CreateKnowledgeDraft.safeParse({ title: 'T', body: 'B', basis: 'x' }).success).toBe(
      false,
    );
  });

  it('caps the search limit and defaults the text', () => {
    expect(KnowledgeSearchQuery.parse({})).toEqual({ text: '', limit: 8 });
    expect(KnowledgeSearchQuery.safeParse({ limit: 50 }).success).toBe(false);
    expect(KnowledgeSearchQuery.safeParse({ extra: 1 }).success).toBe(false);
  });
});
