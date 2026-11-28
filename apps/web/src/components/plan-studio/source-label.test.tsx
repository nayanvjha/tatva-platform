// @vitest-environment jsdom
import { analysePlan, selectionFromIds } from '@tatva/design';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ESTIMATE_SPOKEN } from './a11y/names';
import { SOURCE_HELP, SOURCE_LABEL } from './format';
import { assertNoAiWord } from './honesty';
import { Inspector } from './Inspector';
import { cardPlan } from './selected-test-fixtures';

// BF-198 (D-BF-1984, BF-170-R5): the Advanced inspector's source words never say "AI" outside an
// exact honesty label; a value the layout rules made reads "Tatva's guess, please check".
describe('SOURCE_LABEL', () => {
  it('says "Tatva\'s guess, please check" for an estimated value', () => {
    expect(SOURCE_LABEL.ai_estimate).toBe("Tatva's guess, please check");
    expect(ESTIMATE_SPOKEN).toBe(SOURCE_LABEL.ai_estimate);
  });

  it('has no "Tatva AI" word in any source label or help line', () => {
    for (const text of [...Object.values(SOURCE_LABEL), ...Object.values(SOURCE_HELP)]) {
      expect(() => assertNoAiWord(text)).not.toThrow();
    }
  });

  it('shows the guess wording for a generated wall in the inspector', () => {
    const plan = cardPlan('ai_estimate');
    const wall = plan.walls[0]!;
    const html = renderToStaticMarkup(
      <Inspector
        plan={plan}
        analysis={analysePlan(plan)}
        selection={selectionFromIds(plan, [wall.id])}
        findings={[]}
        units="metric"
        run={() => {}}
        onSelect={() => {}}
      />,
    );
    expect(html).toContain('Tatva&#x27;s guess, please check');
    expect(html).not.toMatch(/Tatva AI estimate/i);
    const text = html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'");
    expect(() => assertNoAiWord(text)).not.toThrow();
  });
});
