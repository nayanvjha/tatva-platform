import { GURUGRAM_HBC_2017_ROWS } from './gurugram-hbc-2017';
import { NATIONAL_MBBL_2016_ROWS } from './national-mbbl-2016';
import type { SiteRuleRow, SiteRuleSetData } from './types';

export * from './types';
export { GURUGRAM_HBC_2017_ROWS, NATIONAL_MBBL_2016_ROWS };

/**
 * Site rule data (DS-018, D-DS-147). Versioned with the engine: a plan stores the version of the
 * rule set it chose, and PL-SITE-06 says when that is older than this. Format
 * `site-rules-YYYY.MM-vN`. BF-197 (D-BF-1974) added the Gurugram set without raising it: no row a
 * plan could already have chosen changed, so older plans are not told their rules are old.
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
 * BF-197 (SD-03 option A, decided 16 Nov 2026): Gurugram, from the Haryana Building Code 2017
 * consolidated to 13.08.2026, residential plots outside core areas. Every row was read in the
 * official text (`gurugram-hbc-2017.ts`). Its rows give coverage, FAR, height and front and rear
 * setbacks; the code's table has no side setback, so the side is not checked.
 */
export const GURUGRAM_RULE_SET: SiteRuleSetData = {
  id: 'in-hr-gurugram-hbc-2017',
  kind: 'city',
  title: 'Haryana Building Code 2017 (Gurugram)',
  jurisdiction: 'Gurugram, Haryana (state code; residential plots outside core areas)',
  version: SITE_RULES_VERSION,
  sources_read_on: minDate(GURUGRAM_HBC_2017_ROWS, 'accessed_on'),
  review_due: minDate(GURUGRAM_HBC_2017_ROWS, 'review_due'),
  rows: GURUGRAM_HBC_2017_ROWS,
};

/**
 * City rule sets. A city is added only from rows marked `VERIFIED` (see README.md in this
 * folder). Gurugram is the first (SD-03 option A).
 */
export const CITY_RULE_SETS: readonly SiteRuleSetData[] = [GURUGRAM_RULE_SET];

/** Why a city cannot be chosen yet, shown on the setup screen when no city set is shipped. */
export const NO_CITY_RULES_NOTE =
  'No verified rules for any city yet. The first city waits on a founder decision (SD-03).';

/** BF-197 (D-BF-1973): the caption under a chosen city set on the plot setup screen. */
export const CITY_RULE_SET_CAPTION =
  "For homes on plots outside the old town (core area). Your sector's zoning plan has the final word. The code gives front and rear setbacks only, so the sides are not checked.";

/**
 * BF-121 (D-BF-1211, REVIEW): the fixed alias table that turns the city a person typed into a city
 * rule set. A typed city picks a set only when, after `normaliseCityName`, it equals one of that
 * set's aliases exactly; there is no fuzzy or partial guess. A city and its aliases are added
 * together, only once the city has `VERIFIED` rows (README.md). An alias listed under two sets is
 * a test failure, never a runtime choice.
 */
export interface CityRuleSetAliases {
  rule_set_id: string;
  /** For example "Gurugram" and "Gurgaon" for one set. */
  aliases: readonly string[];
}

export const CITY_RULE_SET_ALIASES: readonly CityRuleSetAliases[] = [
  // BF-197 (D-BF-1972): the city's current and former official names.
  { rule_set_id: GURUGRAM_RULE_SET.id, aliases: ['Gurugram', 'Gurgaon'] },
];

/** Lower case, letters and digits only, single spaces ("  New-Delhi " becomes "new delhi"). */
export function normaliseCityName(text: string): string {
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * The city rule set a typed city names through the alias table, or null. `sets` and `aliases`
 * default to the shipped data (tests pass a fixture). An alias that names a set not in `sets` is
 * ignored; a name matching aliases of two different sets returns null (the test over the shipped
 * table makes that impossible).
 */
export function matchCityRuleSet(
  city: string | null | undefined,
  sets: readonly SiteRuleSetData[] = CITY_RULE_SETS,
  aliases: readonly CityRuleSetAliases[] = CITY_RULE_SET_ALIASES,
): SiteRuleSetData | null {
  if (typeof city !== 'string') return null;
  const name = normaliseCityName(city);
  if (!name) return null;
  const ids = new Set(
    aliases
      .filter((a) => a.aliases.some((x) => normaliseCityName(x) === name))
      .map((a) => a.rule_set_id),
  );
  if (ids.size !== 1) return null;
  const [id] = [...ids];
  return sets.find((s) => s.id === id && s.kind === 'city') ?? null;
}

/** The editions a rule set's rows cite, joined ("2016 (TCPO; revision of MBBL 2004)"). */
export function ruleSetEdition(data: SiteRuleSetData): string {
  return [...new Set(data.rows.map((r) => r.source_edition_or_year))].join('; ');
}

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
