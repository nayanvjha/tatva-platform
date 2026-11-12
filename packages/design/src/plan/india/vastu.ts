import type { PlanBrief, PlanScene, RoomType } from '@tatva/contracts';

/**
 * DS-051 sub-task 6 and 7: the Vastu preference set (spec §7.1 PL-VASTU), moved here from
 * `india.ts`. Vastu is a PREFERENCE, never a building rule: findings are `info` with basis
 * `preference`, they appear only when the person turned Vastu on AND set the facing (Tatva never
 * guesses orientation, D-PS-12), and the person can switch any preference off
 * (`PlanBrief.vastu_preferences`, D-DS-241).
 *
 * The default set is the three PS-1 entries, unchanged. Further entries wait on the founder
 * decision SD-13 (F-15: which Vastu rule-set source Tatva adopts). SD-13 is OPEN, so no entry is
 * added; the candidate sources are listed in research/DS-051-indian-home-data.md.
 */

export type VastuZone = 'ne' | 'se' | 'sw' | 'nw';

export interface VastuPreference {
  id: string;
  /** The room types it reads (PS-1 name kept for compatibility; the prompt's `room_types`). */
  types: RoomType[];
  zone: VastuZone;
  text: string;
  /** The registered source id (`vastu-popular-practice`). */
  source_id: string;
  /** Published guides that state it, read on 8 Nov 2026. */
  supported_by: readonly string[];
  /** Tatva's reading of how often guides state it: both guides read, or one of them. */
  strength: 'commonly_cited' | 'sometimes_cited';
  conflicts_with?: readonly string[];
}

export const VASTU_PREFERENCES: readonly VastuPreference[] = [
  {
    id: 'PL-VASTU-01',
    types: ['kitchen'],
    zone: 'se',
    text: 'Kitchen in the south-east part of the home',
    source_id: 'vastu-popular-practice',
    supported_by: ['designcafe-vastu-2026', 'livspace-vastu-2022'],
    strength: 'commonly_cited',
  },
  {
    id: 'PL-VASTU-02',
    types: ['master_bedroom'],
    zone: 'sw',
    text: 'Master bedroom in the south-west part of the home',
    source_id: 'vastu-popular-practice',
    supported_by: ['designcafe-vastu-2026', 'livspace-vastu-2022'],
    strength: 'commonly_cited',
  },
  {
    id: 'PL-VASTU-03',
    types: ['pooja'],
    zone: 'ne',
    text: 'Pooja room in the north-east part of the home',
    source_id: 'vastu-popular-practice',
    supported_by: ['designcafe-vastu-2026'],
    strength: 'sometimes_cited',
  },
];

export const VASTU_SOURCE =
  'Popular Vastu practice: a preference, not a building rule (29-KB _CONVENTIONS rule 6)';

export interface VastuRuleSet {
  id: string;
  label: string;
  /** DECIDED founder source, or null while SD-13 is open. */
  decided_source: string | null;
  preferences: readonly VastuPreference[];
}

/** The rule sets the engine knows. Only `default` exists until SD-13 is DECIDED. */
export const VASTU_RULE_SETS: Readonly<Record<string, VastuRuleSet>> = {
  default: {
    id: 'default',
    label: 'Popular practice (three preferences)',
    decided_source: null,
    preferences: VASTU_PREFERENCES,
  },
};

/** The plain note when Vastu is on but the facing is unknown (no finding is added). */
export const VASTU_FACING_NOTE = 'Set which way the entrance faces to see Vastu preferences.';

/** The note shown beside the Vastu switch in the brief. */
export const VASTU_PREFERENCE_NOTE =
  'Vastu is a preference, not a building rule. Tatva never guesses which way your home faces.';

/** Words a Vastu message must never use (DS-051 sub-task 8). */
export const VASTU_BANNED_WORDS: readonly string[] = [
  'violation',
  'violates',
  'non-compliant',
  'noncompliant',
  'must',
  'required',
  'requires',
  'mandatory',
];

/** True when the text uses none of the banned words (whole words, any case). */
export function vastuWordingOk(text: string): boolean {
  const t = text.toLowerCase();
  return VASTU_BANNED_WORDS.every((w) => !new RegExp(`\\b${w.replace('-', '\\-')}\\b`).test(t));
}

/**
 * The preferences switched on for a brief: none when Vastu is off; otherwise the default set,
 * narrowed to `vastu_preferences` when the person chose. Unknown ids are ignored.
 */
export function activeVastuPreferences(
  brief: Pick<PlanBrief, 'vastu' | 'vastu_preferences'> | null | undefined,
  set: VastuRuleSet = VASTU_RULE_SETS.default!,
): readonly VastuPreference[] {
  if (!brief?.vastu) return [];
  const chosen = brief.vastu_preferences;
  if (!chosen) return set.preferences;
  const on = new Set(chosen);
  return set.preferences.filter((p) => on.has(p.id));
}

/** The plain note for a plan whose brief asks for Vastu without a facing, or null. */
export function vastuNote(plan: Pick<PlanScene, 'brief' | 'facing'>): string | null {
  return plan.brief?.vastu && !plan.facing ? VASTU_FACING_NOTE : null;
}
