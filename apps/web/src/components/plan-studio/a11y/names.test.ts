import { analysePlan } from '@tatva/design';
import { describe, expect, it } from 'vitest';
import { cardPlan } from '../selected-test-fixtures';
import { ESTIMATE_SPOKEN, wallLabel } from './names';

// BF-170 (D-BF-1703): a wall the layout rules made is spoken without the word "AI".
describe('wallLabel', () => {
  it('speaks an estimated length as Tatva\'s guess, never "Tatva AI"', () => {
    const plan = cardPlan('ai_estimate');
    const an = analysePlan(plan);
    for (const w of plan.walls) {
      const label = wallLabel(plan, an, w.id, 'metric');
      expect(label).toContain(ESTIMATE_SPOKEN);
      expect(label).not.toMatch(/\bAI\b/i);
    }
  });

  it('keeps "entered by you" for a length the person gave', () => {
    const plan = cardPlan('user');
    const an = analysePlan(plan);
    expect(wallLabel(plan, an, plan.walls[0]!.id, 'metric')).toContain('entered by you');
  });
});
