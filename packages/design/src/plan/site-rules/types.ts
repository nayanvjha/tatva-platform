/**
 * The shape of one encoded site or building rule row (DS-018, D-DS-147). It is DS-017's row schema
 * (`research/DS-017-rule-table-proposal.json`, `row_schema`, proposal 1) written as a TypeScript
 * type, so a row can be copied across without changing a field. Only rows marked `VERIFIED` are
 * ever encoded.
 */

export interface SiteRuleBand {
  /** Bands are min_exclusive < x <= max_inclusive; null is open (DS-017 condition semantics). */
  min_exclusive: number | null;
  max_inclusive: number | null;
}

export type SiteRuleParameter =
  | 'setback_front_mm'
  | 'setback_rear_mm'
  | 'setback_side_mm'
  | 'ground_coverage_pct'
  | 'far'
  | 'max_height_mm'
  | 'max_floors'
  | 'max_dwelling_units'
  | 'room_min_area_mm2'
  | 'room_min_width_mm'
  | 'room_min_height_mm'
  | 'clear_headroom_under_beam_mm'
  | 'stair_min_width_mm'
  | 'riser_max_mm'
  | 'tread_min_mm'
  | 'landing_min_mm'
  | 'max_risers_per_flight'
  | 'stair_min_headroom_mm'
  | 'corridor_min_width_mm'
  | 'plinth_min_height_mm';

export interface SiteRuleConditionTerm {
  field: string;
  op: 'eq' | 'ne' | 'lt' | 'lte' | 'gt' | 'gte' | 'in';
  value: number | string | boolean | readonly (number | string)[];
}

export interface SiteRuleRow {
  rule_id: string;
  jurisdiction: {
    country: 'IN';
    state: string | null;
    authority: string;
    city: string | null;
    zone_or_scheme: string | null;
    legal_force: 'statutory' | 'adopted_by_reference' | 'advisory_model';
  };
  applies_to: {
    plot_area_m2: SiteRuleBand;
    road_width_m: SiteRuleBand;
    use: 'residential_plotted' | 'group_housing' | 'any';
    height_band: 'low_rise' | 'high_rise' | 'any';
    building_type: 'dwelling' | 'row_house' | 'any';
  };
  parameter: SiteRuleParameter;
  value: number;
  unit: 'mm' | 'mm2' | 'percent' | 'percent_of_plot_area' | 'count' | 'ratio';
  condition: { all: readonly SiteRuleConditionTerm[] };
  source_title: string;
  source_edition_or_year: string;
  clause: string;
  url: string;
  /** ISO date the source was read. */
  accessed_on: string;
  /** Only `VERIFIED` rows are encoded (DS-018 gate). */
  verification: 'VERIFIED';
  notes: string;
  /** ISO date by which the row must be re-read (DS-017 review cadence). */
  review_due: string;
}

/** A rule set shipped in the engine: national guidance, or (once SD-03 is decided and DS-017
 * part B verifies rows) a city. */
export interface SiteRuleSetData {
  id: string;
  kind: 'national' | 'city';
  /** Shown to the person, for example "National guidance: Model Building Bye-Laws 2016". */
  title: string;
  jurisdiction: string;
  /** `SITE_RULES_VERSION` when the data was last changed. */
  version: string;
  /** The oldest `accessed_on` of its rows. */
  sources_read_on: string;
  /** The earliest `review_due` of its rows; past it, PL-SITE-06 says the data is due a re-read. */
  review_due: string;
  rows: readonly SiteRuleRow[];
}
