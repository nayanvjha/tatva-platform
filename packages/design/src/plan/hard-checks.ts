import type { PlanFinding } from '@tatva/contracts';

/**
 * Hard checks (BF-042, D-BF-0422): findings that remove a candidate in the generators, so the
 * search tries the next ranked one. In this prompt the class holds the hard site limits:
 * outside the buildable area (`PL-SITE-01`), ground coverage over the limit (`PL-SITE-02`), FAR
 * over the limit (`PL-SITE-03`) and height or floors over the limit (`PL-SITE-04`), each as a
 * `warning`. The finding keeps its screening wording and severity; only the generator's filter
 * reads it as hard. The `info` form (two rules could apply, so the check is skipped) is never
 * hard: that limit shows as "Not checked". BF-043 adds room minimums after measuring them.
 */

export const HARD_RULE_IDS: readonly string[] = Object.freeze([
  'PL-SITE-01',
  'PL-SITE-02',
  'PL-SITE-03',
  'PL-SITE-04',
]);

/** True when the finding is a hard site limit (see above). */
export function isHardFinding(f: Pick<PlanFinding, 'rule_id' | 'severity'>): boolean {
  return HARD_RULE_IDS.includes(f.rule_id) && f.severity === 'warning';
}
