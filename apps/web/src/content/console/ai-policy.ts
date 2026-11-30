/**
 * Scenario 2 W1.03: the Tatva AI rules policy as the console shows it. The source is
 * docs/ai/tatva-ai-rules-policy.md; `ai-policy.test.ts` keeps the rule titles of both equal.
 */
export const AI_POLICY_HREF = '/ai/policy';
export const AI_POLICY_LINK = 'Tatva AI rules policy';

/** The output levels (W1.01's labels), as the policy page names them. */
export const AI_POLICY_LEVELS: readonly { label: string; is: string; isNot: string }[] = [
  {
    label: 'Level 1: Visual idea only',
    is: 'A picture to explore a look.',
    isNot: 'Not measured, not checked.',
  },
  {
    label: 'Level 2: Measured layout',
    is: 'A plan with sizes.',
    isNot: 'Sizes may be estimates; nothing checked.',
  },
  {
    label: 'Level 3: Editable model, checked',
    is: "Tatva's rule checks passed.",
    isNot: 'Not a professional review.',
  },
  {
    label: 'Level 4: Technical drawing, needs professional review',
    is: "A professional's approval is recorded.",
    isNot: 'Not a building permission.',
  },
];

export const AI_POLICY_RULES: readonly { title: string; line: string; test: string }[] = [
  {
    title: 'No safety, certification or approval claim.',
    line: 'Tatva AI never says a design is safe, strong, certified, approved or code compliant, unless it cites a validation record the API passed. Professional drafts the professional signs may cite a standard.',
    test: 'packages/ai/src/policy.test.ts',
  },
  {
    title: 'Tatva AI proposes; code decides.',
    line: 'Tatva AI never sets a size, a compliance result, a requirement status of "met" or an approval.',
    test: 'apps/api/test/ai-never-approves.test.ts',
  },
  {
    title: 'Every picture says what it is.',
    line: 'A Tatva AI picture is always "Level 1: Visual idea only", on screen, in links and in exported files.',
    test: 'apps/web/src/output-level-coverage.test.ts',
  },
  {
    title: 'Every run is recorded.',
    line: 'Each run keeps its provider, model, prompt version and cost, through the one call path.',
    test: 'apps/api/test/single-call-site.test.ts',
  },
  {
    title: 'No release without a scorecard.',
    line: 'A capability is switched on only when its latest scorecard does not say reject or do not use.',
    test: 'apps/api/test/admin-ai-scorecard.e2e.test.ts',
  },
];

/** The review queue's age line (AC-05). */
export function queueAgeText(oldest: string | null, wait: (iso: string) => string): string {
  return oldest ? `Oldest item waiting: ${wait(oldest)}` : 'No items waiting';
}
