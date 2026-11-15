import type { PlanBrief, VastuMode } from '@tatva/contracts';
import { VASTU_RULE_SETS, type VastuRuleSet } from '../../india/vastu';
import type { VastuRule } from '../types';
import { CANDIDATE_VASTU_RULES } from './candidate';
import { canonicalVastuId, DEFAULT_VASTU_RULES } from './default';

export * from './candidate';
export * from './default';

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
 * The rules switched on (BF-191 sub-task 3):
 * - none when the mode is `off`, or `unknown` (until SD-26 is decided);
 * - while the rule set's `decided_source` is null (SD-13 open), only the three default rules;
 * - once a source is DECIDED, also the candidates of that tradition;
 * - never a rule with `verified: false`, even after SD-13;
 * - narrowed by `vastu_preferences` when the person chose (old `PL-VASTU-nn` ids map to the
 *   BF-190 ids; ids the engine does not know are ignored).
 * `ruleSet` is an id in `VASTU_RULE_SETS` (only `default` exists) or a set; `candidates` is the
 * BF-190 table. Tests pass others to prove the rules above.
 */
export function activeVastuRules(
  settings: VastuSettings | null | undefined,
  ruleSet: string | Pick<VastuRuleSet, 'decided_source'> = 'default',
  candidates: readonly VastuRule[] = CANDIDATE_VASTU_RULES,
): readonly VastuRule[] {
  if (!settings || settings.vastu_mode === 'off' || settings.vastu_mode === 'unknown') return [];
  const set = typeof ruleSet === 'string' ? VASTU_RULE_SETS[ruleSet] : ruleSet;
  if (!set) return [];
  const pool: VastuRule[] = [...DEFAULT_VASTU_RULES];
  if (set.decided_source !== null)
    pool.push(
      ...candidates.filter((c) => c.tradition_id === set.decided_source && !DEFAULT_IDS.has(c.id)),
    );
  const on = pool.filter((r) => r.verified);
  const chosen = settings.vastu_preferences;
  if (!chosen) return on;
  const keep = new Set(chosen.map(canonicalVastuId));
  return on.filter((r) => keep.has(r.id));
}

/**
 * The BF-190 candidates not in use, for the Advanced "Proposed, not yet in use" list. The three
 * default ids are left out (they are active under the same id).
 */
export function proposedVastuRules(): readonly VastuRule[] {
  return CANDIDATE_VASTU_RULES.filter((r) => !DEFAULT_IDS.has(r.id));
}

/** Any known rule by id (defaults first), or null. */
export function vastuRuleById(id: string): VastuRule | null {
  const k = canonicalVastuId(id);
  return (
    DEFAULT_VASTU_RULES.find((r) => r.id === k) ??
    CANDIDATE_VASTU_RULES.find((r) => r.id === k) ??
    null
  );
}
