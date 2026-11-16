import type { SiteRuleBand, SiteRuleParameter, SiteRuleRow } from './types';

/**
 * BF-197 (SD-03 option A, D-BF-1970 to D-BF-1975, REVIEW): Gurugram plot rule rows, read on
 * 16 Nov 2026 in the official consolidated Haryana Building Code 2017 hosted by the Department of
 * Town and Country Planning, Haryana. Every value below was read in that text, clause by clause;
 * none is from memory, a news report or a consultant page (`records/BF-197.md` lists the sources
 * and the rules left out).
 *
 * Scope: residential plotted, "areas other than core areas" (Code 6.3(3)(i)(a)). A core area is
 * the thickly built-up old town or a village's lal dora (Code 1.2(1)(xxvi)); its rows differ
 * (Code 6.3(2)) and are not encoded, because Tatva cannot tell which area a plot is in. The
 * zoning plan or architectural control sheet of the sector prevails (Note II), so every finding
 * stays a screening check for professional review, never an approval.
 */

export const GURUGRAM_HBC_URL =
  'https://tcpharyana.gov.in/Haryana%20Building%20Code/hbc2017_upto_13082026.pdf';
export const GURUGRAM_HBC_TITLE = 'Haryana Building Code 2017';
export const GURUGRAM_HBC_EDITION = 'consolidated with amendments up to 13.08.2026';
export const GURUGRAM_HBC_READ_ON = '2026-11-16';
/** Quarterly re-read (DS-017 section 10 cadence for Haryana rows; an estimate). */
export const GURUGRAM_HBC_REVIEW_DUE = '2027-02-16';

const band = (min_exclusive: number | null, max_inclusive: number | null): SiteRuleBand => ({
  min_exclusive,
  max_inclusive,
});

const TABLE_NOTE =
  'Plots outside core areas only. The zoning plan or architectural control sheet of your sector prevails (Note II).';

function row(
  rule_id: string,
  parameter: SiteRuleParameter,
  value: number,
  unit: SiteRuleRow['unit'],
  plot: SiteRuleBand,
  clause: string,
  notes: string,
): SiteRuleRow {
  return {
    rule_id,
    jurisdiction: {
      country: 'IN',
      state: 'Haryana',
      authority:
        'Town and Country Planning Department, Haryana (Haryana Building Code 2017, applicable to the entire State, Code 1.1(2))',
      city: 'Gurugram',
      zone_or_scheme: 'Areas other than core areas (Code 6.3(3))',
      legal_force: 'statutory',
    },
    applies_to: {
      plot_area_m2: plot,
      road_width_m: band(null, null),
      use: 'residential_plotted',
      height_band: 'low_rise',
      building_type: 'dwelling',
    },
    parameter,
    value,
    unit,
    condition: { all: [] },
    source_title: GURUGRAM_HBC_TITLE,
    source_edition_or_year: GURUGRAM_HBC_EDITION,
    clause,
    url: GURUGRAM_HBC_URL,
    accessed_on: GURUGRAM_HBC_READ_ON,
    verification: 'VERIFIED',
    notes,
    review_due: GURUGRAM_HBC_REVIEW_DUE,
  };
}

/** Code 6.3(3)(i)(a) table (substituted 25.04.2022), printed page 39: five plot area slabs. */
const SLABS: {
  n: number;
  plot: SiteRuleBand;
  words: string;
  coverage: number;
  far: number;
}[] = [
  { n: 1, plot: band(null, 100), words: 'up to 100 m²', coverage: 75, far: 165 },
  { n: 2, plot: band(100, 250), words: 'above 100 to 250 m²', coverage: 75, far: 145 },
  { n: 3, plot: band(250, 350), words: 'above 250 to 350 m²', coverage: 66, far: 130 },
  { n: 4, plot: band(350, 500), words: 'above 350 to 500 m²', coverage: 66, far: 120 },
  { n: 5, plot: band(500, 1000), words: 'above 500 to 1000 m²', coverage: 66, far: 100 },
];

/** Note VII to Code 6.3(3)(i)(a), printed page 40: minimum front and rear setbacks. */
const SETBACKS: { n: number; plot: SiteRuleBand; words: string; front: number; rear: number }[] = [
  { n: 1, plot: band(null, 75), words: 'up to 75 m²', front: 1000, rear: 1500 },
  { n: 2, plot: band(75, 150), words: 'above 75 up to 150 m²', front: 1500, rear: 2000 },
  { n: 3, plot: band(150, 250), words: 'above 150 up to 250 m²', front: 2000, rear: 2000 },
  { n: 4, plot: band(250, null), words: 'above 250 m²', front: 3000, rear: 3000 },
];

const tableClause = (n: number) => `6.3(3)(i)(a), table row ${n}, p.39`;
const setbackClause = (n: number) => `6.3(3)(i)(a) Note VII, row ${n}, p.40`;

export const GURUGRAM_HBC_2017_ROWS: readonly SiteRuleRow[] = [
  ...SLABS.flatMap((s): SiteRuleRow[] => [
    row(
      `HR-GGN-HBC17-PLOT-GC-0${s.n}`,
      'ground_coverage_pct',
      s.coverage,
      'percent',
      s.plot,
      tableClause(s.n),
      `A plot ${s.words} may cover at most ${s.coverage} per cent of its area with building. ${TABLE_NOTE}`,
    ),
    row(
      `HR-GGN-HBC17-PLOT-FAR-0${s.n}`,
      'far',
      s.far,
      'percent_of_plot_area',
      s.plot,
      tableClause(s.n),
      `On a plot ${s.words}, all floors together may add up to ${s.far} per cent of the plot area (FAR ${(s.far / 100).toFixed(2)}). Additional FAR on payment (Note I) is not counted. ${TABLE_NOTE}`,
    ),
    row(
      `HR-GGN-HBC17-PLOT-HEIGHT-0${s.n}`,
      'max_height_mm',
      16500,
      'mm',
      s.plot,
      `${tableClause(s.n)}; Code 5.1(2) Note, p.34`,
      `On a plot ${s.words}, the building may be at most 16.5 m tall (ground plus three floors, or stilt plus four floors). Code 5.1(2) Note (inserted 25.07.2024) says 15 m for residential plots outside core areas is read as 16.5 m. ${TABLE_NOTE}`,
    ),
  ]),
  ...SETBACKS.flatMap((s): SiteRuleRow[] => [
    row(
      `HR-GGN-HBC17-PLOT-SB-FRONT-0${s.n}`,
      'setback_front_mm',
      s.front,
      'mm',
      s.plot,
      setbackClause(s.n),
      `On a plot ${s.words}, leave at least ${s.front / 1000} m open at the front. The table gives no side setback. ${TABLE_NOTE}`,
    ),
    row(
      `HR-GGN-HBC17-PLOT-SB-REAR-0${s.n}`,
      'setback_rear_mm',
      s.rear,
      'mm',
      s.plot,
      setbackClause(s.n),
      `On a plot ${s.words}, leave at least ${s.rear / 1000} m open at the rear. No balcony may go beyond the rear zoning line. ${TABLE_NOTE}`,
    ),
  ]),
  row(
    'HR-GGN-HBC17-PLOT-DU-01',
    'max_dwelling_units',
    4,
    'count',
    band(null, 1000),
    '6.3(3)(i)(a) Note II (substituted 13.08.2026), p.40',
    `One home per floor and at most four homes on the plot, subject to the competent authority's terms. ${TABLE_NOTE}`,
  ),
];
