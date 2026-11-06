import type {
  DesignSceneAny,
  FindingSeverity,
  RoomType,
  RuleBasis,
  RuleOverride,
} from '@tatva/contracts';

/**
 * The rule table the validator reads. Values are never hard-coded in the checks (24/04 §4.3);
 * each comes from TATVA-DOCS/24-AI-DESIGN-INTELLIGENCE with its source and verification status.
 * Assumptions (unverified project values) only ever produce warnings (24/01 §3.1). Regulation
 * rules are always "flag for professional review", never a certification (24/04 §6.2 R).
 * A caller may pass overrides (configurable rules, master prompt §17), which the report shows.
 */

/** TB-8 (D-TB-60): v2 adds GEO-03, OPN-03, BEAM-01 and SRV-01; v1 values are unchanged. */
export const RULES_VERSION = 'rules-2026.11-v2';

export interface ClearanceRule {
  id: string;
  title: string;
  basis: RuleBasis;
  severity: FindingSeverity;
  value_mm: number;
  preferred_mm?: number;
  source: string;
}

export interface RoomMinimumRule {
  id: string;
  basis: 'regulation';
  min_area_mm2: number;
  min_width_mm: number;
  min_height_mm: number;
  /** HBC 7.4(2): an air-conditioned room may be 2.4 m to the underside of the false ceiling. */
  ac_min_height_mm: number | null;
  source: string;
}

const R06 = 'TATVA-DOCS/24-AI-DESIGN-INTELLIGENCE/research/06';

/**
 * SRV-01 (TB-8): a piece whose footprint comes within this distance of a wall, and whose length
 * along the wall spans a service point's position and whose height spans the point's height, is
 * taken to cover the point (a switch board, tap, drain, AC drain or gas point). 100 mm leaves room
 * for a hand behind nothing; a gap wider than that is assumed reachable. Source: Tatva assumption,
 * REVIEW F-11 (no published value read yet).
 */
export const SERVICE_WALL_GAP_MM = 100;

export const DEFAULT_RULES = {
  /** Bed side access strip, each used side of a double bed (PA, unverified). */
  bed_side: {
    id: 'BED-01',
    title: 'Bed side access',
    basis: 'assumption',
    severity: 'warning',
    value_mm: 600,
    preferred_mm: 750,
    source: `${R06} BED-01: 600 proposed, 750 preferred; Neufert and Panero not yet read (unverified)`,
  },
  bed_foot: {
    id: 'BED-02',
    title: 'Space at the foot of the bed',
    basis: 'assumption',
    severity: 'warning',
    value_mm: 600,
    source: `${R06} BED-02: 600 proposed (unverified)`,
  },
  wardrobe_hinged: {
    id: 'WRD-01',
    title: 'Clear zone in front of hinged wardrobe doors',
    basis: 'assumption',
    severity: 'warning',
    value_mm: 900,
    source: `${R06} WRD-01: about 900 from the carcass face, leaf swing included (unverified)`,
  },
  drawer_standing: {
    id: 'WRD-02',
    title: 'Standing zone in front of open drawers',
    basis: 'assumption',
    severity: 'warning',
    value_mm: 450,
    source: `${R06} WRD-02: drawer extension plus 450 standing zone (unverified); extension taken as the carcass depth`,
  },
  wardrobe_sliding: {
    id: 'WRD-03',
    title: 'Standing zone in front of a sliding wardrobe',
    basis: 'assumption',
    severity: 'warning',
    value_mm: 600,
    source: `${R06} WRD-03: 600 proposed (unverified)`,
  },
  sofa_table_min: {
    id: 'LIV-01',
    title: 'Sofa front to coffee table',
    basis: 'assumption',
    severity: 'warning',
    value_mm: 400,
    preferred_mm: 450,
    source: `${R06} LIV-01: 400 to 450 proposed (unverified)`,
  },
  path_width: {
    id: 'H5-PATH',
    title: 'Walking path from the door',
    basis: 'assumption',
    severity: 'warning',
    value_mm: 750,
    source:
      'TATVA-DOCS/24-AI-DESIGN-INTELLIGENCE/04 §6.3 and §6.5: H5 path width, example parameter 750',
  },
  /** TB-8 (D-TB-60): the gap asked between the top of a piece and the underside of a beam over it. */
  beam_clear: {
    id: 'BEAM-01',
    title: 'Clear height under a beam',
    basis: 'assumption',
    severity: 'warning',
    value_mm: 0,
    source:
      'Tatva assumption, REVIEW F-11: a piece under a beam must be lower than the beam (no margin)',
  },
  /** TB-8 (D-TB-60): a piece this close to a wall, or closer, covers a service point it spans. */
  service_gap: {
    id: 'SRV-01',
    title: 'Service point kept reachable',
    basis: 'assumption',
    severity: 'warning',
    value_mm: SERVICE_WALL_GAP_MM,
    source: `Tatva assumption, REVIEW F-11: a piece within ${SERVICE_WALL_GAP_MM} mm of a wall covers a service point it spans`,
  },
} satisfies Record<string, ClearanceRule>;

export type RuleSet = typeof DEFAULT_RULES;
export type RuleKey = keyof RuleSet;

const HABITABLE: RoomMinimumRule = {
  id: 'RM-01',
  basis: 'regulation',
  min_area_mm2: 9_500_000,
  min_width_mm: 2_400,
  min_height_mm: 2_750,
  ac_min_height_mm: 2_400,
  source: `${R06} RM-01: Haryana Building Code 2017 7.4(1) and 7.4(2), verified`,
};

/** Room minimums by room type (Haryana Building Code, the code for Gurugram). */
export const ROOM_MINIMUMS: Partial<Record<RoomType, RoomMinimumRule>> = {
  living: HABITABLE,
  bedroom: HABITABLE,
  master_bedroom: HABITABLE,
  kids_bedroom: HABITABLE,
  dining: HABITABLE,
  study: HABITABLE,
  kitchen: {
    id: 'RM-02',
    basis: 'regulation',
    min_area_mm2: 5_500_000,
    min_width_mm: 1_800,
    min_height_mm: 2_750,
    ac_min_height_mm: 2_400,
    source: `${R06} RM-02: Haryana Building Code 2017 7.4(1), verified`,
  },
  bathroom: {
    id: 'RM-04',
    basis: 'regulation',
    min_area_mm2: 1_800_000,
    min_width_mm: 1_200,
    min_height_mm: 2_450,
    ac_min_height_mm: null,
    source: `${R06} RM-04: Haryana Building Code 2017 7.4(1), verified`,
  },
};

// ---------------------------------------------------------------------------------------------
// Rule bases and project overrides with a reason (TB-8, D-TB-61; 27/10 §2.1)

/** Rules the engine reports that are not in the value table: geometry checks and information. */
const FIXED_RULE_BASIS: Record<string, RuleBasis> = {
  'GEO-01': 'geometric',
  'GEO-02': 'geometric',
  'GEO-03': 'geometric',
  'COL-01': 'geometric',
  'OPN-01': 'geometric',
  'OPN-02': 'geometric',
  'OPN-03': 'geometric',
  'CEIL-01': 'regulation',
  'CEIL-02': 'geometric',
  'CEIL-03': 'geometric',
  'CEIL-04': 'geometric',
  'MEAS-01': 'geometric',
};

/** The basis of any rule id the engine knows, or null for an unknown id. */
export function ruleBasis(ruleId: string): RuleBasis | null {
  const clearance = Object.values(DEFAULT_RULES).find((r) => r.id === ruleId);
  if (clearance) return clearance.basis;
  if (Object.values(ROOM_MINIMUMS).some((r) => r.id === ruleId)) return 'regulation';
  return FIXED_RULE_BASIS[ruleId] ?? null;
}

/** The rule-table key for a rule id, e.g. `bed_side` for BED-01. */
export function ruleKeyFor(ruleId: string): RuleKey | null {
  const hit = (Object.entries(DEFAULT_RULES) as [RuleKey, ClearanceRule][]).find(
    ([, r]) => r.id === ruleId,
  );
  return hit ? hit[0] : null;
}

/** Only Tatva assumption rules may be changed for a project; geometry and regulation never. */
export const OVERRIDABLE_RULE_IDS: readonly string[] = Object.values(DEFAULT_RULES)
  .filter((r) => r.basis === 'assumption')
  .map((r) => r.id);

export interface OverrideProblem {
  rule_id: string;
  reason: 'not_allowed' | 'unknown_rule' | 'unknown_value';
}

function overrideProblem(o: RuleOverride): OverrideProblem['reason'] | null {
  const basis = ruleBasis(o.rule_id);
  if (basis === null) return 'unknown_rule';
  if (!OVERRIDABLE_RULE_IDS.includes(o.rule_id)) return 'not_allowed';
  const rule = DEFAULT_RULES[ruleKeyFor(o.rule_id)!] as ClearanceRule;
  const fields = rule.preferred_mm === undefined ? ['value_mm'] : ['value_mm', 'preferred_mm'];
  const entries = Object.entries(o.values);
  if (!entries.length) return 'unknown_value';
  for (const [k, v] of entries) {
    if (!fields.includes(k) || !Number.isInteger(v) || v < 0 || v > 100_000) return 'unknown_value';
  }
  return null;
}

/**
 * The overrides in a scene the engine will not apply, one entry per refused override: a rule it
 * does not know, a geometry or regulation rule (never overridable, 27/10:38-45), or a value name
 * the rule does not have. The API answers 422 DESIGN_OVERRIDE_NOT_ALLOWED when this is not empty.
 */
export function overrideProblems(scene: DesignSceneAny): OverrideProblem[] {
  if (scene.schema_version !== 2) return [];
  const out: OverrideProblem[] = [];
  for (const o of scene.rule_overrides) {
    const reason = overrideProblem(o);
    if (reason) out.push({ rule_id: o.rule_id, reason });
  }
  return out;
}

const SOURCE_MAX = 200;

/**
 * The finding source for an overridden rule, within the 200 characters a finding allows: the rule's
 * own source, the new value and the reason in full when they fit; else the rule id and title in
 * place of the long source; the reason is cut (with "...") only when even that is too long.
 */
function overriddenSource(rule: ClearanceRule, values: string, reason: string): string {
  const tail = (r: string) => `; overridden to ${values} for this project. Reason: "${r}".`;
  const full = `${rule.source}${tail(reason)}`;
  if (full.length <= SOURCE_MAX) return full;
  const head = `${rule.id} ${rule.title} (Tatva assumption)`;
  const room = SOURCE_MAX - head.length - tail('').length;
  if (reason.length <= room) return head + tail(reason);
  return head + tail(`${reason.slice(0, Math.max(0, room - 3)).trimEnd()}...`);
}

/**
 * The rule set for a scene: `base` (the defaults when left out) with every allowed override in
 * `scene.rule_overrides` applied. The finding source names the new value and quotes the reason.
 * Refused overrides are skipped here and reported by `overrideProblems`.
 */
export function rulesForScene(scene: DesignSceneAny, base: RuleSet = DEFAULT_RULES): RuleSet {
  if (scene.schema_version !== 2 || !scene.rule_overrides.length) return base;
  const out = { ...base } as Record<RuleKey, ClearanceRule>;
  for (const o of scene.rule_overrides) {
    if (overrideProblem(o)) continue;
    const key = ruleKeyFor(o.rule_id)!;
    const rule = out[key];
    const value = o.values.value_mm ?? rule.value_mm;
    const preferred = o.values.preferred_mm ?? rule.preferred_mm;
    const shown =
      o.values.preferred_mm !== undefined ? `${value} (preferred ${preferred})` : `${value}`;
    out[key] = {
      ...rule,
      value_mm: value,
      ...(preferred !== undefined ? { preferred_mm: Math.max(preferred, value) } : {}),
      source: overriddenSource(rule, shown, o.reason),
    };
  }
  return out as RuleSet;
}

/** Merges caller overrides (value only) onto the defaults; the source notes the override. */
export function resolveRules(overrides: Partial<Record<RuleKey, number>> = {}): RuleSet {
  const out = { ...DEFAULT_RULES } as Record<RuleKey, ClearanceRule>;
  for (const [key, value] of Object.entries(overrides) as [RuleKey, number][]) {
    if (!Number.isInteger(value) || value < 0) continue;
    const base = DEFAULT_RULES[key];
    out[key] = {
      ...base,
      value_mm: value,
      source: `${base.source}; overridden to ${value} for this project`,
    };
  }
  return out as RuleSet;
}
