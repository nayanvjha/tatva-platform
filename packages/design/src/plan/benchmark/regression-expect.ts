import type { PlanFinding } from '@tatva/contracts';
import type { CannotFitCause } from '../cannot-fit';
import { HARD_RULE_IDS, isHardFinding as isHardSiteFinding } from '../hard-checks';

/**
 * What the plan generator regression set (BF-041) counts as a hard finding, in one place
 * (D-BF-0410). `09` section 4.2 lists the hard checks of the Phase 04 end state; this is the part
 * of that list the plan checks raise today. BF-042 moved the hard site limits into the engine
 * (`plan/hard-checks.ts`, D-BF-0422): the generators never show an option with one, and this list
 * calls the engine's `isHardFinding` for them, so there is one list. BF-043 moves the rest.
 *
 * Hard today:
 * - any finding with severity `error` (rooms not closed, walls on top of each other, an opening
 *   that does not fit its wall, overlapping rooms);
 * - `PL-GEO-04`: a room that cannot be reached through doors from the main door (this also covers
 *   an upper floor with no stair);
 * - `PL-SITE-01` to `PL-SITE-04` as a warning: outside the buildable area, coverage over the
 *   limit, FAR over the limit, height or floors over the limit. The `info` form (a check skipped
 *   because two rules could apply) is not a broken limit and is not hard;
 * - `RM-01`, `RM-02`, `RM-04` with basis `regulation`: a room under its minimum area or width.
 *
 * Everything else (light and air, guidelines, Vastu, preferences) is soft: it ranks and explains,
 * and never removes an option.
 */

/** The hard site limits, from the engine (BF-042). */
export const HARD_SITE_RULES: readonly string[] = HARD_RULE_IDS;
export const HARD_ROOM_MINIMUM_RULES: readonly string[] = ['RM-01', 'RM-02', 'RM-04'];

/** True when the finding is hard for the regression set (see the list above). */
export function isRegressionHard(f: Pick<PlanFinding, 'rule_id' | 'severity' | 'basis'>): boolean {
  if (f.severity === 'error') return true;
  if (f.rule_id === 'PL-GEO-04') return true;
  if (isHardSiteFinding(f)) return true;
  if (HARD_ROOM_MINIMUM_RULES.includes(f.rule_id)) return f.basis === 'regulation';
  return false;
}

/** The findings that are hard (D-BF-0410). */
export function hardFindingsOf<T extends Pick<PlanFinding, 'rule_id' | 'severity' | 'basis'>>(
  findings: readonly T[],
): T[] {
  return findings.filter(isRegressionHard);
}

/**
 * The cause a refusal's words point to, for refusals that carry no structured `CannotFit` yet
 * (BF-042 adds it to the area and rule cap refusals; BF-043 to the rest). Null when the words do
 * not name one of the five causes.
 */
export function refusalCause(reason: string): CannotFitCause | null {
  const r = reason.toLowerCase();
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
