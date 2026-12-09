import { describe, expect, it } from 'vitest';
import { REQUIREMENT_CHIP, requirementListHref } from './requirement-chip';

/** MVP-T18: the Plan Studio chip opens the project's requirement list, never the plan's brief. */
describe('requirement list chip', () => {
  it('links to the project page section, with the id encoded', () => {
    expect(requirementListHref('00000000-0000-4000-8000-0000000000a1')).toBe(
      '/projects/00000000-0000-4000-8000-0000000000a1#requirements',
    );
    expect(requirementListHref('a/b')).toBe('/projects/a%2Fb#requirements');
  });
  it('says it in plain words', () => {
    expect(REQUIREMENT_CHIP).toBe('Requirement list');
  });
});
