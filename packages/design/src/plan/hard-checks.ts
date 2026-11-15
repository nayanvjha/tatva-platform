import type { PlanFinding, PlanScene } from '@tatva/contracts';
import { wallLevelId } from './model';

/**
 * Hard checks (BF-042, D-BF-0422; completed by BF-043, `09` section 4.2): findings that remove a
 * candidate. The generators drop a candidate with one and try the next ranked one; `generateHome`
 * checks every option again before it is shown. One list in code:
 *
 * - any finding with severity `error` (outside walls not closed, overlapping walls, an opening
 *   that does not fit its wall, overlapping rooms, `PL-STAIR-06`);
 * - `PL-GEO-04`: a room with no door path from the entrance, or an upper floor no stair reaches;
 * - `PL-SITE-01` to `PL-SITE-04` as a `warning` (outside the buildable area, ground coverage, FAR,
 *   height or floors over the limit). The `info` form (two rules could apply, so the check is
 *   skipped) is never hard: that limit shows as "Not checked";
 * - `RM-01`, `RM-02`, `RM-04` with basis `regulation`: a room below its HBC 2017 minimum area or
 *   width, when the rule is known (BF-043, measured in the regression report first);
 * - `PL-GEN-STAIR` (engine only, `engineFindings`): walls on two or more levels and no stair;
 * - `PL-GEN-ADJ` (engine only, counted by the generators): a `must` adjacency missed.
 *
 * Everything else (light and air, guidelines, Vastu, preferences) is soft: it ranks and explains,
 * and never removes an option.
 */

export const HARD_SITE_RULE_IDS: readonly string[] = Object.freeze([
  'PL-SITE-01',
  'PL-SITE-02',
  'PL-SITE-03',
  'PL-SITE-04',
]);
export const HARD_ROOM_MINIMUM_RULE_IDS: readonly string[] = Object.freeze([
  'RM-01',
  'RM-02',
  'RM-04',
]);
/** Engine-only ids: no plan check raises them; the generators do. */
export const GEN_STAIR = 'PL-GEN-STAIR';
export const GEN_ADJACENCY = 'PL-GEN-ADJ';

/** Every named hard rule id (errors of any rule id are hard as well). */
export const HARD_RULE_IDS: readonly string[] = Object.freeze([
  'PL-GEO-04',
  ...HARD_SITE_RULE_IDS,
  ...HARD_ROOM_MINIMUM_RULE_IDS,
  GEN_STAIR,
  GEN_ADJACENCY,
]);

type Judged = Pick<PlanFinding, 'rule_id' | 'severity'> & { basis?: PlanFinding['basis'] };

/** BF-042's hard site limit test (a `PL-SITE` id as a warning), kept for the generators' default
 * filter so their output without the BF-043 hook is unchanged. */
export function isHardSiteFinding(f: Judged): boolean {
  return HARD_SITE_RULE_IDS.includes(f.rule_id) && f.severity === 'warning';
}

/** True when the finding is hard (the list above). */
export function isHardFinding(f: Judged): boolean {
  if (f.severity === 'error') return true;
  if (f.rule_id === 'PL-GEO-04' || f.rule_id === GEN_STAIR || f.rule_id === GEN_ADJACENCY)
    return true;
  if (isHardSiteFinding(f)) return true;
  if (HARD_ROOM_MINIMUM_RULE_IDS.includes(f.rule_id)) return f.basis === 'regulation';
  return false;
}

/** The generators' filter before BF-043 (errors, unreachable rooms, hard site limits): the
 * default when no hook is given, so output stays byte-identical. */
export function isBaseHardFinding(f: Judged): boolean {
  return f.severity === 'error' || f.rule_id === 'PL-GEO-04' || isHardSiteFinding(f);
}

/**
 * Findings only the engine raises (`PL-GEN-STAIR`): a plan with walls on two or more levels and
 * no stair. The plan checks report each level; this says the levels cannot be joined at all.
 */
export function engineFindings(plan: PlanScene): PlanFinding[] {
  const levels = new Set<string>();
  for (const w of plan.walls) {
    const l = wallLevelId(plan, w);
    if (l) levels.add(l);
  }
  if (levels.size >= 2 && plan.stairs.length === 0)
    return [
      {
        rule_id: GEN_STAIR,
        severity: 'error',
        basis: 'geometric',
        message: 'There are walls on more than one floor and no stair joins them.',
        element_ids: [],
        source: null,
      },
    ];
  return [];
}

/** A finding for a candidate that misses a `must` adjacency (counted, never shown). */
export function adjacencyFinding(missing: readonly string[]): PlanFinding {
  return {
    rule_id: GEN_ADJACENCY,
    severity: 'error',
    basis: 'geometric',
    message: `Rooms that must touch do not: ${missing.join(', ')}.`.slice(0, 300),
    element_ids: [],
    source: null,
  };
}
