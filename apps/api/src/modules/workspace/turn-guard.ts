import { MEASUREMENT_RE, certificationIssues, designSpecIssues } from '@tatva/ai';

/**
 * ARD 10 (prompt 10 E, security 2): the reply guard of a workspace chat turn. The design
 * assistant's `guardReply` traces numbers against a room scene; the workspace has no scene, so it
 * has its own guard. A reply (with the question and options the member will see) is blocked when it:
 * - states a measurement or dimension (`MEASUREMENT_RE`), a money figure or a brand (the
 *   `design_spec` hook rules);
 * - claims safety, certification, approval or code compliance (AI3-02 `certification_claim`);
 * - claims the change is already made before the run finishes;
 * - mentions 3D editing, prices or products for sale, or names a professional;
 * - holds a number that is not one of the allowed numbers (concept count, uses left, version
 *   numbers the context gave).
 * On a block the reply becomes `TURN_GUARD_REPLY`; the planned changes list stays.
 */

export const TURN_GUARD_REPLY =
  'I can help change this design. Here is what I plan to change; nothing changes until the new version is made.';

export type TurnGuardReason =
  | 'measurement'
  | 'money'
  | 'brand'
  | 'certification'
  | 'done_claim'
  | 'three_d'
  | 'shopping'
  | 'professional'
  | 'number';

export interface TurnGuardResult {
  ok: boolean;
  reason: TurnGuardReason | null;
  detail: string[];
}

const DONE_RE =
  /\b(?:i(?:'ve| have)\s+(?:already\s+)?(?:changed|made|updated|replaced|removed|added|painted|restyled|applied)|(?:is|are|has been|have been)\s+(?:now\s+)?(?:changed|updated|replaced|removed|done|ready|applied)|here is (?:your|the) new (?:version|design|image|picture)|already (?:changed|done|made))\b/i;
const THREE_D_RE = /\b(?:3d|3-d|three[- ]d(?:imensional)?|3 d)\b/i;
const SHOPPING_RE =
  /\b(?:price[sd]?|pricing|costs?|rupees?|buy|purchase|for sale|in stock|add to cart|cart|order (?:it|now|this)|shop(?:ping)?|discount|deal)\b/i;
const PROFESSIONAL_RE =
  /\b(?:[Mm]rs?|[Mm]s|[Dd]r|[Ss]hri|[Ss]mt)\.?\s+[A-Z][a-z]+|\b(?:designer|architect|carpenter|contractor|professional|painter)\s+(?:named|called)\b/;
const NUMBER_RE = /\d+(?:[.,]\d+)?/g;

export function guardWorkspaceReply(
  shown: string,
  opts: { allowedNumbers?: readonly number[] } = {},
): TurnGuardResult {
  const block = (reason: TurnGuardReason, detail: string[] = []): TurnGuardResult => ({
    ok: false,
    reason,
    detail: [reason, ...detail],
  });
  if (MEASUREMENT_RE.test(shown.replace(/-/g, ' '))) return block('measurement');
  for (const issue of designSpecIssues({ shown })) {
    if (issue.rule === 'measurement') return block('measurement');
    if (issue.rule === 'money') return block('money');
    if (issue.rule === 'brand') return block('brand');
  }
  if (certificationIssues({ shown }).length) return block('certification');
  if (DONE_RE.test(shown)) return block('done_claim');
  if (THREE_D_RE.test(shown)) return block('three_d');
  if (SHOPPING_RE.test(shown)) return block('shopping');
  if (PROFESSIONAL_RE.test(shown)) return block('professional');
  const allowed = new Set((opts.allowedNumbers ?? []).map((n) => String(n)));
  const stray = (shown.match(NUMBER_RE) ?? []).filter((n) => !allowed.has(n));
  if (stray.length) return block('number', stray.slice(0, 3));
  return { ok: true, reason: null, detail: [] };
}
