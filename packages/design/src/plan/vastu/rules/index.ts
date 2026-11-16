import type { PlanBrief, VastuMode } from '@tatva/contracts';
import { VASTU_RULE_SETS, type VastuRuleSet } from '../../india/vastu';
import type { VastuRule } from '../types';
import { CANDIDATE_VASTU_RULES } from './candidate';
import { canonicalVastuId, DEFAULT_VASTU_RULES } from './default';
import { SD13_A_RULES, SD13_A_TRADITION } from './sd13-a';

export * from './candidate';
export * from './default';
export * from './sd13-a';

/** What activation reads from `HomeRequirements` (BF-030 field names). */
export interface VastuSettings {
  vastu_mode: VastuMode;
  vastu_preferences?: readonly string[] | undefined;
}

/** The settings a PS-1 brief implies: Vastu on means "follow", off means off. */
export function vastuSettingsFromBrief(
  brief: Pick<PlanBrief, 'vastu' | 'vastu_preferences'> | null | undefined,
): VastuSettings {
  return {
    vastu_mode: brief?.vastu ? 'follow' : 'off',
    vastu_preferences: brief?.vastu_preferences,
  };
}

const DEFAULT_IDS = new Set(DEFAULT_VASTU_RULES.map((r) => r.id));

/**
 * The candidates a decided source switches on. For option A these are the reviewed rules
 * (`SD13_A_RULES`, BF-195); for any other tradition, the raw candidates of that tradition.
 */
function decidedCandidates(source: string, candidates: readonly VastuRule[]): readonly VastuRule[] {
  return candidates.filter((c) => c.tradition_id === source && !DEFAULT_IDS.has(c.id));
}

/**
 * Every rule Vastu checks when it is on and the person narrowed nothing: the three default rules,
 * then (once SD-13 is DECIDED) the decided tradition's rules, never an unverified one.
 */
export function availableVastuRules(
  ruleSet: string | Pick<VastuRuleSet, 'decided_source'> = 'default',
  candidates?: readonly VastuRule[],
): readonly VastuRule[] {
  const set = typeof ruleSet === 'string' ? VASTU_RULE_SETS[ruleSet] : ruleSet;
  if (!set) return [];
  const pool: VastuRule[] = [...DEFAULT_VASTU_RULES];
  if (set.decided_source !== null)
    pool.push(
      ...decidedCandidates(
        set.decided_source,
        candidates ??
          (set.decided_source === SD13_A_TRADITION ? SD13_A_RULES : CANDIDATE_VASTU_RULES),
      ),
    );
  return pool.filter((r) => r.verified);
}

/**
 * The rules switched on (BF-191 sub-task 3, BF-195):
 * - none when the mode is `off`, or `unknown` (until SD-26 is decided);
 * - while the rule set's `decided_source` is null, only the three default rules;
 * - once a source is DECIDED (SD-13: option A, 16 Nov 2026), also that tradition's rules
 *   (`availableVastuRules`);
 * - never a rule with `verified: false`;
 * - `vastu_preferences` narrows the three default rules only (old `PL-VASTU-nn` ids map to the
 *   BF-190 ids; ids the engine does not know are ignored). It was only ever the three-preference
 *   picker, and it holds at most 20 ids, so the rules BF-195 switched on follow the Vastu switch
 *   as one set (D-BF-1953).
 * `ruleSet` is an id in `VASTU_RULE_SETS` (only `default` exists) or a set; `candidates` replaces
 * the decided tradition's rules. Tests pass others to prove the rules above.
 */
export function activeVastuRules(
  settings: VastuSettings | null | undefined,
  ruleSet: string | Pick<VastuRuleSet, 'decided_source'> = 'default',
  candidates?: readonly VastuRule[],
): readonly VastuRule[] {
  if (!settings || settings.vastu_mode === 'off' || settings.vastu_mode === 'unknown') return [];
  const on = availableVastuRules(ruleSet, candidates);
  const chosen = settings.vastu_preferences;
  if (!chosen) return on;
  const keep = new Set(chosen.map(canonicalVastuId));
  return on.filter((r) => !DEFAULT_IDS.has(r.id) || keep.has(r.id));
}

/**
 * The BF-190 candidates not in use, for the Advanced "Proposed, not yet in use" list: those the
 * decided tradition left off (BF-195: failed the option A test, or not verified). The three default
 * ids are left out (they are active under the same id).
 */
export function proposedVastuRules(): readonly VastuRule[] {
  const on = new Set(availableVastuRules().map((r) => r.id));
  return CANDIDATE_VASTU_RULES.filter((r) => !on.has(r.id));
}

/** The active rules beyond the three defaults (Advanced "Also checked", read-only; BF-195). */
export function extraActiveVastuRules(): readonly VastuRule[] {
  return availableVastuRules().filter((r) => !DEFAULT_IDS.has(r.id));
}

/** Any known rule by id (defaults first, then the option A rules as reviewed), or null. */
export function vastuRuleById(id: string): VastuRule | null {
  const k = canonicalVastuId(id);
  return (
    DEFAULT_VASTU_RULES.find((r) => r.id === k) ??
    SD13_A_RULES.find((r) => r.id === k) ??
    CANDIDATE_VASTU_RULES.find((r) => r.id === k) ??
    null
  );
}
