import axe from 'axe-core';

/**
 * The automated accessibility checker for Plan Studio tests (DS-030, D-DS-094): axe-core 4.13.0
 * (MPL-2.0, a web dev dependency only; never imported by app code). It runs in jsdom, which has
 * no layout, so rules that need rendered boxes or colours (contrast, target size, scrollable
 * regions) are left to the browser script `e2e/plan-a11y.spec.ts` and the audit by hand.
 */
export interface AxeFinding {
  id: string;
  impact: string;
  help: string;
  nodes: string[];
}

const NEEDS_LAYOUT = ['color-contrast', 'target-size', 'scrollable-region-focusable'];

/** Serious and critical violations under `root` (WCAG 2.0, 2.1 and 2.2 A and AA rules). */
export async function seriousViolations(root: Element): Promise<AxeFinding[]> {
  const rules: Record<string, { enabled: boolean }> = {};
  for (const id of NEEDS_LAYOUT) rules[id] = { enabled: false };
  const result = await axe.run(root, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    rules,
    resultTypes: ['violations'],
  });
  return result.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => ({
      id: v.id,
      impact: v.impact ?? 'unknown',
      help: v.help,
      nodes: v.nodes.slice(0, 5).map((n) => n.target.join(' ')),
    }));
}
