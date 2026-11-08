import { NATIONAL_MBBL_2016_ROWS } from './national-mbbl-2016';
import type { SiteRuleRow, SiteRuleSetData } from './types';

export * from './types';
export { NATIONAL_MBBL_2016_ROWS };

/**
 * Site rule data (DS-018, D-DS-147). Versioned with the engine: a plan stores the version of the
 * rule set it chose, and PL-SITE-06 says when that is older than this. Format
 * `site-rules-YYYY.MM-vN`.
 */
export const SITE_RULES_VERSION = 'site-rules-2026.11-v1';

const minDate = (rows: readonly SiteRuleRow[], key: 'accessed_on' | 'review_due') =>
  rows.map((r) => r[key]).sort()[0] ?? '';

/**
 * National guidance: Model Building Bye-Laws 2016 (MoHUA, TCPO), all 62 rows of DS-017's proposal,
 * every one `VERIFIED`. Advisory only: chapter 3's Table 3.3 is "suggested" for states and
 * authorities, and a Master Plan, Zonal Plan or state code prevails. The plot screening uses its
 * coverage, FAR and height rows; it has no verified setback rows, so setbacks are typed by the
 * person. Room and stair rows are carried for DS-019 and DS-051.
 */
export const NATIONAL_RULE_SET: SiteRuleSetData = {
  id: 'in-mbbl-2016',
  kind: 'national',
  title: 'National guidance: Model Building Bye-Laws 2016',
  jurisdiction: 'India (national advisory model, not a local bye-law)',
  version: SITE_RULES_VERSION,
  sources_read_on: minDate(NATIONAL_MBBL_2016_ROWS, 'accessed_on'),
  review_due: minDate(NATIONAL_MBBL_2016_ROWS, 'review_due'),
  rows: NATIONAL_MBBL_2016_ROWS,
};

/**
 * City rule sets. Empty: SD-03 (first cities) is RECOMMENDED (Gurugram) but not decided, so
 * DS-017 part B did not run and no city row is `VERIFIED`. A city is added only from rows marked
 * `VERIFIED` (see README.md in this folder).
 */
export const CITY_RULE_SETS: readonly SiteRuleSetData[] = [];

/** Why a city cannot be chosen yet, shown on the setup screen. */
export const NO_CITY_RULES_NOTE =
  'No verified rules for any city yet. The first city waits on a founder decision (SD-03).';

export function siteRuleSet(id: string): SiteRuleSetData | null {
  if (id === NATIONAL_RULE_SET.id) return NATIONAL_RULE_SET;
  return CITY_RULE_SETS.find((s) => s.id === id) ?? null;
}

/** "Model Building Bye-Laws 2016, 3.4.3, Table 3.3 row 3, p.35, read 8 Nov 2026". */
export function rowSource(row: SiteRuleRow): string {
  return `${row.source_title}, clause ${row.clause}, read ${readableDate(row.accessed_on)}`;
}

export function readableDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  if (!y || !m || !d) return iso;
  return `${d} ${months[m - 1]} ${y}`;
}
