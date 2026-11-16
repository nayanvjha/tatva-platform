import type { Facing } from '@tatva/contracts';

/**
 * BF-191 Vastu engine v2 types, as in spec `10` section 3. Rules are data: a rule says where a
 * room or element is traditionally placed, where the recommendation comes from, and the plain
 * words a homeowner sees. A rule is a preference, never a building rule.
 */

/** The eight directions and the centre of the 3 by 3 grid turned to true north. */
export type Zone = 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw' | 'centre';

export const ZONES: readonly Zone[] = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw', 'centre'];

export type VastuCategory =
  'site' | 'entrance' | 'room_placement' | 'internal' | 'water' | 'stair' | 'open_space';

export type VastuPriority = 'strongly_preferred' | 'preferred' | 'optional' | 'context_dependent';

export type VastuCheck =
  'zone_of_area_centroid' | 'zone_of_opening' | 'zone_of_fixture' | 'centre_open' | 'custom';

/** A compass side as BF-190 writes it in a facing condition. */
export type VastuSide = 'n' | 'e' | 's' | 'w';

/**
 * When a rule applies (D-BF-1910): a closed union, each entry `{ field, op, value }` as BF-190
 * wrote them (D-BF-1905). A condition the plan cannot answer (for example the facing is not known)
 * makes the rule Not evaluated, never Not applicable.
 */
export type VastuCondition =
  | { field: 'facing'; op: 'equals'; value: VastuSide }
  | { field: 'facing'; op: 'in'; value: readonly VastuSide[] }
  | { field: 'floors'; op: 'equals' | 'at_least' | 'at_most'; value: number }
  | { field: 'element_present'; op: 'equals'; value: string }
  | { field: 'has_basement'; op: 'equals'; value: boolean };

export interface VastuSourceRef {
  title: string;
  edition_or_year: string;
  locator: string;
  url?: string;
  accessed_on: string;
}

export interface VastuHomeownerText {
  satisfied: string;
  not_satisfied: string;
  not_evaluated: string;
}

export interface VastuRule {
  /** `VR-<category>-<nn>`, stable (D-BF-1900). */
  id: string;
  category: VastuCategory;
  /** A room type or building element, for example `kitchen`, `main_door`, `staircase`. */
  element: string;
  /** Plain words for homeowners. */
  description: string;
  /** The zones that match; null when the rule has no direction. */
  direction: readonly Zone[] | null;
  conditions: readonly VastuCondition[];
  /** The traditional recommendation, paraphrased. */
  recommendation: string;
  /** How Tatva applies it, and known variants. */
  interpretation: string;
  /** Which rule set it belongs to (SD-13 decides the default). */
  tradition_id: string;
  sources: readonly VastuSourceRef[];
  priority: VastuPriority;
  exceptions: readonly string[];
  check: VastuCheck;
  homeowner_text: VastuHomeownerText;
  /** True only after the BF-190 source review. */
  verified: boolean;
  /**
   * BF-195 (SD-13 option A): recorded disagreements from older texts, as plain lines the person
   * can read ("Some older texts say ..."). Context only: never a second rule, never checked.
   */
  notes?: readonly string[];
}

/**
 * BF-195 (D-BF-1954): an "avoid" rule, which BF-190 writes as the zones that match (D-BF-1904),
 * accepts at least this many of the nine zones. Every room of its element is meant, so the room
 * that matches least decides its status, and it never pulls a room toward a zone in generation.
 */
export const VASTU_AVOID_MIN_ZONES = 5;

/** True for an "avoid" rule (see `VASTU_AVOID_MIN_ZONES`). */
export function isVastuAvoidRule(rule: { direction: readonly Zone[] | null }): boolean {
  return (rule.direction?.length ?? 0) >= VASTU_AVOID_MIN_ZONES;
}

/** The five statuses a rule can have (spec `10` section 3). */
export type VastuStatus =
  'matches' | 'partly_matches' | 'does_not_match' | 'not_applicable' | 'not_evaluated';

/** The words shown for each status. */
export const VASTU_STATUS_LABEL: Record<VastuStatus, string> = {
  matches: 'Matches',
  partly_matches: 'Partly matches',
  does_not_match: 'Does not match',
  not_applicable: 'Not applicable',
  not_evaluated: 'Not evaluated',
};

/** Why a rule has the status it has. Each Not evaluated reason has its own text. */
export type VastuReasonCode =
  | 'centroid_in_zone'
  | 'share_in_zone'
  | 'outside_zone'
  | 'conditions_false'
  | 'mode_off'
  | 'no_direction'
  | 'element_missing'
  | 'not_modelled_yet'
  | 'condition_unknown'
  | 'room_not_closed'
  | 'no_area'
  | 'custom_check';

/** The label for a plan or an option (spec `10` section 3). */
export type VastuPlanLabel =
  | 'Matches selected preferences'
  | 'Mostly aligned'
  | 'Needs attention'
  | 'Alternative suggested'
  | 'Not evaluated';

/** The engine that reads Vastu findings: today's quadrant method or the v2 grid (D-BF-1917). */
export type VastuEngineVersion = 'v1' | 'v2';

/** The plot facing a facing condition compares, as a side letter. */
export const FACING_SIDE: Record<Facing, VastuSide> = {
  north: 'n',
  east: 'e',
  south: 's',
  west: 'w',
};
