import type { FindingSeverity, RoomType, RuleBasis } from '@tatva/contracts';

/**
 * The rule table the validator reads. Values are never hard-coded in the checks (24/04 §4.3);
 * each comes from TATVA-DOCS/24-AI-DESIGN-INTELLIGENCE with its source and verification status.
 * Assumptions (unverified project values) only ever produce warnings (24/01 §3.1). Regulation
 * rules are always "flag for professional review", never a certification (24/04 §6.2 R).
 * A caller may pass overrides (configurable rules, master prompt §17), which the report shows.
 */

export const RULES_VERSION = 'rules-2026.10-v1';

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
