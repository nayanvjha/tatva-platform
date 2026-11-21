import type { PlanFinding } from '@tatva/contracts';
import type { CannotFitCause } from '../cannot-fit';
import { HARD_ROOM_MINIMUM_RULE_IDS, HARD_SITE_RULE_IDS, isHardFinding } from '../hard-checks';

/**
 * What the plan generator regression set (BF-041) counts as a hard finding (D-BF-0410). BF-043
 * completed the engine's hard class (`plan/hard-checks.ts`, `09` section 4.2), so this file now
 * calls the engine's `isHardFinding`: there is one list in code. Hard: any `error`; `PL-GEO-04`
 * (a room no door path reaches, or an upper floor no stair reaches); `PL-SITE-01` to `PL-SITE-04`
 * as a warning; `RM-01`, `RM-02`, `RM-04` with basis `regulation`; the engine-only `PL-GEN-STAIR`
 * and `PL-GEN-ADJ`. Everything else (light and air, guidelines, Vastu, preferences) is soft.
 */

/** The hard site limits, from the engine (BF-042). */
export const HARD_SITE_RULES: readonly string[] = HARD_SITE_RULE_IDS;
export const HARD_ROOM_MINIMUM_RULES: readonly string[] = HARD_ROOM_MINIMUM_RULE_IDS;

/** True when the finding is hard: the engine's `isHardFinding` (BF-043). */
export function isRegressionHard(f: Pick<PlanFinding, 'rule_id' | 'severity' | 'basis'>): boolean {
  return isHardFinding(f);
}

/** The findings that are hard (D-BF-0410, the engine's list since BF-043). */
export function hardFindingsOf<T extends Pick<PlanFinding, 'rule_id' | 'severity' | 'basis'>>(
  findings: readonly T[],
): T[] {
  return findings.filter(isHardFinding);
}

/**
 * The cause a refusal's words point to, for refusals that carry no structured `CannotFit` yet
 * (BF-042 adds it to the area and rule cap refusals; BF-043 to the rest). Null when the words do
 * not name one of the five causes.
 */
export function refusalCause(reason: string): CannotFitCause | null {
  const r = reason.toLowerCase();
  if (r.includes('need a rectangle of at least')) return 'too_narrow';
  if (r.includes('rectangular buildable area') || r.includes('plot shape needs'))
    return 'shape_unsupported';
  if (r.includes('stair')) return 'stair_no_space';
  if (r.includes('coverage limit') || r.includes('far limit') || r.includes("plot's rules allow"))
    return 'rule_cap';
  if (r.includes('too narrow') || r.includes('least side')) return 'too_narrow';
  if (
    r.includes('buildable area after setbacks') ||
    r.includes('the floor gives') ||
    r.includes('setbacks leave no buildable area') ||
    r.includes('too small')
  )
    return 'too_small';
  return null;
}
